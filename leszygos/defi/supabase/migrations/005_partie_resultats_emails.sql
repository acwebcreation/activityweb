-- =====================================================================
-- Le Défi Impossible des Zygos — migration 005
--   • session de test cachée (id 99) et parties de test (ne comptent jamais)
--   • parties archivées (nouvelle partie autorisée par l'admin) : rien n'est supprimé
--   • moteur : échéance renvoyée, bilan de fin (« mieux que X % »)
--   • vues publiques : sans session de test, sans parties archivées ni de test
--   • fin de session : résultats figés, palmarès, certificats (bucket privé)
--   • e-mails programmés (C'est parti, relance, résultats) : une seule fois chacun
--   • tâche pg_cron toutes les 15 minutes → Edge Function « taches »
-- Relançable sans casse. Aucune donnée existante n'est supprimée.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. SESSIONS : test, source des questions, clôture
-- ---------------------------------------------------------------------
alter table public.sessions add column if not exists est_test     boolean not null default false;
alter table public.sessions add column if not exists questions_de smallint references public.sessions(id);
alter table public.sessions add column if not exists cloturee_le  timestamptz;

-- Session de test : dates lointaines par défaut (rien ne se déclenche avant que l'admin les change)
insert into public.sessions (id, nom, inscriptions_debut, inscriptions_fin, debut, fin, pack_path, pack_nom, pack_description,
                             est_test, questions_de)
select 99, 'Session de test', '2026-12-01 00:00+01', '2027-06-07 23:59:59+02', '2027-06-01 12:00+02', '2027-06-07 23:59:59+02',
       s1.pack_path, s1.pack_nom, s1.pack_description, true, 1
from public.sessions s1 where s1.id = 1
on conflict (id) do nothing;

-- Source des questions d'une session (la session de test joue les questions de la session 1)
create or replace function public.session_questions(p_session smallint)
returns smallint language sql stable security definer set search_path = public as $$
  select coalesce(questions_de, id) from sessions where id = p_session
$$;

-- Les inscriptions payantes ne vont JAMAIS dans une session de test
create or replace function public.session_inscription()
returns smallint language sql stable set search_path = public as $$
  select id from public.sessions
  where now() < inscriptions_fin and now() < fin and not est_test
  order by debut
  limit 1
$$;

do $$
declare d text;
begin
  d := pg_get_functiondef('public.enregistrer_inscription'::regproc);
  if position('where not est_test order by debut desc' in d) = 0 then
    d := replace(d, 'from public.sessions order by debut desc', 'from public.sessions where not est_test order by debut desc');
    execute d;
  end if;
exception when undefined_function then
  raise notice 'enregistrer_inscription absente (base de test locale ?)';
end $$;

-- Lecture publique : sessions réelles, plus celles où le visiteur connecté est inscrit
-- Le visiteur anonyme n'a pas le droit de lire « joueurs » : la vérification passe
-- par une fonction security definer (sinon la lecture des sessions échoue pour tous).
create or replace function public.inscrit_a_session(p_session smallint)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
     and exists (select 1 from public.joueurs j where j.session_id = p_session and j.user_id = auth.uid());
$$;
revoke all on function public.inscrit_a_session(smallint) from public;
grant execute on function public.inscrit_a_session(smallint) to anon, authenticated;

drop policy if exists "sessions lisibles par tous" on public.sessions;
create policy "sessions lisibles par tous" on public.sessions for select to anon, authenticated
  using (not est_test or public.inscrit_a_session(id));

-- ---------------------------------------------------------------------
-- 2. PARTIES : test et archivage (une seule partie ACTIVE par joueur et session)
-- ---------------------------------------------------------------------
alter table public.parties add column if not exists test          boolean not null default false;
alter table public.parties add column if not exists archivee_le   timestamptz;
alter table public.parties add column if not exists archive_motif text;

alter table public.parties drop constraint if exists parties_joueur_id_session_id_key;
create unique index if not exists parties_une_active on public.parties (joueur_id, session_id) where archivee_le is null;

-- ---------------------------------------------------------------------
-- 3. MOTEUR (mêmes règles qu'en 003) : questions de la session source,
--    parties archivées ignorées, échéance renvoyée, bilan en fin de partie
-- ---------------------------------------------------------------------

-- Bilan d'une partie terminée : badge, rang, « mieux que X % », points pour le pays.
-- Une partie de test se compare aux vraies parties de la session source, sans y entrer.
create or replace function public.partie_bilan(p_partie uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare pa parties; j joueurs; s sessions; p pays; v_ref smallint; v_test boolean;
  v_autres int; v_moins int; v_mieux int;
begin
  select * into pa from parties where id = p_partie;
  select * into j from joueurs where id = pa.joueur_id;
  select * into s from sessions where id = pa.session_id;
  select * into p from pays where code = j.pays_code;
  v_test := pa.test or s.est_test;
  v_ref := case when v_test then coalesce(s.questions_de, s.id) else s.id end;
  select count(*),
         count(*) filter (where x.niveau_atteint < pa.niveau_atteint
                             or (x.niveau_atteint = pa.niveau_atteint and x.temps_total_ms > pa.temps_total_ms)),
         count(*) filter (where x.niveau_atteint > pa.niveau_atteint
                             or (x.niveau_atteint = pa.niveau_atteint and x.temps_total_ms < pa.temps_total_ms))
    into v_autres, v_moins, v_mieux
    from parties x join joueurs y on y.id = x.joueur_id
   where x.session_id = v_ref and x.fin_le is not null and x.archivee_le is null and not x.test
     and y.statut_paiement = 'paye' and y.offre = 'defi' and x.id <> pa.id;
  return jsonb_build_object(
    'niveau', pa.niveau_atteint, 'badge', coalesce(certificat(pa.niveau_atteint), 'aucun'),
    'rang', v_mieux + 1, 'classes', v_autres + 1,
    'mieux_que_pct', case when v_autres > 0 then floor(100.0 * v_moins / v_autres)::int end,
    'points_pays', case when v_test then 0 else 10 + pa.niveau_atteint end,
    'test', v_test, 'pseudo', j.pseudo, 'pays_code', j.pays_code, 'pays_nom', p.nom, 'drapeau', p.drapeau,
    'code_parrainage', j.code_parrainage, 'session_nom', s.nom);
end $$;

create or replace function public.partie_json(p_partie uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  pa parties; q questions; v_ecoule numeric; v_memo_restant int; o jsonb; v_total int; v_echeance timestamptz;
begin
  select * into pa from parties where id = p_partie;
  select count(*) into v_total from questions where session_id = session_questions(pa.session_id);
  o := jsonb_build_object(
    'partie_id', pa.id, 'vies', pa.vies_restantes, 'niveau_atteint', pa.niveau_atteint,
    'bonnes_reponses', pa.bonnes_reponses, 'questions_passees', pa.questions_passees,
    'total_questions', v_total, 'temps_total_ms', pa.temps_total_ms, 'test', pa.test);

  if pa.fin_le is not null then
    return o || jsonb_build_object('statut', 'terminee', 'fin_le', pa.fin_le, 'bilan', partie_bilan(pa.id));
  end if;

  select * into q from questions where id = pa.question_courante_id;
  o := o || jsonb_build_object('statut', 'en_cours', 'question', jsonb_build_object(
    'id', q.id, 'niveau', q.niveau, 'ordre', q.ordre, 'numero', (q.niveau - 1) * 3 + q.ordre,
    'theme', q.theme, 'temps_secondes', q.temps_secondes, 'memoire', q.a_memoriser is not null));

  if pa.question_envoyee_le is null then
    return o || jsonb_build_object('phase', 'prete');
  end if;

  -- Échéance fixée par le serveur : envoi + mémorisation + temps de la question + 3 s de tolérance
  v_echeance := pa.question_envoyee_le + make_interval(secs => q.temps_secondes) + partie_marge();
  o := o || jsonb_build_object('echeance', v_echeance, 'chrono_debut', pa.question_envoyee_le);

  v_ecoule := extract(epoch from (now() - pa.question_envoyee_le)) * 1000;
  if v_ecoule < -800 then
    v_memo_restant := ceil(-v_ecoule)::int;
    return o || jsonb_build_object('phase', 'memo',
      'question', (o->'question') || jsonb_build_object('a_memoriser', q.a_memoriser, 'memo_ms_restant', v_memo_restant));
  end if;

  return o || jsonb_build_object('phase', 'question',
    'question', (o->'question') || jsonb_build_object(
      'enonce', q.enonce,
      'choix', (select jsonb_agg(jsonb_build_object('id', e->>'id', 'texte', q.choix->>((e->>'i')::int)) order by k)
                  from jsonb_array_elements(pa.ordre_choix) with ordinality as t(e, k)),
      'ms_restant', greatest(0, least(q.temps_secondes * 1000, q.temps_secondes * 1000 - greatest(v_ecoule, 0)::int))));
end $$;

create or replace function public.partie_action(p_joueur uuid, p_action text, p_question bigint default null, p_choix text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  j joueurs; s sessions; pa parties; q questions; v_premiere bigint; v_nb int; v_verdict jsonb;
  v_index smallint; v_rep parties_reponses; v_ordre jsonb; v_src smallint;
begin
  if p_action not in ('etat', 'commencer', 'question', 'repondre') then
    return jsonb_build_object('erreur', 'action_inconnue');
  end if;
  select * into j from joueurs where id = p_joueur and statut_paiement = 'paye' and offre = 'defi';
  if not found then return jsonb_build_object('erreur', 'joueur_inconnu'); end if;
  select * into s from sessions where id = j.session_id;
  v_src := coalesce(s.questions_de, s.id);

  select * into pa from parties where joueur_id = j.id and session_id = j.session_id and archivee_le is null for update;

  -- Pas encore de partie : on ne la crée que pendant la session (jamais deux)
  if not found then
    if now() < s.debut then
      return jsonb_build_object('statut', 'pas_encore', 'debut', s.debut, 'fin', s.fin);
    elsif now() > s.fin then
      return jsonb_build_object('statut', 'session_terminee', 'debut', s.debut, 'fin', s.fin);
    elsif p_action <> 'commencer' then
      return jsonb_build_object('statut', 'pas_commencee', 'debut', s.debut, 'fin', s.fin);
    end if;
    select count(*) into v_nb from questions where session_id = v_src;
    select id into v_premiere from questions where session_id = v_src order by niveau, ordre limit 1;
    if v_nb < 30 or v_premiere is null then
      return jsonb_build_object('erreur', 'questions_absentes');
    end if;
    insert into parties (joueur_id, session_id, question_courante_id)
    values (j.id, s.id, v_premiere)
    on conflict (joueur_id, session_id) where archivee_le is null do nothing;
    select * into pa from parties where joueur_id = j.id and session_id = j.session_id and archivee_le is null for update;
  end if;

  if pa.fin_le is null then
    -- Question montrée et échéance dépassée (onglet fermé, réseau coupé…) : temps écoulé, une vie en moins
    if pa.question_envoyee_le is not null then
      select * into q from questions where id = pa.question_courante_id;
      if now() > pa.question_envoyee_le + make_interval(secs => q.temps_secondes) + partie_marge() then
        v_verdict := partie_enregistrer(pa.id, null);
        select * into pa from parties where id = pa.id;
        if p_action = 'repondre' and p_question = q.id then
          return jsonb_build_object('verdict', v_verdict) || partie_json(pa.id);
        end if;
      end if;
    end if;
    -- Session terminée depuis plus de 30 min : la partie s'arrête là (sauf partie de test)
    if pa.fin_le is null and not pa.test and now() > s.fin + interval '30 minutes' then
      update parties set fin_le = now(), question_courante_id = null, question_envoyee_le = null, ordre_choix = null
       where id = pa.id;
      select * into pa from parties where id = pa.id;
    end if;
  end if;

  if p_action = 'question' and pa.fin_le is null and pa.question_envoyee_le is null then
    select * into q from questions where id = pa.question_courante_id;
    select jsonb_agg(jsonb_build_object('id', substr(md5(gen_random_uuid()::text), 1, 10), 'i', i - 1) order by random())
      into v_ordre from generate_series(1, jsonb_array_length(q.choix)) i;
    update parties set ordre_choix = v_ordre,
      question_envoyee_le = now() + make_interval(secs => coalesce(q.memo_secondes, 0))
     where id = pa.id;
    return partie_json(pa.id);
  end if;

  if p_action = 'repondre' then
    -- Une seule réponse par question : un deuxième envoi renvoie le même verdict, sans rien changer
    select * into v_rep from parties_reponses where partie_id = pa.id and question_id = p_question;
    if found then
      return jsonb_build_object('verdict', jsonb_build_object('question_id', v_rep.question_id, 'correct', v_rep.correct,
        'temps_ecoule', v_rep.choix_donne is null, 'vie_perdue', not v_rep.correct, 'deja', true)) || partie_json(pa.id);
    end if;
    if pa.fin_le is not null or pa.question_envoyee_le is null or pa.question_courante_id is distinct from p_question then
      return jsonb_build_object('erreur', 'question_perimee') || partie_json(pa.id);
    end if;
    if now() < pa.question_envoyee_le - interval '1 second' then
      return jsonb_build_object('erreur', 'memorisation_en_cours') || partie_json(pa.id);
    end if;
    if p_choix is not null then
      select (e->>'i')::smallint into v_index from jsonb_array_elements(pa.ordre_choix) e where e->>'id' = p_choix;
      if v_index is null then
        return jsonb_build_object('erreur', 'choix_inconnu') || partie_json(pa.id);
      end if;
    end if;
    v_verdict := partie_enregistrer(pa.id, v_index);
    return jsonb_build_object('verdict', v_verdict) || partie_json(pa.id);
  end if;

  return partie_json(pa.id);
end $$;

-- Import : seules les VRAIES parties bloquent la modification des questions
create or replace function public.importer_questions_bloque(p_session smallint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from parties p join sessions s on s.id = p.session_id
                  where p.session_id = p_session and not s.est_test and not p.test and p.archivee_le is null)
$$;
do $$
declare d text;
begin
  d := pg_get_functiondef('public.importer_questions(jsonb)'::regprocedure);
  if position('importer_questions_bloque' in d) = 0 then
    d := replace(d, 'if exists (select 1 from parties p where p.session_id = v_session) then',
                    'if importer_questions_bloque(v_session) then');
    execute d;
  end if;
end $$;

revoke all on function public.partie_json(uuid), public.partie_bilan(uuid), public.partie_action(uuid, text, bigint, text),
  public.session_questions(smallint), public.importer_questions_bloque(smallint) from public, anon, authenticated;
grant execute on function public.partie_action(uuid, text, bigint, text), public.partie_bilan(uuid) to service_role;

-- ---------------------------------------------------------------------
-- 4. VUES PUBLIQUES : jamais la session de test, jamais une partie archivée ou de test
-- ---------------------------------------------------------------------
-- Version interne (toutes sessions, y compris test) : sert à la clôture. Non publique.
create or replace view public.guerre_pays_toutes as
with base as (
  select s.id as session_id, s.est_test, p.code, p.nom, p.drapeau, p.couleur, p.ordre,
         count(j.id) as inscrits,
         coalesce(sum(pa.niveau_atteint), 0) as points_niveaux,
         count(pa.id) filter (where pa.fin_le is not null) as joueurs_termines,
         avg(pa.niveau_atteint) filter (where pa.fin_le is not null) as niveau_moyen
  from sessions s
  cross join pays p
  left join joueurs j on j.session_id = s.id and j.pays_code = p.code and j.statut_paiement = 'paye' and j.offre = 'defi'
  left join parties pa on pa.joueur_id = j.id and pa.session_id = s.id and pa.archivee_le is null and (not pa.test or s.est_test)
  where p.actif
  group by s.id, s.est_test, p.code, p.nom, p.drapeau, p.couleur, p.ordre
), pts as (
  select base.*, (base.inscrits * 10 + base.points_niveaux)::int as points from base
)
select session_id, est_test, code, nom, drapeau, couleur, points, inscrits::int as inscrits, joueurs_termines::int as joueurs_termines,
       round(niveau_moyen, 2) as niveau_moyen,
       case when sum(points) over (partition by session_id) > 0
            then round(100.0 * points / sum(points) over (partition by session_id), 2) else 0 end as part_pct,
       case when points > 0 then rank() over (partition by session_id order by points desc) end as rang,
       joueurs_termines >= 10 as eligible_malin
from pts;

create or replace view public.guerre_pays as
select session_id, code, nom, drapeau, couleur, points, inscrits, joueurs_termines, niveau_moyen, part_pct, rang, eligible_malin
from public.guerre_pays_toutes where not est_test;

create or replace view public.classement_joueurs as
select j.session_id, j.pseudo, j.pays_code, p.nom as pays_nom, p.drapeau, j.ville,
  case when pa.fin_le is not null then pa.niveau_atteint end as niveau_atteint,
  case when pa.fin_le is not null then pa.temps_total_ms end as temps_total_ms,
  certificat((case when pa.fin_le is not null then pa.niveau_atteint end)::int) as certificat,
  (pa.fin_le is not null) as partie_terminee,
  case when pa.fin_le is not null
       then rank() over (partition by j.session_id, (pa.fin_le is not null) order by pa.niveau_atteint desc, pa.temps_total_ms) end as rang,
  case when v.statut = 'validee' then v.lien end as vitrine_lien,
  case when v.statut = 'validee' then v.accroche end as vitrine_accroche,
  case when v.statut = 'validee' then v.logo end as vitrine_logo,
  j.paye_le
from joueurs j
join sessions s on s.id = j.session_id and not s.est_test
join pays p on p.code = j.pays_code
left join parties pa on pa.joueur_id = j.id and pa.session_id = j.session_id and pa.archivee_le is null and not pa.test
left join vitrines v on v.joueur_id = j.id
where j.statut_paiement = 'paye' and j.offre = 'defi';

create or replace view public.classement_villes as
select j.session_id, j.pays_code, p.drapeau, public.cle_ville(j.ville) as cle,
  mode() within group (order by initcap(btrim(regexp_replace(j.ville, '\s+', ' ', 'g')))) as ville,
  count(*)::int as inscrits,
  round(avg(pa.niveau_atteint) filter (where pa.fin_le is not null), 2) as niveau_moyen
from joueurs j
join sessions s on s.id = j.session_id and not s.est_test
join pays p on p.code = j.pays_code
left join parties pa on pa.joueur_id = j.id and pa.session_id = j.session_id and pa.archivee_le is null and not pa.test
where j.statut_paiement = 'paye' and j.offre = 'defi' and public.cle_ville(j.ville) is not null
group by j.session_id, j.pays_code, p.drapeau, public.cle_ville(j.ville);

create or replace view public.stats_niveaux as
with fin as (
  select pa.session_id, pa.niveau_atteint
  from parties pa join joueurs j on j.id = pa.joueur_id
  where pa.fin_le is not null and pa.archivee_le is null and not pa.test and j.statut_paiement = 'paye'
)
select s.id as session_id, n.niveau::smallint as niveau,
  (select count(*) from fin where fin.session_id = s.id)::int as joueurs_termines,
  (select count(*) from fin where fin.session_id = s.id and fin.niveau_atteint >= n.niveau)::int as ont_atteint,
  case when (select count(*) from fin where fin.session_id = s.id) > 0
       then round(100.0 * (select count(*) from fin where fin.session_id = s.id and fin.niveau_atteint >= n.niveau)
                  / (select count(*) from fin where fin.session_id = s.id), 1) end as pct
from sessions s cross join generate_series(1, 10) n(niveau)
where not s.est_test;

create or replace view public.stats_publiques as
select s.id as session_id,
  (select count(*) from joueurs j where j.session_id = s.id and j.statut_paiement = 'paye' and j.offre = 'defi')::int as inscrits,
  (select count(*) from essais)::int as essais,
  (select count(distinct j.pays_code) from joueurs j where j.session_id = s.id and j.statut_paiement = 'paye' and j.offre = 'defi')::int as pays
from sessions s where not s.est_test;

-- Pseudos du générique (vidéo de fin) : payés, non masqués, hors session de test
create or replace view public.generique_pseudos as
select j.session_id, j.pseudo, p.drapeau, j.pays_code, j.paye_le
from joueurs j
join sessions s on s.id = j.session_id and not s.est_test
join pays p on p.code = j.pays_code
where j.statut_paiement = 'paye' and j.offre = 'defi' and j.au_generique;

-- ---------------------------------------------------------------------
-- 5. FIN DE SESSION : résultats figés, palmarès, certificats
-- ---------------------------------------------------------------------
create table if not exists public.resultats_joueurs (
  session_id     smallint not null references public.sessions(id),
  joueur_id      uuid not null references public.joueurs(id) on delete cascade,
  partie_id      uuid references public.parties(id),
  pseudo         text not null,
  pays_code      text not null,
  ville          text,
  rang           int not null,
  classes        int not null,
  niveau         smallint not null,
  temps_ms       int not null,
  badge          text not null,
  points_pays    smallint not null,
  mieux_que_pct  smallint,
  certificat_path        text,
  certificat_le          timestamptz,
  certificat_tentatives  smallint not null default 0,
  certificat_erreur      text,
  fige_le        timestamptz not null default now(),
  primary key (session_id, joueur_id)
);
create table if not exists public.resultats_pays (
  session_id smallint not null references public.sessions(id),
  pays_code  text not null references public.pays(code),
  rang int, points int not null, part_pct numeric not null, inscrits int not null,
  joueurs_termines int not null, niveau_moyen numeric,
  fige_le timestamptz not null default now(),
  primary key (session_id, pays_code)
);
create table if not exists public.resultats_villes (
  session_id smallint not null references public.sessions(id),
  cle text not null, pays_code text not null, ville text not null, inscrits int not null, niveau_moyen numeric,
  fige_le timestamptz not null default now(),
  primary key (session_id, pays_code, cle)
);
create table if not exists public.palmares (
  session_id   smallint primary key references public.sessions(id),
  pays_code    text references public.pays(code),
  pays_points  int,
  malin_code   text references public.pays(code),
  malin_niveau numeric,
  champion_joueur_id uuid references public.joueurs(id) on delete set null,
  inscrits     int not null default 0,
  fige_le      timestamptz not null default now()
);
alter table public.resultats_joueurs enable row level security;
alter table public.resultats_pays    enable row level security;
alter table public.resultats_villes  enable row level security;
alter table public.palmares          enable row level security;
revoke all on public.resultats_joueurs, public.resultats_pays, public.resultats_villes, public.palmares from anon, authenticated;
-- Le joueur peut lire sa propre ligne de résultat (espace joueur)
grant select on public.resultats_joueurs to authenticated;
drop policy if exists "joueur lit son resultat" on public.resultats_joueurs;
create policy "joueur lit son resultat" on public.resultats_joueurs for select to authenticated
  using (exists (select 1 from public.joueurs j where j.id = resultats_joueurs.joueur_id and j.user_id = auth.uid()));

-- Palmarès public (sessions réelles clôturées)
create or replace view public.palmares_sessions as
select s.id as session_id, s.nom, s.debut, s.fin,
  pl.pays_code, pg.nom as pays_nom, pg.drapeau as pays_drapeau, pl.pays_points,
  pl.malin_code, pm.nom as malin_nom, pm.drapeau as malin_drapeau, pl.malin_niveau,
  rj.pseudo as champion, pc.drapeau as champion_drapeau, rj.niveau as champion_niveau,
  pl.inscrits
from palmares pl
join sessions s on s.id = pl.session_id and not s.est_test
left join pays pg on pg.code = pl.pays_code
left join pays pm on pm.code = pl.malin_code
left join resultats_joueurs rj on rj.session_id = pl.session_id and rj.joueur_id = pl.champion_joueur_id
left join pays pc on pc.code = rj.pays_code;

create or replace function public.cloturer_session(p_session smallint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s sessions; v_fermees int; v_joueurs int;
begin
  select * into s from sessions where id = p_session for update;
  if not found then raise exception 'Session % inconnue', p_session; end if;
  if now() < s.fin then raise exception 'La session % n''est pas terminée', p_session; end if;

  -- Parties encore ouvertes : arrêtées là où elles en sont
  update parties set fin_le = now(), question_courante_id = null, question_envoyee_le = null, ordre_choix = null
   where session_id = p_session and fin_le is null and archivee_le is null;
  get diagnostics v_fermees = row_count;

  -- Session de test : on refait les résultats à chaque essai (les vraies sessions ne sont jamais effacées)
  if s.est_test then
    delete from resultats_joueurs where session_id = p_session;
    delete from resultats_pays where session_id = p_session;
    delete from resultats_villes where session_id = p_session;
    delete from palmares where session_id = p_session;
  end if;

  insert into resultats_joueurs as r (session_id, joueur_id, partie_id, pseudo, pays_code, ville, rang, classes, niveau, temps_ms,
                                      badge, points_pays, mieux_que_pct)
  select p_session, x.joueur_id, x.partie_id, x.pseudo, x.pays_code, x.ville, x.rang, x.total, x.niveau, x.temps,
         coalesce(certificat(x.niveau), 'aucun'), 10 + x.niveau,
         case when x.total > 1 then floor(100.0 * (x.total - x.rang + 1 - x.egaux) / (x.total - 1)) end
  from (
    select j.id joueur_id, pa.id partie_id, j.pseudo, j.pays_code, j.ville, pa.niveau_atteint niveau, pa.temps_total_ms temps,
           rank() over w as rang, count(*) over () as total,
           count(*) over (partition by pa.niveau_atteint, pa.temps_total_ms) as egaux
    from joueurs j
    join parties pa on pa.joueur_id = j.id and pa.session_id = j.session_id and pa.archivee_le is null
                   and pa.fin_le is not null and (not pa.test or s.est_test)
    where j.session_id = p_session and j.statut_paiement = 'paye' and j.offre = 'defi'
    window w as (order by pa.niveau_atteint desc, pa.temps_total_ms)
  ) x
  on conflict (session_id, joueur_id) do update set
    partie_id = excluded.partie_id, pseudo = excluded.pseudo, pays_code = excluded.pays_code, ville = excluded.ville,
    rang = excluded.rang, classes = excluded.classes, niveau = excluded.niveau, temps_ms = excluded.temps_ms,
    badge = excluded.badge, points_pays = excluded.points_pays, mieux_que_pct = excluded.mieux_que_pct, fige_le = now(),
    -- résultat changé : le certificat sera refait
    certificat_path = case when (r.rang, r.niveau, r.pseudo) is distinct from (excluded.rang, excluded.niveau, excluded.pseudo)
                           then null else r.certificat_path end,
    certificat_tentatives = case when (r.rang, r.niveau, r.pseudo) is distinct from (excluded.rang, excluded.niveau, excluded.pseudo)
                           then 0 else r.certificat_tentatives end;
  get diagnostics v_joueurs = row_count;

  insert into resultats_pays (session_id, pays_code, rang, points, part_pct, inscrits, joueurs_termines, niveau_moyen)
  select session_id, code, rang, points, part_pct, inscrits, joueurs_termines, niveau_moyen
  from guerre_pays_toutes where session_id = p_session and points > 0
  on conflict (session_id, pays_code) do update set rang = excluded.rang, points = excluded.points, part_pct = excluded.part_pct,
    inscrits = excluded.inscrits, joueurs_termines = excluded.joueurs_termines, niveau_moyen = excluded.niveau_moyen, fige_le = now();

  insert into resultats_villes (session_id, cle, pays_code, ville, inscrits, niveau_moyen)
  select j.session_id, cle_ville(j.ville), j.pays_code,
         mode() within group (order by initcap(btrim(regexp_replace(j.ville, '\s+', ' ', 'g')))),
         count(*)::int, round(avg(pa.niveau_atteint) filter (where pa.fin_le is not null), 2)
  from joueurs j
  left join parties pa on pa.joueur_id = j.id and pa.session_id = j.session_id and pa.archivee_le is null and (not pa.test or s.est_test)
  where j.session_id = p_session and j.statut_paiement = 'paye' and j.offre = 'defi' and cle_ville(j.ville) is not null
  group by j.session_id, cle_ville(j.ville), j.pays_code
  on conflict (session_id, pays_code, cle) do update set ville = excluded.ville, inscrits = excluded.inscrits,
    niveau_moyen = excluded.niveau_moyen, fige_le = now();

  insert into palmares (session_id, pays_code, pays_points, malin_code, malin_niveau, champion_joueur_id, inscrits)
  select p_session,
    (select pays_code from resultats_pays where session_id = p_session and rang = 1 order by inscrits desc, pays_code limit 1),
    (select points from resultats_pays where session_id = p_session and rang = 1 order by inscrits desc, pays_code limit 1),
    (select pays_code from resultats_pays where session_id = p_session and joueurs_termines >= 10
      order by niveau_moyen desc, joueurs_termines desc limit 1),
    (select niveau_moyen from resultats_pays where session_id = p_session and joueurs_termines >= 10
      order by niveau_moyen desc, joueurs_termines desc limit 1),
    (select r.joueur_id from resultats_joueurs r join joueurs j on j.id = r.joueur_id
      where r.session_id = p_session and r.rang = 1 order by j.paye_le limit 1),
    (select count(*) from joueurs where session_id = p_session and statut_paiement = 'paye' and offre = 'defi')
  on conflict (session_id) do update set pays_code = excluded.pays_code, pays_points = excluded.pays_points,
    malin_code = excluded.malin_code, malin_niveau = excluded.malin_niveau, champion_joueur_id = excluded.champion_joueur_id,
    inscrits = excluded.inscrits, fige_le = now();

  update sessions set cloturee_le = now() where id = p_session;
  insert into signaux_direct (cle, version, maj_le) values ('session-' || p_session, 1, now())
  on conflict (cle) do update set version = signaux_direct.version + 1, maj_le = now();

  return jsonb_build_object('session', p_session, 'parties_arretees', v_fermees, 'joueurs_classes', v_joueurs);
end $$;

-- Bucket privé des certificats (lecture uniquement par liens signés créés côté serveur)
do $$
begin
  insert into storage.buckets (id, name, public) values ('certificats', 'certificats', false) on conflict (id) do nothing;
exception when undefined_table then raise notice 'storage absent (base locale)';
end $$;

-- ---------------------------------------------------------------------
-- 6. E-MAILS PROGRAMMÉS : une seule fois chacun
-- ---------------------------------------------------------------------
alter table public.emails_envois add column if not exists reinitialise_le timestamptz;
create unique index if not exists emails_une_fois on public.emails_envois (joueur_id, type)
  where type in ('cest_parti', 'relance', 'resultats') and reinitialise_le is null;

-- Désabonnement des e-mails promotionnels (lien dans les e-mails) : jeton secret par joueur
alter table public.joueurs add column if not exists jeton_prefs uuid not null default gen_random_uuid();
create unique index if not exists joueurs_jeton_prefs on public.joueurs (jeton_prefs);
create or replace function public.desabonner(p_jeton uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_email text;
begin
  select email into v_email from joueurs where jeton_prefs = p_jeton;
  if v_email is null then return false; end if;
  update joueurs set consent_emails = false where lower(email) = lower(v_email);
  return true;
end $$;
revoke all on function public.desabonner(uuid) from public;
grant execute on function public.desabonner(uuid) to anon, authenticated;

-- Moment de la relance : J+5 à l'heure du départ (18 décembre 12 h pour la session 1).
-- Pour une session courte (test), au même endroit en proportion.
create or replace function public.moment_relance(s sessions)
returns timestamptz language sql immutable as $$
  select case when s.fin - s.debut >= interval '5 days' then s.debut + interval '4 days'
              else s.debut + (s.fin - s.debut) * 0.6 end
$$;

-- Joueurs à qui envoyer un e-mail programmé maintenant
create or replace function public.taches_candidats(p_type text, p_limite int default 40)
returns table (joueur_id uuid, session_id smallint)
language sql stable security definer set search_path = public as $$
  select j.id, j.session_id
  from joueurs j join sessions s on s.id = j.session_id
  where j.statut_paiement = 'paye' and j.offre = 'defi'
    and not exists (select 1 from emails_envois e where e.joueur_id = j.id and e.type = p_type and e.reinitialise_le is null)
    and case p_type
      -- inscrits AVANT le départ (ceux qui s'inscrivent pendant la session ont l'info dans la bienvenue)
      when 'cest_parti' then now() >= s.debut and now() < s.fin - interval '1 hour' and j.paye_le < s.debut
      when 'relance' then now() >= moment_relance(s) and now() < s.fin - interval '2 hours'
           and (j.paye_le < now() - interval '6 hours' or s.est_test)
           and not exists (select 1 from parties pa where pa.joueur_id = j.id and pa.session_id = j.session_id and pa.archivee_le is null)
      when 'resultats' then s.cloturee_le is not null and s.cloturee_le > now() - interval '14 days'
           and exists (select 1 from resultats_joueurs r where r.joueur_id = j.id and r.session_id = j.session_id
                        and (r.certificat_path is not null or r.certificat_tentatives >= 3))
      else false end
  order by j.paye_le
  limit greatest(1, least(p_limite, 200))
$$;

create or replace function public.taches_sessions_a_cloturer()
returns setof smallint language sql stable security definer set search_path = public as $$
  select id from sessions where cloturee_le is null and now() > fin + interval '30 minutes' and fin > now() - interval '60 days'
  order by fin
$$;

-- Clé partagée entre pg_cron et l'Edge Function « taches » (générée ici, ne quitte jamais le serveur)
create table if not exists public.taches_config (
  id  smallint primary key default 1 check (id = 1),
  cle text not null default md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text),
  derniere_execution timestamptz,
  dernier_bilan jsonb
);
alter table public.taches_config enable row level security;
revoke all on public.taches_config from anon, authenticated;
insert into public.taches_config (id) values (1) on conflict (id) do nothing;

revoke all on function public.cloturer_session(smallint), public.taches_candidats(text, int),
  public.taches_sessions_a_cloturer(), public.moment_relance(sessions) from public, anon, authenticated;
grant execute on function public.cloturer_session(smallint), public.taches_candidats(text, int),
  public.taches_sessions_a_cloturer() to service_role;

-- Planification : toutes les 15 minutes (pg_net appelle l'Edge Function)
do $$
begin
  create extension if not exists pg_net;
  perform cron.unschedule(jobid) from cron.job where jobname = 'taches-defi';
  perform cron.schedule('taches-defi', '*/15 * * * *', $cmd$
    select net.http_post(
      url := 'https://cieslansoxttfmhspsqm.supabase.co/functions/v1/taches',
      headers := jsonb_build_object('Content-Type', 'application/json',
                                    'x-taches-cle', (select cle from public.taches_config where id = 1)),
      body := '{}'::jsonb,
      timeout_milliseconds := 150000)
  $cmd$);
exception when others then
  raise warning 'Planification impossible (%) : à refaire sur Supabase', sqlerrm;
end $$;

-- ---------------------------------------------------------------------
-- 7. ADMIN : parties, nouvelle partie autorisée, statistiques, parties de test
-- ---------------------------------------------------------------------
create or replace function public.admin_parties(p_session smallint)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'partie_id', pa.id, 'joueur_id', j.id, 'pseudo', j.pseudo, 'email', j.email, 'drapeau', p.drapeau,
    'niveau', pa.niveau_atteint, 'vies', pa.vies_restantes, 'temps_ms', pa.temps_total_ms,
    'questions', pa.questions_passees, 'bonnes', pa.bonnes_reponses,
    'statut', case when pa.archivee_le is not null then 'archivee' when pa.fin_le is not null then 'terminee' else 'en_cours' end,
    'test', pa.test, 'debut_le', pa.debut_le, 'fin_le', pa.fin_le, 'archivee_le', pa.archivee_le, 'archive_motif', pa.archive_motif
  ) order by pa.debut_le desc), '[]'::jsonb)
  from parties pa join joueurs j on j.id = pa.joueur_id join pays p on p.code = j.pays_code
  where pa.session_id = p_session
$$;

-- Nouvelle partie autorisée (panne avérée) : l'ancienne est archivée, jamais supprimée
create or replace function public.admin_autoriser_partie(p_joueur uuid, p_motif text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if coalesce(btrim(p_motif), '') = '' then raise exception 'Motif obligatoire'; end if;
  update parties set archivee_le = now(), archive_motif = left(btrim(p_motif), 300),
         question_courante_id = null, question_envoyee_le = null, ordre_choix = null
   where joueur_id = p_joueur and archivee_le is null;
  get diagnostics n = row_count;
  return jsonb_build_object('archivees', n);
end $$;

-- Réussite de chaque question et répartition des niveaux (vraies parties uniquement)
create or replace function public.admin_stats_partie(p_session smallint)
returns jsonb language sql stable security definer set search_path = public as $$
  with vraies as (
    select pa.* from parties pa join joueurs j on j.id = pa.joueur_id join sessions s on s.id = pa.session_id
    where pa.session_id = p_session and pa.archivee_le is null and not pa.test and not s.est_test and j.statut_paiement = 'paye'
  )
  select jsonb_build_object(
    'parties', (select count(*) from vraies),
    'terminees', (select count(*) from vraies where fin_le is not null),
    'questions', coalesce((select jsonb_agg(jsonb_build_object(
        'niveau', q.niveau, 'ordre', q.ordre, 'theme', q.theme, 'enonce', left(q.enonce, 90), 'temps', q.temps_secondes,
        'memoire', q.a_memoriser is not null,
        'reponses', (select count(*) from parties_reponses r join vraies v on v.id = r.partie_id where r.question_id = q.id),
        'bonnes', (select count(*) from parties_reponses r join vraies v on v.id = r.partie_id where r.question_id = q.id and r.correct),
        'temps_ecoules', (select count(*) from parties_reponses r join vraies v on v.id = r.partie_id where r.question_id = q.id and r.choix_donne is null),
        'temps_moyen_ms', (select round(avg(r.temps_ms)) from parties_reponses r join vraies v on v.id = r.partie_id where r.question_id = q.id)
      ) order by q.niveau, q.ordre) from questions q where q.session_id = session_questions(p_session)), '[]'::jsonb),
    'niveaux', (select jsonb_agg(jsonb_build_object('niveau', n, 'joueurs',
        (select count(*) from vraies where fin_le is not null and niveau_atteint = n)) order by n) from generate_series(0, 10) n)
  )
$$;

-- Partie de test pour l'admin, dans la session de test (99) : autant qu'il veut, à tout moment
-- Inscription (gratuite, cachée) du compte admin à la session de test
create or replace function public.admin_joueur_test(p_email text, p_pays text default 'BE')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_user uuid; v_joueur uuid;
begin
  select id into v_user from auth.users where lower(email) = lower(p_email);
  if v_user is null then raise exception 'Compte introuvable'; end if;
  select id into v_joueur from joueurs where user_id = v_user and session_id = 99;
  if v_joueur is null then
    insert into joueurs (user_id, session_id, pseudo, pays_code, ville, email, offre, statut_paiement, montant_centimes, paye_le,
                         au_generique, cgv_acceptees_le, consent_emails)
    values (v_user, 99, 'Admin Test', coalesce(p_pays, 'BE'), 'Bruxelles', lower(p_email), 'defi', 'paye', 0, now(), false, now(), true)
    returning id into v_joueur;
  end if;
  return v_joueur;
end $$;

create or replace function public.admin_partie_test(p_email text, p_pays text default 'BE')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_joueur uuid := admin_joueur_test(p_email, p_pays); v_premiere bigint; v_src smallint := session_questions(99::smallint);
begin
  select id into v_premiere from questions where session_id = v_src order by niveau, ordre limit 1;
  if v_premiere is null then raise exception 'Aucune question pour la session %', v_src; end if;
  update parties set archivee_le = now(), archive_motif = 'Nouvelle partie de test',
         question_courante_id = null, question_envoyee_le = null, ordre_choix = null
   where joueur_id = v_joueur and archivee_le is null;
  insert into parties (joueur_id, session_id, question_courante_id, test) values (v_joueur, 99, v_premiere, true);
  return jsonb_build_object('joueur_id', v_joueur);
end $$;

-- Remet la session de test à zéro pour refaire le parcours complet (e-mails compris)
create or replace function public.admin_reinitialiser_test()
returns jsonb language plpgsql security definer set search_path = public as $$
declare n_p int; n_e int;
begin
  update parties set archivee_le = now(), archive_motif = 'Réinitialisation de la session de test',
         question_courante_id = null, question_envoyee_le = null, ordre_choix = null
   where session_id = 99 and archivee_le is null;
  get diagnostics n_p = row_count;
  update emails_envois set reinitialise_le = now()
   where reinitialise_le is null and type in ('cest_parti', 'relance', 'resultats')
     and joueur_id in (select id from joueurs where session_id = 99);
  get diagnostics n_e = row_count;
  update sessions set cloturee_le = null where id = 99 and est_test;
  return jsonb_build_object('parties_archivees', n_p, 'emails_reinitialises', n_e);
end $$;

-- Statistiques globales : jamais la session de test
create or replace function public.admin_stats(p_session smallint default null)
returns jsonb language sql stable security definer set search_path = public as $$
  with j as (
    select * from joueurs where statut_paiement = 'paye' and offre = 'defi'
      and (p_session is null or session_id = p_session)
      and session_id not in (select id from sessions where est_test)
  )
  select jsonb_build_object(
    'inscrits',        (select count(*) from j),
    'ca_centimes',     (select coalesce(sum(montant_centimes), 0) from j),
    'parraines',       (select count(*) from j where parrain_id is not null),
    'rembourses',      (select count(*) from joueurs where statut_paiement = 'rembourse' and (p_session is null or session_id = p_session)),
    'essais',          (select count(*) from essais),
    'vitrines',        (select jsonb_object_agg(statut, n) from (select v.statut, count(*) n from vitrines v join j on j.id = v.joueur_id group by 1) x),
    'emails_erreur',   (select count(*) from emails_envois where statut = 'erreur' and reinitialise_le is null),
    'par_jour',        coalesce((select jsonb_agg(jsonb_build_object('jour', jour, 'n', n) order by jour)
                         from (select (paye_le at time zone 'Europe/Brussels')::date jour, count(*) n from j group by 1) x), '[]'::jsonb),
    'par_pays',        coalesce((select jsonb_agg(jsonb_build_object('code', p.code, 'nom', p.nom, 'drapeau', p.drapeau, 'n', x.n) order by x.n desc)
                         from (select pays_code, count(*) n from j group by 1) x join pays p on p.code = x.pays_code), '[]'::jsonb)
  )
$$;

create or replace function public.admin_sessions()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'nom', s.nom, 'est_test', s.est_test, 'questions_de', s.questions_de, 'cloturee_le', s.cloturee_le,
    'inscriptions_debut', to_char(s.inscriptions_debut at time zone 'Europe/Brussels', 'YYYY-MM-DD"T"HH24:MI'),
    'inscriptions_fin',   to_char(s.inscriptions_fin   at time zone 'Europe/Brussels', 'YYYY-MM-DD"T"HH24:MI'),
    'debut',              to_char(s.debut              at time zone 'Europe/Brussels', 'YYYY-MM-DD"T"HH24:MI'),
    'fin',                to_char(s.fin                at time zone 'Europe/Brussels', 'YYYY-MM-DD"T"HH24:MI'),
    'relance',            to_char(moment_relance(s)    at time zone 'Europe/Brussels', 'YYYY-MM-DD"T"HH24:MI'),
    'pack_path', s.pack_path, 'pack_nom', s.pack_nom, 'pack_description', s.pack_description, 'pack_annonce', s.pack_annonce,
    'inscrits', (select count(*) from joueurs j where j.session_id = s.id and j.statut_paiement = 'paye' and j.offre = 'defi'),
    'sans_pack', (select count(*) from joueurs j where j.session_id = s.id and j.statut_paiement = 'paye' and j.pack_envoye_le is null),
    'pack_depose', exists (select 1 from storage.objects o where o.bucket_id = 'packs' and o.name = s.pack_path),
    'emails', (select jsonb_object_agg(type, n) from (select e.type, count(*) n from emails_envois e join joueurs j on j.id = e.joueur_id
                where j.session_id = s.id and e.statut = 'envoye' and e.reinitialise_le is null
                  and e.type in ('cest_parti', 'relance', 'resultats') group by 1) x),
    'certificats', (select count(*) from resultats_joueurs r where r.session_id = s.id and r.certificat_path is not null)
  ) order by s.est_test, s.id), '[]'::jsonb)
  from sessions s
$$;

revoke all on function public.admin_parties(smallint), public.admin_autoriser_partie(uuid, text), public.admin_stats_partie(smallint),
  public.admin_partie_test(text, text), public.admin_joueur_test(text, text), public.admin_reinitialiser_test(), public.admin_stats(smallint), public.admin_sessions()
  from public, anon, authenticated;
grant execute on function public.admin_parties(smallint), public.admin_autoriser_partie(uuid, text), public.admin_stats_partie(smallint),
  public.admin_partie_test(text, text), public.admin_joueur_test(text, text), public.admin_reinitialiser_test(), public.admin_stats(smallint), public.admin_sessions()
  to service_role;

-- ---------------------------------------------------------------------
-- 8. DROITS DES VUES : lecture seule pour le public (les vues internes restent privées)
-- ---------------------------------------------------------------------
revoke all on public.guerre_pays, public.classement_joueurs, public.classement_villes, public.stats_niveaux,
  public.stats_publiques, public.palmares_sessions, public.generique_pseudos, public.pays_plus_malin from anon, authenticated;
grant select on public.guerre_pays, public.classement_joueurs, public.classement_villes, public.stats_niveaux,
  public.stats_publiques, public.palmares_sessions, public.generique_pseudos, public.pays_plus_malin to anon, authenticated;
revoke all on public.guerre_pays_toutes from anon, authenticated;

-- Instantanés de la carte : jamais la session de test
create or replace function public.prendre_instantane_carte()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.carte_instantanes (session_id, jour, pays_code, points, part_pct, inscrits)
  select g.session_id, (now() at time zone 'Europe/Brussels')::date, g.code, g.points, g.part_pct, g.inscrits
  from public.guerre_pays g
  join public.sessions s on s.id = g.session_id
  where now() between s.inscriptions_debut and s.fin + interval '1 day'
  on conflict (session_id, jour, pays_code)
  do update set points = excluded.points, part_pct = excluded.part_pct,
                inscrits = excluded.inscrits, pris_le = now();
  get diagnostics n = row_count;
  return n;
end $$;
