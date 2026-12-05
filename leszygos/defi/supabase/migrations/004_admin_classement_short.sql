-- =====================================================================
-- Le Défi Impossible des Zygos — migration 004 : admin, classement, mode Short
--   • admins (rôle admin vérifié côté serveur) + journal des actions admin
--   • sessions : nom, description et annonce du pack (session 2 : Pack Nouvel An)
--   • vues publiques : classement_villes, palmares_sessions
--   • fonctions admin (clé service uniquement) : stats, sessions, joueurs
-- Uniquement des ajouts : aucune donnée n'est supprimée. Relançable sans casse.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. ADMINS : une ligne par e-mail autorisé. Aucune lecture publique.
--    Pour se donner le rôle :
--      insert into public.admins (email) values ('ton@email.com');
-- ---------------------------------------------------------------------
create table if not exists public.admins (
  email    text primary key check (email = lower(email) and position('@' in email) > 1),
  cree_le  timestamptz not null default now()
);
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;

create table if not exists public.admin_journal (
  id        bigint generated always as identity primary key,
  admin     text not null,
  action    text not null,
  cible     text,
  details   jsonb,
  le        timestamptz not null default now()
);
alter table public.admin_journal enable row level security;
revoke all on public.admin_journal from anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. SESSIONS : informations du pack
-- ---------------------------------------------------------------------
alter table public.sessions add column if not exists pack_nom         text not null default 'Pack Fêtes';
alter table public.sessions add column if not exists pack_description text;
alter table public.sessions add column if not exists pack_annonce     text;  -- affichée tant que le fichier n'est pas déposé

update public.sessions set pack_description =
  'Une soirée de jeux complète pour le réveillon, prête à imprimer en 10 minutes. Promis, tes invités vont te trouver génial.'
 where id = 1 and pack_description is null;

-- Session 2 : Pack Nouvel An (le fichier sera déposé plus tard)
update public.sessions set
  pack_path    = 'session-2/Pack-Nouvel-An-des-Zygos.pdf',
  pack_nom     = 'Pack Nouvel An',
  pack_annonce = coalesce(pack_annonce, 'Ton Pack Nouvel An arrive le 21 décembre.')
 where id = 2 and pack_path = 'session-1/Pack-Fetes-des-Zygos.pdf';

-- Une nouvelle session doit avoir sa ligne de signal temps réel
create or replace function public.session_signal()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.signaux_direct (cle) values ('session-' || new.id) on conflict (cle) do nothing;
  return null;
end $$;
drop trigger if exists sessions_signal on public.sessions;
create trigger sessions_signal after insert on public.sessions
  for each row execute function public.session_signal();
revoke execute on function public.session_signal() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. VILLES : « Bruxelles », « bruxelles » et « BRUXELLES » comptent ensemble
-- ---------------------------------------------------------------------
create or replace function public.cle_ville(v text)
returns text language sql immutable as $$
  select nullif(btrim(regexp_replace(
           translate(lower(coalesce(v, '')),
                     'àáâãäåāçćčèéêëēėęîïíīìôöòóõøōûüùúūÿñœæ''’-_.',
                     'aaaaaaaccceeeeeeeiiiiiooooooouuuuuynoa     '),
           '\s+', ' ', 'g')), '')
$$;

create or replace view public.classement_villes as
select
  j.session_id,
  j.pays_code,
  p.drapeau,
  public.cle_ville(j.ville) as cle,
  mode() within group (order by initcap(btrim(regexp_replace(j.ville, '\s+', ' ', 'g')))) as ville,
  count(*)::int as inscrits,
  round(avg(pa.niveau_atteint) filter (where pa.fin_le is not null), 2) as niveau_moyen
from public.joueurs j
join public.pays p on p.code = j.pays_code
left join public.parties pa on pa.joueur_id = j.id and pa.session_id = j.session_id
where j.statut_paiement = 'paye' and j.offre = 'defi' and public.cle_ville(j.ville) is not null
group by j.session_id, j.pays_code, p.drapeau, public.cle_ville(j.ville);

-- ---------------------------------------------------------------------
-- 4. PALMARÈS des sessions terminées (vide tant qu'aucune session n'est finie)
-- ---------------------------------------------------------------------
create or replace view public.palmares_sessions as
select
  s.id as session_id, s.nom, s.debut, s.fin,
  g.code as pays_code, g.nom as pays_nom, g.drapeau as pays_drapeau, g.points as pays_points,
  m.code as malin_code, m.nom as malin_nom, m.drapeau as malin_drapeau, m.niveau_moyen as malin_niveau,
  c.pseudo as champion, c.drapeau as champion_drapeau, c.niveau_atteint as champion_niveau,
  (select count(*) from public.joueurs j where j.session_id = s.id and j.statut_paiement = 'paye' and j.offre = 'defi')::int as inscrits
from public.sessions s
left join lateral (select * from public.guerre_pays x where x.session_id = s.id and x.rang = 1 order by x.inscrits desc limit 1) g on true
left join public.pays_plus_malin m on m.session_id = s.id
left join lateral (select * from public.classement_joueurs x where x.session_id = s.id and x.rang = 1 order by x.paye_le limit 1) c on true
where s.fin < now();

grant select on public.classement_villes, public.palmares_sessions to anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. FONCTIONS ADMIN (appelées uniquement par l'Edge Function « admin »)
-- ---------------------------------------------------------------------
create or replace function public.admin_stats(p_session smallint default null)
returns jsonb language sql stable security definer set search_path = public as $$
  with j as (
    select * from joueurs where statut_paiement = 'paye' and offre = 'defi'
      and (p_session is null or session_id = p_session)
  )
  select jsonb_build_object(
    'inscrits',        (select count(*) from j),
    'ca_centimes',     (select coalesce(sum(montant_centimes), 0) from j),
    'parraines',       (select count(*) from j where parrain_id is not null),
    'rembourses',      (select count(*) from joueurs where statut_paiement = 'rembourse' and (p_session is null or session_id = p_session)),
    'essais',          (select count(*) from essais),
    'vitrines',        (select jsonb_object_agg(statut, n) from (select v.statut, count(*) n from vitrines v join j on j.id = v.joueur_id group by 1) x),
    'emails_erreur',   (select count(*) from emails_envois where statut = 'erreur'),
    'par_jour',        coalesce((select jsonb_agg(jsonb_build_object('jour', jour, 'n', n) order by jour)
                         from (select (paye_le at time zone 'Europe/Brussels')::date jour, count(*) n from j group by 1) x), '[]'::jsonb),
    'par_pays',        coalesce((select jsonb_agg(jsonb_build_object('code', p.code, 'nom', p.nom, 'drapeau', p.drapeau, 'n', x.n) order by x.n desc)
                         from (select pays_code, count(*) n from j group by 1) x join pays p on p.code = x.pays_code), '[]'::jsonb)
  )
$$;

-- Sessions avec les dates en heure de Bruxelles (pour les champs du formulaire)
create or replace function public.admin_sessions()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'nom', s.nom,
    'inscriptions_debut', to_char(s.inscriptions_debut at time zone 'Europe/Brussels', 'YYYY-MM-DD"T"HH24:MI'),
    'inscriptions_fin',   to_char(s.inscriptions_fin   at time zone 'Europe/Brussels', 'YYYY-MM-DD"T"HH24:MI'),
    'debut',              to_char(s.debut              at time zone 'Europe/Brussels', 'YYYY-MM-DD"T"HH24:MI'),
    'fin',                to_char(s.fin                at time zone 'Europe/Brussels', 'YYYY-MM-DD"T"HH24:MI'),
    'pack_path', s.pack_path, 'pack_nom', s.pack_nom, 'pack_description', s.pack_description, 'pack_annonce', s.pack_annonce,
    'inscrits', (select count(*) from joueurs j where j.session_id = s.id and j.statut_paiement = 'paye' and j.offre = 'defi'),
    'sans_pack', (select count(*) from joueurs j where j.session_id = s.id and j.statut_paiement = 'paye' and j.pack_envoye_le is null),
    'pack_depose', exists (select 1 from storage.objects o where o.bucket_id = 'packs' and o.name = s.pack_path)
  ) order by s.id), '[]'::jsonb)
  from sessions s
$$;

-- Crée ou modifie une session. Les dates arrivent en heure de Bruxelles (« 2026-12-28T12:00 »).
-- Les fins (« …T23:59 ») sont complétées à 23:59:59.
create or replace function public.admin_enregistrer_session(
  p_id smallint, p_nom text, p_inscriptions_debut text, p_inscriptions_fin text, p_debut text, p_fin text,
  p_pack_path text, p_pack_nom text, p_pack_description text, p_pack_annonce text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  fin_s text := case when right(p_fin, 2) = '59' then ':59' else '' end;
  ifin_s text := case when right(p_inscriptions_fin, 2) = '59' then ':59' else '' end;
  v_id_debut timestamptz := (replace(p_inscriptions_debut, 'T', ' ')::timestamp) at time zone 'Europe/Brussels';
  v_id_fin   timestamptz := (replace(p_inscriptions_fin, 'T', ' ') || ifin_s)::timestamp at time zone 'Europe/Brussels';
  v_debut    timestamptz := (replace(p_debut, 'T', ' ')::timestamp) at time zone 'Europe/Brussels';
  v_fin      timestamptz := (replace(p_fin, 'T', ' ') || fin_s)::timestamp at time zone 'Europe/Brussels';
begin
  if coalesce(btrim(p_nom), '') = '' then return jsonb_build_object('erreur', 'Le nom est obligatoire.'); end if;
  if v_id_debut >= v_id_fin then return jsonb_build_object('erreur', 'L''ouverture des inscriptions doit précéder leur fermeture.'); end if;
  if v_debut >= v_fin then return jsonb_build_object('erreur', 'Le début doit précéder la fin.'); end if;
  if v_id_fin > v_fin then return jsonb_build_object('erreur', 'Les inscriptions doivent fermer au plus tard à la fin de la session.'); end if;
  if p_pack_path is not null and p_pack_path !~ '^[A-Za-z0-9._/-]{3,200}\.pdf$' then
    return jsonb_build_object('erreur', 'Chemin du pack invalide (ex. session-2/Pack-Nouvel-An-des-Zygos.pdf).');
  end if;
  if exists (select 1 from sessions where id = p_id) then
    update sessions set nom = btrim(p_nom), inscriptions_debut = v_id_debut, inscriptions_fin = v_id_fin,
      debut = v_debut, fin = v_fin, pack_path = nullif(btrim(p_pack_path), ''),
      pack_nom = coalesce(nullif(btrim(p_pack_nom), ''), 'Pack'),
      pack_description = nullif(btrim(p_pack_description), ''), pack_annonce = nullif(btrim(p_pack_annonce), '')
     where id = p_id;
  else
    insert into sessions (id, nom, inscriptions_debut, inscriptions_fin, debut, fin, pack_path, pack_nom, pack_description, pack_annonce)
    values (p_id, btrim(p_nom), v_id_debut, v_id_fin, v_debut, v_fin, nullif(btrim(p_pack_path), ''),
            coalesce(nullif(btrim(p_pack_nom), ''), 'Pack'), nullif(btrim(p_pack_description), ''), nullif(btrim(p_pack_annonce), ''));
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Recherche de joueurs (pseudo ou e-mail), avec parrain et nombre de filleuls
create or replace function public.admin_joueurs(p_recherche text default null, p_limite int default 50)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x.cree_le desc), '[]'::jsonb) from (
    select j.id, j.pseudo, j.email, j.pays_code, p.drapeau, j.ville, j.session_id, j.statut_paiement, j.offre,
           j.paye_le, j.cree_le, j.au_generique, j.pack_envoye_le, j.montant_centimes,
           par.pseudo as parrain,
           (select count(*) from joueurs f where f.parrain_id = j.id and f.statut_paiement = 'paye')::int as filleuls,
           v.statut as vitrine_statut
      from joueurs j
      join pays p on p.code = j.pays_code
      left join joueurs par on par.id = j.parrain_id
      left join vitrines v on v.joueur_id = j.id
     where coalesce(btrim(p_recherche), '') = ''
        or j.pseudo ilike '%' || btrim(p_recherche) || '%'
        or j.email  ilike '%' || btrim(p_recherche) || '%'
     order by j.cree_le desc
     limit least(greatest(coalesce(p_limite, 50), 1), 200)
  ) x
$$;

revoke all on function public.admin_stats(smallint), public.admin_sessions(),
  public.admin_enregistrer_session(smallint, text, text, text, text, text, text, text, text, text),
  public.admin_joueurs(text, int) from public, anon, authenticated;
grant execute on function public.admin_stats(smallint), public.admin_sessions(),
  public.admin_enregistrer_session(smallint, text, text, text, text, text, text, text, text, text),
  public.admin_joueurs(text, int) to service_role;
