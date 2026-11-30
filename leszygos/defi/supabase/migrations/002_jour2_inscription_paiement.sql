-- =====================================================================
--  MIGRATION 002 — Jour 2 : inscription, paiement Stripe, Pack Fêtes, vitrine
--  À exécuter APRÈS schema.sql. Peut être relancée sans casse.
--
--  Rappel : un joueur (compte Auth) a déjà une ligne « joueurs » PAR session
--  (unique (user_id, session_id)) : la même personne peut donc participer
--  à la session 1 puis à la session 2 sans changement de structure.
-- =====================================================================
set client_min_messages = warning;

-- ---------------------------------------------------------------------
-- 1. Sessions : un Pack Fêtes par session + inscriptions ouvertes dès le 1er décembre
-- ---------------------------------------------------------------------
alter table public.sessions add column if not exists pack_path text;
-- Session 1 : le PDF déposé dans le bucket « packs ».
-- Session 2 : même fichier par défaut (à changer si un autre pack est déposé).
update public.sessions set pack_path = 'session-1/Pack-Fetes-des-Zygos.pdf' where pack_path is null;
update public.sessions set inscriptions_debut = '2026-12-01 00:00:00 Europe/Brussels'
  where id = 1 and inscriptions_debut > '2026-12-01 00:00:00 Europe/Brussels';

-- ---------------------------------------------------------------------
-- 2. Joueurs : consentements (preuve horodatée)
-- ---------------------------------------------------------------------
alter table public.joueurs
  add column if not exists cgv_acceptees_le             timestamptz,
  add column if not exists renonciation_retractation_le timestamptz,
  add column if not exists consent_emails               boolean not null default false;

-- ---------------------------------------------------------------------
-- 3. Paiements Stripe (idempotence : une ligne par Checkout Session)
-- ---------------------------------------------------------------------
create table if not exists public.paiements (
  id                 bigint generated always as identity primary key,
  stripe_session_id  text not null unique,
  stripe_event_id    text,
  payment_intent     text,
  montant_centimes   integer,
  devise             text,
  email              text,
  mode_live          boolean not null default false,
  statut             text not null default 'recu'
                       check (statut in ('recu', 'traite', 'doublon', 'erreur')),
  erreur             text,
  joueur_id          uuid references public.joueurs (id) on delete set null,
  metadata           jsonb,
  cree_le            timestamptz not null default now(),
  traite_le          timestamptz
);

-- ---------------------------------------------------------------------
-- 4. Réservations de pseudo (30 minutes, le temps de payer)
-- ---------------------------------------------------------------------
create table if not exists public.reservations_pseudo (
  session_id   smallint not null references public.sessions (id),
  pseudo_cle   text not null,              -- pseudo en minuscules
  pseudo       text not null,
  email        text not null,              -- en minuscules
  expire_le    timestamptz not null,
  cree_le      timestamptz not null default now(),
  primary key (session_id, pseudo_cle)
);

-- ---------------------------------------------------------------------
-- 5. Journal des e-mails (pour renvoyer depuis l'admin en cas d'échec)
-- ---------------------------------------------------------------------
create table if not exists public.emails_envois (
  id                bigint generated always as identity primary key,
  joueur_id         uuid references public.joueurs (id) on delete cascade,
  type              text not null default 'bienvenue',
  destinataire      text not null,
  statut            text not null default 'en_attente'
                      check (statut in ('en_attente', 'envoye', 'erreur')),
  brevo_message_id  text,
  erreur            text,
  tentatives        smallint not null default 0,
  cree_le           timestamptz not null default now(),
  maj_le            timestamptz not null default now()
);
create index if not exists emails_envois_statut_idx on public.emails_envois (statut) where statut <> 'envoye';

alter table public.paiements           enable row level security;
alter table public.reservations_pseudo enable row level security;
alter table public.emails_envois       enable row level security;
revoke all on public.paiements, public.reservations_pseudo, public.emails_envois from anon, authenticated;
-- Aucune politique : ces trois tables ne sont accessibles qu'aux Edge Functions (clé secret).

-- ---------------------------------------------------------------------
-- 6. Fonctions
-- ---------------------------------------------------------------------

-- Session dans laquelle une inscription faite MAINTENANT est rangée :
-- la session en cours si elle n'est pas terminée, sinon la suivante.
create or replace function public.session_inscription()
returns smallint language sql stable set search_path = public as $$
  select id from public.sessions
  where now() < inscriptions_fin and now() < fin
  order by debut
  limit 1
$$;

-- Nettoyage d'un pseudo : espaces en trop retirés
create or replace function public.nettoyer_pseudo(p text)
returns text language sql immutable as $$
  select btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g'))
$$;

-- Vérification en direct du pseudo (formulaire d'inscription).
-- Répond : 'libre' | 'pris' | 'invalide' | 'interdit' | 'ferme'
-- p_email (facultatif) : on ne se bloque pas soi-même avec sa propre réservation.
create or replace function public.pseudo_disponible(p_pseudo text, p_email text default null)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  s smallint;
  p text := public.nettoyer_pseudo(p_pseudo);
begin
  if char_length(p) < 3 or char_length(p) > 20 or p !~ '^[[:alnum:] _.''-]+$' then
    return 'invalide';
  end if;
  if lower(p) ~ '(zygo|admin|modérat|moderat|support|staff|officiel)' then
    return 'interdit';
  end if;
  s := public.session_inscription();
  if s is null then return 'ferme'; end if;
  if exists (select 1 from public.joueurs where session_id = s and lower(pseudo) = lower(p)) then
    return 'pris';
  end if;
  if exists (select 1 from public.reservations_pseudo r
             where r.session_id = s and r.pseudo_cle = lower(p) and r.expire_le > now()
               and (p_email is null or r.email <> lower(btrim(p_email)))) then
    return 'pris';
  end if;
  return 'libre';
end $$;

-- Réservation atomique d'un pseudo (appelée par create-checkout, clé secret).
-- Renvoie true si la réservation est obtenue (ou renouvelée par le même e-mail).
create or replace function public.reserver_pseudo(p_session smallint, p_pseudo text, p_email text, p_minutes int default 31)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  p text := public.nettoyer_pseudo(p_pseudo);
  e text := lower(btrim(p_email));
  n int;
begin
  delete from public.reservations_pseudo where expire_le < now() - interval '1 day';
  if exists (select 1 from public.joueurs where session_id = p_session and lower(pseudo) = lower(p)) then
    return false;
  end if;
  insert into public.reservations_pseudo (session_id, pseudo_cle, pseudo, email, expire_le)
  values (p_session, lower(p), p, e, now() + make_interval(mins => p_minutes))
  on conflict (session_id, pseudo_cle) do update
    set pseudo = excluded.pseudo, email = excluded.email, expire_le = excluded.expire_le, cree_le = now()
    where reservations_pseudo.email = excluded.email or reservations_pseudo.expire_le < now();
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- Enregistrement d'un paiement confirmé, en UNE transaction (appelée par stripe-webhook).
-- Idempotent : rejouer le même événement renvoie le joueur déjà créé (deja = true).
create or replace function public.enregistrer_inscription(
  p_stripe_session_id text, p_event_id text, p_payment_intent text,
  p_montant int, p_devise text, p_live boolean,
  p_user_id uuid, p_email text, p_pseudo text, p_pays text, p_ville text,
  p_consent_emails boolean, p_ref text, p_cgv_le timestamptz, p_renonciation_le timestamptz,
  p_metadata jsonb)
returns table (joueur_id uuid, session_id smallint, deja boolean, doublon boolean, email_id bigint)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  pa public.paiements;
  s smallint;
  j public.joueurs;
  parrain uuid;
  ps text := public.nettoyer_pseudo(p_pseudo);
  pays_ok text;
  essai int := 0;
  eid bigint;
begin
  insert into public.paiements (stripe_session_id, stripe_event_id, payment_intent, montant_centimes, devise, email, mode_live, metadata)
  values (p_stripe_session_id, p_event_id, p_payment_intent, p_montant, p_devise, lower(p_email), p_live, p_metadata)
  on conflict (stripe_session_id) do nothing;

  select * into pa from public.paiements where stripe_session_id = p_stripe_session_id for update;

  -- Déjà traité : on renvoie le résultat précédent, sans rien recréer
  if pa.joueur_id is not null then
    return query select pa.joueur_id, (select x.session_id from public.joueurs x where x.id = pa.joueur_id),
                        true, pa.statut = 'doublon', null::bigint;
    return;
  end if;

  s := public.session_inscription();
  if s is null then  -- toutes les sessions sont terminées : on range dans la dernière
    select id into s from public.sessions order by debut desc limit 1;
  end if;

  -- Même personne déjà inscrite à cette session : paiement en double (à rembourser)
  select * into j from public.joueurs where user_id = p_user_id and joueurs.session_id = s;
  if found then
    update public.paiements set statut = 'doublon', joueur_id = j.id, traite_le = now(),
           erreur = 'Déjà inscrit à cette session : paiement à rembourser'
     where id = pa.id;
    return query select j.id, s, false, true, null::bigint;
    return;
  end if;

  select code into pays_ok from public.pays where code = upper(p_pays) and actif;
  if pays_ok is null then pays_ok := 'XX'; end if;

  if p_ref is not null and p_ref <> '' then
    select x.id into parrain from public.joueurs x
     where x.code_parrainage = upper(btrim(p_ref)) and x.user_id <> p_user_id and x.statut_paiement = 'paye'
     order by x.cree_le desc limit 1;
  end if;

  -- Pseudo pris entre-temps (cas rare) : on ajoute un numéro
  loop
    begin
      insert into public.joueurs (user_id, session_id, pseudo, pays_code, ville, email, offre, statut_paiement,
                                  montant_centimes, stripe_session_id, paye_le, parrain_id,
                                  consent_emails, cgv_acceptees_le, renonciation_retractation_le)
      values (p_user_id, s, ps, pays_ok, nullif(left(btrim(coalesce(p_ville, '')), 60), ''), lower(p_email), 'defi', 'paye',
              p_montant, p_stripe_session_id, now(), parrain,
              coalesce(p_consent_emails, false), p_cgv_le, p_renonciation_le)
      returning * into j;
      exit;
    exception when unique_violation then
      essai := essai + 1;
      if essai > 5 then raise; end if;
      ps := left(public.nettoyer_pseudo(p_pseudo), 17) || (10 + floor(random() * 89))::int;
    end;
  end loop;

  update public.paiements set statut = 'traite', joueur_id = j.id, traite_le = now(), erreur = null where id = pa.id;
  delete from public.reservations_pseudo r where r.session_id = s and r.pseudo_cle = lower(public.nettoyer_pseudo(p_pseudo));

  insert into public.emails_envois (joueur_id, type, destinataire) values (j.id, 'bienvenue', lower(p_email))
  returning id into eid;

  return query select j.id, s, false, false, eid;
end $$;

-- Nombre d'amis inscrits (et payés) grâce au joueur connecté, toutes sessions confondues
create or replace function public.mes_filleuls()
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::int
  from public.joueurs f
  join public.joueurs p on p.id = f.parrain_id
  where p.user_id = auth.uid() and f.statut_paiement = 'paye'
$$;

-- Droits sur les fonctions
revoke execute on function public.session_inscription()            from public;
revoke execute on function public.pseudo_disponible(text, text)    from public;
revoke execute on function public.reserver_pseudo(smallint, text, text, int) from public, anon, authenticated;
revoke execute on function public.enregistrer_inscription(text, text, text, int, text, boolean, uuid, text, text, text, text, boolean, text, timestamptz, timestamptz, jsonb) from public, anon, authenticated;
revoke execute on function public.mes_filleuls()                   from public, anon;
grant  execute on function public.session_inscription()            to anon, authenticated, service_role;
grant  execute on function public.pseudo_disponible(text, text)    to anon, authenticated, service_role;
grant  execute on function public.reserver_pseudo(smallint, text, text, int) to service_role;
grant  execute on function public.enregistrer_inscription(text, text, text, int, text, boolean, uuid, text, text, text, text, boolean, text, timestamptz, timestamptz, jsonb) to service_role;
grant  execute on function public.mes_filleuls()                   to authenticated;

-- ---------------------------------------------------------------------
-- 7. Bucket privé « packs » (aucune politique : seul le serveur y accède)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('packs', 'packs', false, 52428800, array['application/pdf'])
on conflict (id) do update set public = false;

select 'Migration 002 OK' as resultat,
       (select string_agg(id || ' → ' || coalesce(pack_path, '(aucun)'), ' | ' order by id) from public.sessions) as packs;
