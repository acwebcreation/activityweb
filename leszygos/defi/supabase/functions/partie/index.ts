// partie : moteur du jeu pour le joueur connecté.
//   { action: 'etat' | 'commencer' | 'question' | 'repondre', joueur_id?, question_id?, choix_id? }
// Toute la logique (chrono, vies, niveaux, correction) est dans la fonction SQL
// public.partie_action : la bonne réponse ne quitte jamais la base de données.
import { avantPropos, json, lireJson, supabaseServeur, utilisateurConnecte } from '../_shared/http.ts';

const ACTIONS = new Set(['etat', 'commencer', 'question', 'repondre']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHOIX_RE = /^[0-9a-f]{10}$/;

const MESSAGES: Record<string, [string, number]> = {
  joueur_inconnu: ['Aucune inscription payée trouvée pour ce compte.', 404],
  questions_absentes: ['Les questions de ta session ne sont pas encore prêtes. Réessaie dans un moment.', 503],
  action_inconnue: ['Action inconnue.', 400],
};

Deno.serve(async (req) => {
  const pre = avantPropos(req); if (pre) return pre;
  const user = await utilisateurConnecte(req);
  if (!user) return json(req, { erreur: 'Connecte-toi pour jouer.' }, 401);

  const f = await lireJson(req);
  if (!f || typeof f.action !== 'string' || !ACTIONS.has(f.action)) return json(req, { erreur: 'Requête invalide.' }, 400);
  if (f.joueur_id != null && (typeof f.joueur_id !== 'string' || !UUID_RE.test(f.joueur_id))) return json(req, { erreur: 'Requête invalide.' }, 400);

  let questionId: number | null = null, choixId: string | null = null;
  if (f.action === 'repondre') {
    if (!Number.isSafeInteger(f.question_id) || (f.question_id as number) <= 0) return json(req, { erreur: 'Requête invalide.' }, 400);
    if (f.choix_id != null && (typeof f.choix_id !== 'string' || !CHOIX_RE.test(f.choix_id))) return json(req, { erreur: 'Requête invalide.' }, 400);
    questionId = f.question_id as number;
    choixId = (f.choix_id as string | null) ?? null; // null = temps écoulé
  }

  const sb = supabaseServeur();
  // Inscription du joueur : celle demandée, sinon la session en cours ou la prochaine
  const { data: lignes, error } = await sb.from('joueurs')
    .select('id, session:session_id (debut, fin)')
    .eq('user_id', user.id).eq('statut_paiement', 'paye').eq('offre', 'defi');
  if (error) return json(req, { erreur: 'Service momentanément indisponible.' }, 502);
  // deno-lint-ignore no-explicit-any
  const inscriptions = (lignes ?? []) as any[];
  let joueur = f.joueur_id ? inscriptions.find(l => l.id === f.joueur_id) : null;
  if (!joueur) {
    const now = Date.now();
    joueur = inscriptions
      .filter(l => new Date(l.session.fin).getTime() > now)
      .sort((a, b) => new Date(a.session.debut).getTime() - new Date(b.session.debut).getTime())[0]
      ?? inscriptions.sort((a, b) => new Date(b.session.debut).getTime() - new Date(a.session.debut).getTime())[0];
  }
  if (!joueur) return json(req, { erreur: MESSAGES.joueur_inconnu[0] }, 404);

  const { data, error: e2 } = await sb.rpc('partie_action', {
    p_joueur: joueur.id, p_action: f.action, p_question: questionId, p_choix: choixId,
  });
  if (e2 || !data) {
    console.error('partie_action', e2);
    return json(req, { erreur: 'Service momentanément indisponible. Ta partie est sauvegardée : recharge la page.' }, 502);
  }
  const m = MESSAGES[data.erreur as string];
  if (m) return json(req, { erreur: m[0] }, m[1]);
  return json(req, { ...data, joueur_id: joueur.id, serveur_le: new Date().toISOString() });
});
