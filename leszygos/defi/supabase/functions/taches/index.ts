// taches : appelée toutes les 15 minutes par pg_cron (en-tête x-taches-cle, clé gardée en base).
//   1. clôture des sessions terminées (résultats figés, palmarès)
//   2. certificats PDF des joueurs ayant joué (bucket privé « certificats »)
//   3. e-mails programmés, une seule fois chacun : C'est parti, relance, résultats (par lots)
//   4. nouvel essai des e-mails programmés en erreur (3 tentatives au plus)
// Ne renvoie jamais de données personnelles : seulement un bilan chiffré.
import { supabaseServeur } from '../_shared/http.ts';
import { genererCertificat } from '../_shared/certificat.ts';
import { envoyerProgramme, TypeProgramme } from '../_shared/envois.ts';

const BUDGET_MS = 110_000;          // on s'arrête avant la limite de durée des Edge Functions
const LOT_EMAILS = 60;              // e-mails max par passage (Brevo gratuit : 300 par jour)
const LOT_CERTIFICATS = 40;

const reponse = (corps: unknown, statut = 200) =>
  new Response(JSON.stringify(corps), { status: statut, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

function dateFr(d: Date) {
  return new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Brussels', day: 'numeric', month: 'long', year: 'numeric' }).format(d);
}
function slug(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'joueur';
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return reponse({ erreur: 'Méthode non autorisée' }, 405);
  const t0 = Date.now();
  const sb = supabaseServeur();
  const cle = req.headers.get('x-taches-cle') ?? '';
  const { data: conf } = await sb.from('taches_config').select('cle').eq('id', 1).single();
  if (!conf || cle.length < 32 || cle !== conf.cle) return reponse({ erreur: 'Non autorisé' }, 401);

  const bilan: Record<string, unknown> = { clotures: [], certificats: 0, certificats_erreurs: 0, emails: {}, erreurs: 0 };
  const temps = () => Date.now() - t0 < BUDGET_MS;

  // 1. Clôture des sessions terminées depuis plus de 30 minutes
  const { data: aCloturer } = await sb.rpc('taches_sessions_a_cloturer');
  for (const id of (aCloturer ?? []) as number[]) {
    const r = await sb.rpc('cloturer_session', { p_session: id });
    if (r.error) { console.error('cloture', id, r.error.message); bilan.erreurs = (bilan.erreurs as number) + 1; }
    else (bilan.clotures as unknown[]).push(r.data);
  }

  // 2. Certificats
  const { data: aFaire } = await sb.from('resultats_joueurs')
    .select('session_id, joueur_id, pseudo, niveau, badge, rang, classes, pays:pays_code (nom), session:session_id (nom, fin, cloturee_le)')
    .is('certificat_path', null).lt('certificat_tentatives', 3).limit(LOT_CERTIFICATS);
  // deno-lint-ignore no-explicit-any
  for (const r of (aFaire ?? []) as any[]) {
    if (!temps()) break;
    if (!r.session?.cloturee_le) continue;
    const chemin = `session-${r.session_id}/${slug(r.pseudo)}-${String(r.joueur_id).slice(0, 8)}.pdf`;
    try {
      const pdf = await genererCertificat({
        pseudo: r.pseudo, niveau: r.niveau, badge: r.badge, rang: r.rang, classes: r.classes,
        paysNom: r.pays?.nom ?? '', sessionNom: r.session.nom, dateTexte: dateFr(new Date(r.session.fin)),
      });
      const up = await sb.storage.from('certificats').upload(chemin, pdf, { contentType: 'application/pdf', upsert: true });
      if (up.error) throw up.error;
      await sb.from('resultats_joueurs').update({ certificat_path: chemin, certificat_le: new Date().toISOString(), certificat_erreur: null })
        .eq('session_id', r.session_id).eq('joueur_id', r.joueur_id);
      bilan.certificats = (bilan.certificats as number) + 1;
    } catch (e) {
      console.error('certificat', r.joueur_id, (e as Error).message);
      bilan.certificats_erreurs = (bilan.certificats_erreurs as number) + 1;
      const { data: x } = await sb.from('resultats_joueurs').select('certificat_tentatives').eq('session_id', r.session_id).eq('joueur_id', r.joueur_id).single();
      await sb.from('resultats_joueurs').update({ certificat_tentatives: ((x?.certificat_tentatives as number) ?? 0) + 1,
        certificat_erreur: String((e as Error).message).slice(0, 300) }).eq('session_id', r.session_id).eq('joueur_id', r.joueur_id);
    }
  }

  // 3. E-mails programmés (une seule fois chacun, grâce à l'index unique emails_une_fois)
  let restants = LOT_EMAILS, quota = false;
  const emails = bilan.emails as Record<string, number>;
  for (const type of ['resultats', 'cest_parti', 'relance'] as TypeProgramme[]) {
    if (restants <= 0 || quota || !temps()) break;
    const { data: cand, error } = await sb.rpc('taches_candidats', { p_type: type, p_limite: restants });
    if (error) { console.error('candidats', type, error.message); continue; }
    for (const c of (cand ?? []) as { joueur_id: string }[]) {
      if (!temps()) break;
      const res = await envoyerProgramme(type, c.joueur_id);
      if (res.deja) continue;
      restants--;
      if (res.ok) emails[type] = (emails[type] ?? 0) + 1;
      else { bilan.erreurs = (bilan.erreurs as number) + 1; if (res.quota) { quota = true; break; } }
    }
  }

  // 4. Nouvel essai des e-mails programmés en erreur (au plus 3 tentatives, 30 min d'écart)
  if (!quota && restants > 0 && temps()) {
    const { data: echecs } = await sb.from('emails_envois').select('id, joueur_id, type')
      .in('type', ['cest_parti', 'relance', 'resultats']).eq('statut', 'erreur').is('reinitialise_le', null)
      .lt('tentatives', 3).lt('maj_le', new Date(Date.now() - 30 * 60_000).toISOString()).limit(restants);
    for (const e of (echecs ?? []) as { id: number; joueur_id: string; type: TypeProgramme }[]) {
      if (!temps()) break;
      const res = await envoyerProgramme(e.type, e.joueur_id, e.id);
      if (res.ok) emails['renvoi_' + e.type] = (emails['renvoi_' + e.type] ?? 0) + 1;
      else if (res.quota) { quota = true; break; }
    }
  }

  bilan.quota_atteint = quota;
  bilan.duree_ms = Date.now() - t0;
  await sb.from('taches_config').update({ derniere_execution: new Date().toISOString(), dernier_bilan: bilan }).eq('id', 1);
  console.log(JSON.stringify({ evt: 'taches', ...bilan }));
  return reponse(bilan);
});
