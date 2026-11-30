-- =====================================================================
--  LE DÉFI IMPOSSIBLE DES ZYGOS — schéma complet de la base Supabase
-- ---------------------------------------------------------------------
--  À coller en entier dans Supabase > SQL Editor > New query > Run.
--  Le script peut être relancé sans casse (il ne supprime aucune donnée).
--
--  Principes de sécurité :
--   • Row Level Security (RLS) activée sur TOUTES les tables.
--   • Le public (clé anon) ne lit que : pays, sessions et les VUES publiques.
--     Les vues ne montrent jamais d'email.
--   • Un joueur connecté lit uniquement SES lignes (joueur, vitrine, partie…).
--   • Aucune écriture directe sur les points, les paiements, la modération,
--     les parties ou les questions : uniquement par les Edge Functions
--     (clé service_role, qui contourne la RLS côté serveur).
--   • Seule exception : le public peut ENREGISTRER un essai gratuit anonyme
--     (table essais), avec des contrôles stricts sur les valeurs.
--   • Les questions de la partie officielle et leurs solutions ne sont
--     JAMAIS lisibles par le navigateur.
-- =====================================================================

set client_min_messages = warning;  -- masque les messages d'information sans importance

-- ---------------------------------------------------------------------
-- 0. Fonctions utilitaires
-- ---------------------------------------------------------------------
create or replace function public.maj_date_modif()
returns trigger language plpgsql as $$
begin
  new.maj_le := now();
  return new;
end $$;

-- Code de parrainage lisible : 8 caractères, sans 0/O/1/I pour éviter les confusions
create or replace function public.nouveau_code_parrainage()
returns text language sql volatile as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '')
  from generate_series(1, 8)
$$;

-- Certificat selon le niveau atteint (0 = pas de certificat)
create or replace function public.certificat(niveau int)
returns text language sql immutable as $$
  select case
    when niveau is null or niveau < 1 then null
    when niveau <= 4 then 'bronze'
    when niveau <= 7 then 'argent'
    when niveau <= 9 then 'or'
    else 'legende'
  end
$$;

-- ---------------------------------------------------------------------
-- 1. PAYS (avec une couleur bien distincte par pays sur la carte)
-- ---------------------------------------------------------------------
create table if not exists public.pays (
  code     text primary key check (code ~ '^[A-Z]{2}$'),
  nom      text not null,
  drapeau  text not null default '🏳️',
  couleur  text not null check (couleur ~ '^#[0-9A-Fa-f]{6}$'),
  ordre    smallint not null default 100,   -- ordre d'affichage dans les listes
  actif    boolean not null default true
);

insert into public.pays (code, nom, drapeau, couleur, ordre) values
  ('FR', 'France',        '🇫🇷', '#3B82F6', 1),
  ('BE', 'Belgique',      '🇧🇪', '#FFD400', 2),
  ('CI', 'Côte d''Ivoire','🇨🇮', '#FF7A1A', 3),
  ('SN', 'Sénégal',       '🇸🇳', '#16A34A', 4),
  ('CH', 'Suisse',        '🇨🇭', '#E63946', 5),
  ('CA', 'Canada',        '🇨🇦', '#D946EF', 6),
  ('MA', 'Maroc',         '🇲🇦', '#0D9488', 7),
  ('CM', 'Cameroun',      '🇨🇲', '#8B5CF6', 8),
  ('LU', 'Luxembourg',    '🇱🇺', '#7DD3FC', 9),
  ('TN', 'Tunisie',       '🇹🇳', '#FB7185', 10),
  ('DZ', 'Algérie',       '🇩🇿', '#A3E635', 11),
  ('CD', 'RD Congo',      '🇨🇩', '#B45309', 12),
  ('XX', 'Autre pays',    '🌍', '#A3A3A3', 99)
on conflict (code) do nothing;
-- Pour ajouter un pays plus tard :
-- insert into public.pays (code, nom, drapeau, couleur, ordre) values ('ML','Mali','🇲🇱','#84CC16',13);

-- ---------------------------------------------------------------------
-- 2. SESSIONS (départ commun, répétables)
-- ---------------------------------------------------------------------
create table if not exists public.sessions (
  id                  smallint primary key,          -- = numéro de session
  nom                 text not null,
  inscriptions_debut  timestamptz not null,
  inscriptions_fin    timestamptz not null,
  debut               timestamptz not null,
  fin                 timestamptz not null,
  check (inscriptions_debut < inscriptions_fin),
  check (debut < fin),
  check (inscriptions_fin <= fin)
);

insert into public.sessions (id, nom, inscriptions_debut, inscriptions_fin, debut, fin) values
  (1, 'Session 1',
      '2026-12-05 00:00:00 Europe/Brussels',
      '2026-12-20 23:59:59 Europe/Brussels',
      '2026-12-14 12:00:00 Europe/Brussels',
      '2026-12-20 23:59:59 Europe/Brussels'),
  (2, 'Session 2',
      '2026-12-21 00:00:00 Europe/Brussels',
      '2027-01-03 23:59:59 Europe/Brussels',
      '2026-12-28 12:00:00 Europe/Brussels',
      '2027-01-03 23:59:59 Europe/Brussels')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 3. JOUEURS (une ligne par personne ET par session)
-- ---------------------------------------------------------------------
create table if not exists public.joueurs (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id) on delete cascade,
  session_id         smallint not null references public.sessions (id),
  pseudo             text not null check (char_length(pseudo) between 3 and 20
                                          and pseudo ~ '^[[:alnum:] _.''-]+$'),
  pays_code          text not null references public.pays (code),
  ville              text check (ville is null or char_length(ville) <= 60),
  email              text not null check (position('@' in email) > 1),
  offre              text not null default 'defi'
                       check (offre in ('defi', 'bloc', 'sponsor')),
  statut_paiement    text not null default 'en_attente'
                       check (statut_paiement in ('en_attente', 'paye', 'rembourse')),
  montant_centimes   integer check (montant_centimes is null or montant_centimes >= 0),
  stripe_session_id  text unique,                    -- rempli par l'Edge Function de paiement
  paye_le            timestamptz,
  code_parrainage    text not null unique default public.nouveau_code_parrainage(),
  parrain_id         uuid references public.joueurs (id) on delete set null,
  au_generique       boolean not null default true,  -- nom au générique final
  pack_envoye_le     timestamptz,                    -- livraison du Pack Fêtes
  cree_le            timestamptz not null default now(),
  maj_le             timestamptz not null default now(),
  unique (user_id, session_id),
  check (parrain_id is null or parrain_id <> id)
);
-- Pseudo unique dans une session, sans tenir compte des majuscules
create unique index if not exists joueurs_pseudo_session_uniq
  on public.joueurs (session_id, lower(pseudo));
create index if not exists joueurs_session_pays_idx
  on public.joueurs (session_id, pays_code) where statut_paiement = 'paye';

drop trigger if exists joueurs_maj on public.joueurs;
create trigger joueurs_maj before update on public.joueurs
  for each row execute function public.maj_date_modif();

-- ---------------------------------------------------------------------
-- 4. VITRINES (lien + accroche des joueurs, et logos « À la une » des marques)
-- ---------------------------------------------------------------------
create table if not exists public.vitrines (
  id            uuid primary key default gen_random_uuid(),
  joueur_id     uuid not null unique references public.joueurs (id) on delete cascade,
  lien          text not null check (lien ~* '^https://[^[:space:]]+$' and char_length(lien) <= 300),
  accroche      text not null check (char_length(accroche) between 1 and 80),
  logo          text check (logo is null or logo ~* '^https://[^[:space:]]+$'),
  statut        text not null default 'en_attente'
                  check (statut in ('en_attente', 'validee', 'refusee')),
  motif_refus   text,
  modere_le     timestamptz,
  cree_le       timestamptz not null default now(),
  maj_le        timestamptz not null default now(),
  check (statut <> 'refusee' or motif_refus is not null)
);

drop trigger if exists vitrines_maj on public.vitrines;
create trigger vitrines_maj before update on public.vitrines
  for each row execute function public.maj_date_modif();

-- ---------------------------------------------------------------------
-- 5. SPONSORS DU JOUR (« La carte du jour présentée par… », 7 places par session)
-- ---------------------------------------------------------------------
create table if not exists public.sponsors_jour (
  id           uuid primary key default gen_random_uuid(),
  session_id   smallint not null references public.sessions (id),
  jour         date not null,                         -- date à Bruxelles
  joueur_id    uuid references public.joueurs (id) on delete set null,  -- la marque (offre 'sponsor')
  nom_affiche  text not null check (char_length(nom_affiche) between 1 and 40),
  lien         text check (lien is null or lien ~* '^https://[^[:space:]]+$'),
  logo         text check (logo is null or logo ~* '^https://[^[:space:]]+$'),
  statut       text not null default 'en_attente'
                 check (statut in ('en_attente', 'validee', 'refusee')),
  cree_le      timestamptz not null default now(),
  unique (session_id, jour)            -- une seule place par jour → 7 places par session
);

create or replace function public.verifier_jour_sponsor()
returns trigger language plpgsql as $$
declare s public.sessions;
begin
  select * into s from public.sessions where id = new.session_id;
  if new.jour < (s.debut at time zone 'Europe/Brussels')::date
     or new.jour > (s.fin at time zone 'Europe/Brussels')::date then
    raise exception 'Le jour % est en dehors de la session %', new.jour, new.session_id;
  end if;
  return new;
end $$;
drop trigger if exists sponsors_jour_verif on public.sponsors_jour;
create trigger sponsors_jour_verif before insert or update on public.sponsors_jour
  for each row execute function public.verifier_jour_sponsor();

-- ---------------------------------------------------------------------
-- 6. QUESTIONS (sans la bonne réponse) et SOLUTIONS (jamais publiques)
-- ---------------------------------------------------------------------
create table if not exists public.questions (
  id          bigint generated always as identity primary key,
  session_id  smallint not null references public.sessions (id),
  niveau      smallint not null check (niveau between 1 and 10),
  ordre       smallint not null check (ordre between 1 and 2),
  enonce      text not null,
  choix       jsonb not null check (jsonb_typeof(choix) = 'array'
                                    and jsonb_array_length(choix) between 2 and 6),
  image       text,                                   -- facultatif (question d'observation)
  unique (session_id, niveau, ordre)
);

create table if not exists public.questions_solutions (
  question_id    bigint primary key references public.questions (id) on delete cascade,
  bonne_reponse  smallint not null check (bonne_reponse >= 0)  -- index dans questions.choix (ordre d'origine)
);

-- ---------------------------------------------------------------------
-- 7. PARTIES (une seule par joueur et par session) et RÉPONSES
-- ---------------------------------------------------------------------
create table if not exists public.parties (
  id                    uuid primary key default gen_random_uuid(),
  joueur_id             uuid not null references public.joueurs (id) on delete cascade,
  session_id            smallint not null references public.sessions (id),
  debut_le              timestamptz not null default now(),
  fin_le                timestamptz,
  niveau_atteint        smallint not null default 0 check (niveau_atteint between 0 and 10),
  vies_restantes        smallint not null default 3 check (vies_restantes between 0 and 3),
  temps_total_ms        integer not null default 0 check (temps_total_ms >= 0),
  -- état du moteur de jeu (rempli uniquement par l'Edge Function)
  question_courante_id  bigint references public.questions (id),
  question_envoyee_le   timestamptz,
  ordre_choix           jsonb,          -- ordre mélangé des choix envoyé au joueur
  unique (joueur_id, session_id)        -- UNE seule partie, UNE seule tentative
);
create index if not exists parties_session_idx on public.parties (session_id);

create table if not exists public.parties_reponses (
  id            bigint generated always as identity primary key,
  partie_id     uuid not null references public.parties (id) on delete cascade,
  question_id   bigint not null references public.questions (id),
  choix_donne   smallint,                -- index d'origine ; null = temps écoulé
  temps_ms      integer not null check (temps_ms between 0 and 60000),
  correct       boolean not null,
  repondu_le    timestamptz not null default now(),
  unique (partie_id, question_id)
);

-- ---------------------------------------------------------------------
-- 8. INSTANTANÉS DE LA CARTE (un par jour à 12 h, pour les Shorts avant/après)
-- ---------------------------------------------------------------------
create table if not exists public.carte_instantanes (
  id          bigint generated always as identity primary key,
  session_id  smallint not null references public.sessions (id),
  jour        date not null,                 -- date à Bruxelles
  pris_le     timestamptz not null default now(),
  pays_code   text not null references public.pays (code),
  points      integer not null,
  part_pct    numeric(5,2) not null,
  inscrits    integer not null,
  unique (session_id, jour, pays_code)
);

-- ---------------------------------------------------------------------
-- 9. ESSAIS GRATUITS (anonymes : aucun email, aucune donnée perso)
-- ---------------------------------------------------------------------
create table if not exists public.essais (
  id              bigint generated always as identity primary key,
  score           smallint not null check (score between 0 and 5),
  vies_restantes  smallint not null check (vies_restantes between 0 and 3),
  pays_code       text references public.pays (code),
  cree_le         timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 10. SIGNAUX TEMPS RÉEL
--  Les vues ne peuvent pas être écoutées en Realtime, et les tables
--  privées ne doivent pas l'être. Cette petite table publique « clignote »
--  à chaque changement utile : la page d'accueil l'écoute, puis relit les vues.
-- ---------------------------------------------------------------------
create table if not exists public.signaux_direct (
  cle      text primary key,           -- 'session-1', 'session-2', 'essais'
  version  bigint not null default 0,
  maj_le   timestamptz not null default now()
);

create or replace function public.signaler_changement()
returns trigger language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if tg_table_name = 'essais' then
    k := 'essais';
  else
    k := 'session-' || coalesce(new.session_id, old.session_id);
  end if;
  insert into public.signaux_direct (cle, version, maj_le) values (k, 1, now())
  on conflict (cle) do update set version = signaux_direct.version + 1, maj_le = now();
  return null;
end $$;

drop trigger if exists joueurs_signal on public.joueurs;
create trigger joueurs_signal after insert or update or delete on public.joueurs
  for each row execute function public.signaler_changement();
drop trigger if exists parties_signal on public.parties;
create trigger parties_signal after insert or update or delete on public.parties
  for each row execute function public.signaler_changement();
drop trigger if exists vitrines_signal on public.vitrines;
drop trigger if exists essais_signal on public.essais;
create trigger essais_signal after insert on public.essais
  for each row execute function public.signaler_changement();

-- Les vitrines n'ont pas de session_id : signal dédié
create or replace function public.signaler_vitrine()
returns trigger language plpgsql security definer set search_path = public as $$
declare s smallint;
begin
  select session_id into s from public.joueurs where id = coalesce(new.joueur_id, old.joueur_id);
  if s is not null then
    insert into public.signaux_direct (cle, version, maj_le) values ('session-' || s, 1, now())
    on conflict (cle) do update set version = signaux_direct.version + 1, maj_le = now();
  end if;
  return null;
end $$;
create trigger vitrines_signal after insert or update or delete on public.vitrines
  for each row execute function public.signaler_vitrine();

-- =====================================================================
-- 11. VUES PUBLIQUES
--  Elles s'exécutent avec les droits de leur propriétaire : elles peuvent
--  donc lire les tables privées, mais n'exposent QUE les colonnes listées
--  ici (jamais d'email, jamais d'id Auth, jamais de bonne réponse).
-- =====================================================================

-- Classement des joueurs (par session) : niveau desc, puis temps total asc.
-- Seuls les joueurs payés de l'offre « defi » y figurent. Ceux qui n'ont
-- pas encore fini leur partie apparaissent en bas, sans rang.
create or replace view public.classement_joueurs as
select
  j.session_id,
  j.pseudo,
  j.pays_code,
  p.nom      as pays_nom,
  p.drapeau,
  j.ville,
  case when pa.fin_le is not null then pa.niveau_atteint end   as niveau_atteint,
  case when pa.fin_le is not null then pa.temps_total_ms end   as temps_total_ms,
  public.certificat(case when pa.fin_le is not null then pa.niveau_atteint end) as certificat,
  (pa.fin_le is not null) as partie_terminee,
  case when pa.fin_le is not null then
    rank() over (partition by j.session_id, (pa.fin_le is not null)
                 order by pa.niveau_atteint desc, pa.temps_total_ms asc)
  end as rang,
  case when v.statut = 'validee' then v.lien     end as vitrine_lien,
  case when v.statut = 'validee' then v.accroche end as vitrine_accroche,
  case when v.statut = 'validee' then v.logo     end as vitrine_logo,
  j.paye_le
from public.joueurs j
join public.pays p on p.code = j.pays_code
left join public.parties pa  on pa.joueur_id = j.id and pa.session_id = j.session_id
left join public.vitrines v  on v.joueur_id = j.id
where j.statut_paiement = 'paye'
  and j.offre = 'defi';

-- Guerre des pays (par session) : 10 points par inscrit payé + 1 point par
-- niveau atteint (parties en cours comprises, pour que la carte bouge en direct).
create or replace view public.guerre_pays as
with base as (
  select
    s.id as session_id,
    p.code, p.nom, p.drapeau, p.couleur, p.ordre,
    count(j.id)                                               as inscrits,
    coalesce(sum(pa.niveau_atteint), 0)                       as points_niveaux,
    count(pa.id) filter (where pa.fin_le is not null)         as joueurs_termines,
    avg(pa.niveau_atteint) filter (where pa.fin_le is not null) as niveau_moyen
  from public.sessions s
  cross join public.pays p
  left join public.joueurs j
         on j.session_id = s.id and j.pays_code = p.code
        and j.statut_paiement = 'paye' and j.offre = 'defi'
  left join public.parties pa on pa.joueur_id = j.id and pa.session_id = s.id
  where p.actif
  group by s.id, p.code, p.nom, p.drapeau, p.couleur, p.ordre
), pts as (
  select *, (inscrits * 10 + points_niveaux)::int as points from base
)
select
  session_id, code, nom, drapeau, couleur,
  points,
  inscrits::int,
  joueurs_termines::int,
  round(niveau_moyen, 2) as niveau_moyen,
  case when sum(points) over (partition by session_id) > 0
       then round(100.0 * points / sum(points) over (partition by session_id), 2)
       else 0 end as part_pct,
  case when points > 0
       then rank() over (partition by session_id order by points desc) end as rang,
  (joueurs_termines >= 10) as eligible_malin
from pts;

-- « Pays le plus malin » : meilleur niveau moyen, avec au moins 10 joueurs ayant fini
create or replace view public.pays_plus_malin as
select distinct on (session_id)
  session_id, code, nom, drapeau, couleur, niveau_moyen, joueurs_termines
from public.guerre_pays
where eligible_malin
order by session_id, niveau_moyen desc, joueurs_termines desc;

-- Taux de réussite par niveau (parmi les joueurs qui ont terminé leur partie)
create or replace view public.stats_niveaux as
with fin as (
  select pa.session_id, pa.niveau_atteint
  from public.parties pa
  join public.joueurs j on j.id = pa.joueur_id
  where pa.fin_le is not null and j.statut_paiement = 'paye'
)
select
  s.id as session_id,
  n.niveau::smallint as niveau,
  (select count(*) from fin where fin.session_id = s.id)::int as joueurs_termines,
  (select count(*) from fin where fin.session_id = s.id and fin.niveau_atteint >= n.niveau)::int as ont_atteint,
  case when (select count(*) from fin where fin.session_id = s.id) > 0
       then round(100.0 * (select count(*) from fin where fin.session_id = s.id and fin.niveau_atteint >= n.niveau)
                  / (select count(*) from fin where fin.session_id = s.id), 1)
  end as pct
from public.sessions s
cross join generate_series(1, 10) as n(niveau);

-- Compteurs publics (une ligne par session ; les essais sont un total global)
create or replace view public.stats_publiques as
select
  s.id as session_id,
  (select count(*) from public.joueurs j
    where j.session_id = s.id and j.statut_paiement = 'paye' and j.offre = 'defi')::int as inscrits,
  (select count(*) from public.essais)::int as essais,
  (select count(distinct j.pays_code) from public.joueurs j
    where j.session_id = s.id and j.statut_paiement = 'paye' and j.offre = 'defi')::int as pays
from public.sessions s;

-- Répartition des scores d'essai (pour « Tu as fait mieux que X % des visiteurs »)
create or replace view public.essais_repartition as
select sc.score::smallint as score,
       (select count(*) from public.essais e where e.score = sc.score)::int as nombre
from generate_series(0, 5) as sc(score);

-- Bandeau « À la une » (offre « bloc » à 40 €) : payé ET validé à la main
create or replace view public.vitrines_une as
select j.session_id, j.pseudo as nom, v.lien, v.accroche, v.logo, j.paye_le
from public.vitrines v
join public.joueurs j on j.id = v.joueur_id
where j.offre = 'bloc' and j.statut_paiement = 'paye' and v.statut = 'validee';

-- Sponsor du jour (offre « sponsor » à 250 €) : validé à la main
create or replace view public.sponsors_du_jour as
select sj.session_id, sj.jour, sj.nom_affiche, sj.lien, sj.logo
from public.sponsors_jour sj
where sj.statut = 'validee';

-- =====================================================================
-- 12. INSTANTANÉ QUOTIDIEN DE LA CARTE (12 h, heure de Bruxelles)
-- =====================================================================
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

-- Planification automatique avec pg_cron (inclus dans Supabase, même gratuit).
-- 11 h UTC = 12 h à Bruxelles en hiver (les sessions sont en décembre-janvier).
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'instantane-carte-midi';
  perform cron.schedule('instantane-carte-midi', '0 11 * * *', 'select public.prendre_instantane_carte()');
exception when others then
  raise warning 'pg_cron indisponible (%). Active-le dans Database > Extensions puis relance ce bloc.', sqlerrm;
end $$;

-- =====================================================================
-- 13. DROITS ET ROW LEVEL SECURITY
-- =====================================================================
alter table public.pays               enable row level security;
alter table public.sessions           enable row level security;
alter table public.joueurs            enable row level security;
alter table public.vitrines           enable row level security;
alter table public.sponsors_jour      enable row level security;
alter table public.questions          enable row level security;
alter table public.questions_solutions enable row level security;
alter table public.parties            enable row level security;
alter table public.parties_reponses   enable row level security;
alter table public.carte_instantanes  enable row level security;
alter table public.essais             enable row level security;
alter table public.signaux_direct     enable row level security;

-- On retire d'abord tous les droits accordés par défaut par Supabase…
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on function public.prendre_instantane_carte() from public, anon, authenticated;
revoke execute on function public.signaler_changement()     from public, anon, authenticated;
revoke execute on function public.signaler_vitrine()        from public, anon, authenticated;

-- …puis on n'accorde que le strict nécessaire.
grant select on public.pays, public.sessions, public.carte_instantanes, public.signaux_direct
  to anon, authenticated;
grant select on public.classement_joueurs, public.guerre_pays, public.pays_plus_malin,
                public.stats_niveaux, public.stats_publiques, public.essais_repartition,
                public.vitrines_une, public.sponsors_du_jour
  to anon, authenticated;
grant select on public.joueurs, public.vitrines, public.parties, public.parties_reponses
  to authenticated;
grant insert (score, vies_restantes, pays_code) on public.essais to anon, authenticated;

-- Lecture publique des tables de référence
drop policy if exists "pays lisibles par tous" on public.pays;
create policy "pays lisibles par tous" on public.pays
  for select to anon, authenticated using (actif);

drop policy if exists "sessions lisibles par tous" on public.sessions;
create policy "sessions lisibles par tous" on public.sessions
  for select to anon, authenticated using (true);

drop policy if exists "instantanes lisibles par tous" on public.carte_instantanes;
create policy "instantanes lisibles par tous" on public.carte_instantanes
  for select to anon, authenticated using (true);

drop policy if exists "signaux lisibles par tous" on public.signaux_direct;
create policy "signaux lisibles par tous" on public.signaux_direct
  for select to anon, authenticated using (true);

-- Un joueur connecté lit uniquement ses propres lignes
drop policy if exists "joueur lit sa ligne" on public.joueurs;
create policy "joueur lit sa ligne" on public.joueurs
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "joueur lit sa vitrine" on public.vitrines;
create policy "joueur lit sa vitrine" on public.vitrines
  for select to authenticated
  using (exists (select 1 from public.joueurs j where j.id = joueur_id and j.user_id = auth.uid()));

drop policy if exists "joueur lit sa partie" on public.parties;
create policy "joueur lit sa partie" on public.parties
  for select to authenticated
  using (exists (select 1 from public.joueurs j where j.id = joueur_id and j.user_id = auth.uid()));

drop policy if exists "joueur lit ses reponses" on public.parties_reponses;
create policy "joueur lit ses reponses" on public.parties_reponses
  for select to authenticated
  using (exists (select 1 from public.parties pa join public.joueurs j on j.id = pa.joueur_id
                 where pa.id = partie_id and j.user_id = auth.uid()));

-- Essais gratuits : le public peut en ENREGISTRER, jamais les lire ni les modifier
drop policy if exists "enregistrer un essai" on public.essais;
create policy "enregistrer un essai" on public.essais
  for insert to anon, authenticated
  with check (score between 0 and 5 and vies_restantes between 0 and 3);

-- AUCUNE politique d'écriture ailleurs : avec la RLS activée, toute écriture
-- depuis le navigateur sur joueurs, vitrines, sponsors_jour, parties,
-- parties_reponses, questions, questions_solutions ou carte_instantanes est
-- refusée. Les Edge Functions utilisent la clé service_role côté serveur.
-- questions et questions_solutions n'ont AUCUNE politique de lecture : les
-- questions officielles ne sont servies qu'une par une par l'Edge Function.

-- =====================================================================
-- 14. TEMPS RÉEL : publier la table des signaux
-- =====================================================================
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and tablename = 'signaux_direct') then
    alter publication supabase_realtime add table public.signaux_direct;
  end if;
end $$;

insert into public.signaux_direct (cle) values ('session-1'), ('session-2'), ('essais')
on conflict (cle) do nothing;

-- C'est fini ! Vérification rapide : la requête suivante doit afficher 2 sessions.
select id, nom, debut at time zone 'Europe/Brussels' as debut_bruxelles from public.sessions order by id;
