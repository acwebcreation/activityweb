-- =====================================================================
-- Le Défi Impossible des Zygos — migration 003 : le jeu
--   • 3 questions par niveau (30 questions), temps propre à chaque question,
--     questions de mémoire (texte à mémoriser pendant N secondes)
--   • bonne réponse + explication rangées UNIQUEMENT dans questions_solutions
--   • import des questions : public.importer_questions(jsonb), relançable
--   • moteur de partie : public.partie_action(...), appelé par l'Edge Function
--     « partie » (clé service). La bonne réponse ne quitte jamais la base.
-- Relançable sans casse.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. QUESTIONS : 3 par niveau, temps propre, mémoire, thème
-- ---------------------------------------------------------------------
alter table public.questions drop constraint if exists questions_ordre_check;
alter table public.questions add constraint questions_ordre_check check (ordre between 1 and 3);

alter table public.questions add column if not exists theme          text;
alter table public.questions add column if not exists temps_secondes smallint not null default 20;
alter table public.questions add column if not exists a_memoriser    text;
alter table public.questions add column if not exists memo_secondes  smallint;

alter table public.questions drop constraint if exists questions_temps_check;
alter table public.questions add constraint questions_temps_check check (temps_secondes between 5 and 55);
alter table public.questions drop constraint if exists questions_memo_check;
alter table public.questions add constraint questions_memo_check check (
  (a_memoriser is null and memo_secondes is null)
  or (a_memoriser is not null and memo_secondes between 1 and 30));

alter table public.questions_solutions add column if not exists explication text;

-- Toujours aucune lecture publique (RLS active, aucune politique, aucun grant)
revoke all on public.questions, public.questions_solutions from anon, authenticated;

-- Une réponse dure au plus 55 s (45 s + marge), on garde la contrainte d'origine (≤ 60 s)

-- ---------------------------------------------------------------------
-- 2. PARTIES : état du moteur
--   question_courante_id + question_envoyee_le null  → question prête, pas encore montrée
--   question_envoyee_le = moment où le chrono DÉMARRE (après la mémorisation)
-- ---------------------------------------------------------------------
alter table public.parties add column if not exists bonnes_reponses smallint not null default 0;
alter table public.parties add column if not exists questions_passees smallint not null default 0;

-- ---------------------------------------------------------------------
-- 3. IMPORT DES QUESTIONS (relançable, sans doublons)
--   select public.importer_questions('[ {...}, ... ]'::jsonb);
--   Si des parties existent déjà pour la session, on refuse toute
--   modification (sinon les réponses déjà données n'auraient plus de sens).
-- ---------------------------------------------------------------------
create or replace function public.importer_questions(p_questions jsonb)
returns table (session_id smallint, nb_questions int, ajoutees int, modifiees int, inchangees int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  q jsonb; v_session smallint; v_id bigint; v_choix jsonb; v_bonne int;
  v_memo text; v_memo_s smallint; v_temps smallint; v_niveau smallint; v_ordre smallint;
  v_avant text; v_apres text; r record;
begin
  if jsonb_typeof(p_questions) <> 'array' or jsonb_array_length(p_questions) = 0 then
    raise exception 'Le fichier doit contenir une liste de questions';
  end if;

  create temp table if not exists _import_bilan (session_id smallint, etat text) on commit drop;
  truncate _import_bilan;

  for q in select * from jsonb_array_elements(p_questions) loop
    v_session := (q->>'session')::smallint;
    v_niveau  := (q->>'niveau')::smallint;
    v_ordre   := (q->>'ordre')::smallint;
    v_temps   := coalesce((q->>'temps_secondes')::smallint, 20);
    v_choix   := q->'choix';
    v_bonne   := (q->>'bonne_reponse')::int;
    v_memo    := nullif(btrim(q->>'a_memoriser'), '');
    v_memo_s  := (q->>'memo_secondes')::smallint;

    if not exists (select 1 from sessions s where s.id = v_session) then
      raise exception 'Session % inconnue (question niveau % ordre %)', v_session, v_niveau, v_ordre;
    end if;
    if v_niveau is null or v_niveau not between 1 and 10 or v_ordre is null or v_ordre not between 1 and 3 then
      raise exception 'Niveau/ordre invalide : niveau %, ordre %', v_niveau, v_ordre;
    end if;
    if coalesce(btrim(q->>'enonce'), '') = '' then
      raise exception 'Énoncé vide (niveau %, ordre %)', v_niveau, v_ordre;
    end if;
    if jsonb_typeof(v_choix) <> 'array' or jsonb_array_length(v_choix) <> 4
       or exists (select 1 from jsonb_array_elements(v_choix) c where jsonb_typeof(c) <> 'string' or btrim(c #>> '{}') = '')
       or (select count(distinct c #>> '{}') from jsonb_array_elements(v_choix) c) <> 4 then
      raise exception 'Il faut 4 choix différents et non vides (niveau %, ordre %)', v_niveau, v_ordre;
    end if;
    if v_bonne is null or v_bonne not between 0 and 3 then
      raise exception 'bonne_reponse doit valoir 0, 1, 2 ou 3 (niveau %, ordre %)', v_niveau, v_ordre;
    end if;
    if (v_memo is null) <> (v_memo_s is null) then
      raise exception 'a_memoriser et memo_secondes vont ensemble (niveau %, ordre %)', v_niveau, v_ordre;
    end if;

    select x.id, concat_ws('|', x.theme, x.temps_secondes, x.a_memoriser, x.memo_secondes, x.enonce, x.choix::text, s.bonne_reponse)
      into v_id, v_avant
      from questions x left join questions_solutions s on s.question_id = x.id
     where x.session_id = v_session and x.niveau = v_niveau and x.ordre = v_ordre;
    v_apres := concat_ws('|', q->>'theme', v_temps, v_memo, v_memo_s, q->>'enonce', v_choix::text, v_bonne);

    if v_id is not null and v_avant = v_apres then
      -- seule l'explication peut changer sans risque
      update questions_solutions set explication = q->>'explication' where question_id = v_id;
      insert into _import_bilan values (v_session, 'inchangee');
      continue;
    end if;

    if exists (select 1 from parties p where p.session_id = v_session) then
      raise exception 'Des parties ont déjà commencé pour la session % : modification de la question niveau % ordre % refusée', v_session, v_niveau, v_ordre;
    end if;

    insert into questions (session_id, niveau, ordre, theme, temps_secondes, enonce, choix, a_memoriser, memo_secondes)
    values (v_session, v_niveau, v_ordre, q->>'theme', v_temps, q->>'enonce', v_choix, v_memo, v_memo_s)
    on conflict (session_id, niveau, ordre) do update set
      theme = excluded.theme, temps_secondes = excluded.temps_secondes, enonce = excluded.enonce,
      choix = excluded.choix, a_memoriser = excluded.a_memoriser, memo_secondes = excluded.memo_secondes
    returning id into v_id;

    insert into questions_solutions (question_id, bonne_reponse, explication)
    values (v_id, v_bonne, q->>'explication')
    on conflict (question_id) do update set bonne_reponse = excluded.bonne_reponse, explication = excluded.explication;

    insert into _import_bilan values (v_session, case when v_avant is null then 'ajoutee' else 'modifiee' end);
  end loop;

  -- Contrôle : chaque session importée doit avoir exactement 3 questions sur chacun des 10 niveaux
  for r in select distinct b.session_id from _import_bilan b loop
    if (select count(*) from questions x where x.session_id = r.session_id) <> 30
       or exists (select 1 from generate_series(1, 10) n
                  where (select count(*) from questions x where x.session_id = r.session_id and x.niveau = n) <> 3) then
      raise exception 'La session % doit avoir exactement 3 questions par niveau (30 au total) : rien n''a été importé', r.session_id;
    end if;
  end loop;

  return query
    select b.session_id,
           (select count(*)::int from questions x where x.session_id = b.session_id),
           count(*) filter (where b.etat = 'ajoutee')::int,
           count(*) filter (where b.etat = 'modifiee')::int,
           count(*) filter (where b.etat = 'inchangee')::int
      from _import_bilan b group by b.session_id order by 1;
end $$;

revoke all on function public.importer_questions(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. MOTEUR DE PARTIE
--   p_action : 'etat' | 'commencer' | 'question' | 'repondre'
--   Règles : 10 niveaux × 3 questions, 3 vies pour toute la partie,
--   une seule tentative. Mauvaise réponse ou temps écoulé = -1 vie.
--   Un niveau est atteint quand ses 3 questions sont passées avec au
--   moins une vie restante. La bonne réponse n'est JAMAIS renvoyée.
-- ---------------------------------------------------------------------
create or replace function public.partie_marge() returns interval
language sql immutable as $$ select interval '3 seconds' $$;  -- latence réseau tolérée

-- Payload d'une partie (sans aucune solution)
create or replace function public.partie_json(p_partie uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  pa parties; q questions; v_ecoule numeric; v_memo_restant int; o jsonb; v_total int;
begin
  select * into pa from parties where id = p_partie;
  select count(*) into v_total from questions where session_id = pa.session_id;
  o := jsonb_build_object(
    'partie_id', pa.id, 'vies', pa.vies_restantes, 'niveau_atteint', pa.niveau_atteint,
    'bonnes_reponses', pa.bonnes_reponses, 'questions_passees', pa.questions_passees,
    'total_questions', v_total, 'temps_total_ms', pa.temps_total_ms);

  if pa.fin_le is not null then
    return o || jsonb_build_object('statut', 'terminee', 'fin_le', pa.fin_le);
  end if;

  select * into q from questions where id = pa.question_courante_id;
  o := o || jsonb_build_object('statut', 'en_cours', 'question', jsonb_build_object(
    'id', q.id, 'niveau', q.niveau, 'ordre', q.ordre, 'numero', (q.niveau - 1) * 3 + q.ordre,
    'theme', q.theme, 'temps_secondes', q.temps_secondes, 'memoire', q.a_memoriser is not null));

  if pa.question_envoyee_le is null then
    return o || jsonb_build_object('phase', 'prete');
  end if;

  v_ecoule := extract(epoch from (now() - pa.question_envoyee_le)) * 1000;
  if v_ecoule < -800 then
    -- Mémorisation en cours : ni l'énoncé ni les choix ne sont envoyés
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

-- Enregistre la réponse à la question courante (p_choix = index d'origine, null = temps écoulé)
-- puis passe à la suite. Renvoie le verdict (sans la bonne réponse).
create or replace function public.partie_enregistrer(p_partie uuid, p_choix smallint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  pa parties; q questions; v_bonne smallint; v_correct boolean; v_ms int; v_suivante bigint;
  v_niveau_passe boolean := false; v_fini boolean := false;
begin
  select * into pa from parties where id = p_partie for update;
  select * into q from questions where id = pa.question_courante_id;
  select bonne_reponse into v_bonne from questions_solutions where question_id = q.id;

  v_correct := p_choix is not null and p_choix = v_bonne;
  v_ms := case when p_choix is null then q.temps_secondes * 1000
               else least(q.temps_secondes * 1000,
                          greatest(0, (extract(epoch from (now() - pa.question_envoyee_le)) * 1000)::int)) end;

  insert into parties_reponses (partie_id, question_id, choix_donne, temps_ms, correct)
  values (pa.id, q.id, p_choix, v_ms, v_correct);

  pa.vies_restantes    := pa.vies_restantes - case when v_correct then 0 else 1 end;
  pa.bonnes_reponses   := pa.bonnes_reponses + case when v_correct then 1 else 0 end;
  pa.questions_passees := pa.questions_passees + 1;
  pa.temps_total_ms    := pa.temps_total_ms + v_ms;

  -- Niveau atteint : dernière question du niveau passée, encore en vie
  if pa.vies_restantes > 0 and q.ordre = (select max(ordre) from questions where session_id = q.session_id and niveau = q.niveau) then
    pa.niveau_atteint := q.niveau;
    v_niveau_passe := true;
  end if;

  select id into v_suivante from questions
   where session_id = q.session_id and (niveau, ordre) > (q.niveau, q.ordre)
   order by niveau, ordre limit 1;

  v_fini := pa.vies_restantes = 0 or v_suivante is null;

  update parties set
    vies_restantes = pa.vies_restantes, bonnes_reponses = pa.bonnes_reponses,
    questions_passees = pa.questions_passees, temps_total_ms = pa.temps_total_ms,
    niveau_atteint = pa.niveau_atteint,
    question_courante_id = case when v_fini then null else v_suivante end,
    question_envoyee_le = null, ordre_choix = null,
    fin_le = case when v_fini then now() end
  where id = pa.id;

  return jsonb_build_object('question_id', q.id, 'correct', v_correct, 'temps_ecoule', p_choix is null,
    'vie_perdue', not v_correct, 'niveau_passe', v_niveau_passe, 'niveau', q.niveau, 'fini', v_fini);
end $$;

create or replace function public.partie_action(p_joueur uuid, p_action text, p_question bigint default null, p_choix text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  j joueurs; s sessions; pa parties; q questions; v_premiere bigint; v_nb int; v_verdict jsonb;
  v_index smallint; v_rep parties_reponses; v_ordre jsonb;
begin
  if p_action not in ('etat', 'commencer', 'question', 'repondre') then
    return jsonb_build_object('erreur', 'action_inconnue');
  end if;
  select * into j from joueurs where id = p_joueur and statut_paiement = 'paye' and offre = 'defi';
  if not found then return jsonb_build_object('erreur', 'joueur_inconnu'); end if;
  select * into s from sessions where id = j.session_id;

  select * into pa from parties where joueur_id = j.id and session_id = j.session_id for update;

  -- Pas encore de partie
  if not found then
    if now() < s.debut then
      return jsonb_build_object('statut', 'pas_encore', 'debut', s.debut, 'fin', s.fin);
    elsif now() > s.fin then
      return jsonb_build_object('statut', 'session_terminee', 'debut', s.debut, 'fin', s.fin);
    elsif p_action <> 'commencer' then
      return jsonb_build_object('statut', 'pas_commencee', 'debut', s.debut, 'fin', s.fin);
    end if;
    select count(*) into v_nb from questions where session_id = s.id;
    select id into v_premiere from questions where session_id = s.id order by niveau, ordre limit 1;
    if v_nb < 30 or v_premiere is null then
      return jsonb_build_object('erreur', 'questions_absentes');
    end if;
    insert into parties (joueur_id, session_id, question_courante_id)
    values (j.id, s.id, v_premiere)
    on conflict (joueur_id, session_id) do nothing;
    select * into pa from parties where joueur_id = j.id and session_id = j.session_id for update;
  end if;

  if pa.fin_le is null then
    -- Question montrée et chrono dépassé (onglet fermé, réseau coupé…) : temps écoulé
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
    -- Session terminée depuis plus de 30 min : la partie s'arrête là
    if pa.fin_le is null and now() > s.fin + interval '30 minutes' then
      update parties set fin_le = now(), question_courante_id = null, question_envoyee_le = null, ordre_choix = null
       where id = pa.id;
      select * into pa from parties where id = pa.id;
    end if;
  end if;

  if p_action = 'question' and pa.fin_le is null and pa.question_envoyee_le is null then
    select * into q from questions where id = pa.question_courante_id;
    -- Choix mélangés pour ce joueur ; chaque choix reçoit un identifiant aléatoire
    select jsonb_agg(jsonb_build_object('id', substr(md5(gen_random_uuid()::text), 1, 10), 'i', i - 1) order by random())
      into v_ordre from generate_series(1, jsonb_array_length(q.choix)) i;
    update parties set ordre_choix = v_ordre,
      question_envoyee_le = now() + make_interval(secs => coalesce(q.memo_secondes, 0))
     where id = pa.id;
    return partie_json(pa.id);
  end if;

  if p_action = 'repondre' then
    -- Réponse déjà enregistrée (requête renvoyée après une coupure) : même verdict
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
    v_verdict := partie_enregistrer(pa.id, v_index);   -- v_index null = temps écoulé
    return jsonb_build_object('verdict', v_verdict) || partie_json(pa.id);
  end if;

  return partie_json(pa.id);
end $$;

revoke all on function public.partie_json(uuid), public.partie_enregistrer(uuid, smallint),
  public.partie_action(uuid, text, bigint, text) from public, anon, authenticated;
grant execute on function public.partie_action(uuid, text, bigint, text) to service_role;
grant execute on function public.importer_questions(jsonb) to service_role;
