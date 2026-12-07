// Moteur de partie commun aux Edge Functions partie-start, partie-question, partie-answer (et « partie », historique).
// Toute la logique (chrono, échéance, vies, niveaux, correction) est dans la fonction SQL public.partie_action :
// la bonne réponse ne quitte jamais la base de données.
import { json, lireJson, supabaseServeur, utilisateurConnecte } from './http.ts';

export type Action = 'etat' | 'commencer' | 'question' | 'repondre';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHOIX_RE = /^[0-9a-f]{10}$/;

const MESSAGES: Record<string, [string, number]> = {
  joueur_inconnu: ['Aucune inscription payée trouvée pour ce compte.', 404],
  questions_absentes: ['Les questions de ta session ne sont pas encore prêtes. Réessaie dans un moment.', 503],
  action_inconnue: ['Action inconnue.', 400],
};

// deno-lint-ignore no-explicit-any
type Corps = Record<string, any>;

/** Lit la requête, retrouve l'inscription du joueur connecté et exécute les actions demandées dans l'ordre. */
export async function traiter(req: Request, choisir: (f: Corps) => Action[] | Response): Promise<Response> {
  const user = await utilisateurConnecte(req);
  if (!user) return json(req, { erreur: 'Connecte-toi pour jouer.' }, 401);
  const f = await lireJson(req);
  if (!f) return json(req, { erreur: 'Requête invalide.' }, 400);
  if (f.joueur_id != null && (typeof f.joueur_id !== 'string' || !UUID_RE.test(f.joueur_id))) return json(req, { erreur: 'Requête invalide.' }, 400);
  const actions = choisir(f);
  if (actions instanceof Response) return actions;

  let questionId: number | null = null, choixId: string | null = null;
  if (actions.includes('repondre')) {
    if (!Number.isSafeInteger(f.question_id) || (f.question_id as number) <= 0) return json(req, { erreur: 'Requête invalide.' }, 400);
    if (f.choix_id != null && (typeof f.choix_id !== 'string' || !CHOIX_RE.test(f.choix_id))) return json(req, { erreur: 'Requête invalide.' }, 400);
    questionId = f.question_id as number;
    choixId = (f.choix_id as string | null) ?? null; // null = temps écoulé côté navigateur
  }

  const sb = supabaseServeur();
  // Inscription : celle demandée (si elle appartient bien au joueur connecté), sinon la session en cours ou la prochaine
  const { data: lignes, error } = await sb.from('joueurs')
    .select('id, session:session_id (debut, fin, est_test)')
    .eq('user_id', user.id).eq('statut_paiement', 'paye').eq('offre', 'defi');
  if (error) return json(req, { erreur: 'Service momentanément indisponible.' }, 502);
  // deno-lint-ignore no-explicit-any
  const inscriptions = (lignes ?? []) as any[];
  let joueur = f.joueur_id ? inscriptions.find(l => l.id === f.joueur_id) : null;
  if (f.joueur_id && !joueur) return json(req, { erreur: MESSAGES.joueur_inconnu[0] }, 404);
  if (!joueur) {
    const now = Date.now();
    const reelles = inscriptions.filter(l => !l.session.est_test);
    joueur = reelles
      .filter(l => new Date(l.session.fin).getTime() > now)
      .sort((a, b) => new Date(a.session.debut).getTime() - new Date(b.session.debut).getTime())[0]
      ?? reelles.sort((a, b) => new Date(b.session.debut).getTime() - new Date(a.session.debut).getTime())[0];
  }
  if (!joueur) return json(req, { erreur: MESSAGES.joueur_inconnu[0] }, 404);

  // deno-lint-ignore no-explicit-any
  let data: any = null;
  for (const action of actions) {
    const r = await sb.rpc('partie_action', {
      p_joueur: joueur.id, p_action: action,
      p_question: action === 'repondre' ? questionId : null, p_choix: action === 'repondre' ? choixId : null,
    });
    if (r.error || !r.data) {
      console.error('partie_action', action, r.error);
      return json(req, { erreur: 'Service momentanément indisponible. Ta partie est sauvegardée : recharge la page.' }, 502);
    }
    data = r.data;
    const m = MESSAGES[data.erreur as string];
    if (m) return json(req, { erreur: m[0] }, m[1]);
    // partie-start : une partie toute neuve affiche directement sa première question
    if (action === 'commencer' && !(data.statut === 'en_cours' && data.phase === 'prete' && data.questions_passees === 0)) break;
  }
  return json(req, { ...data, joueur_id: joueur.id, serveur_le: new Date().toISOString() });
}
