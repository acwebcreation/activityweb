// partie (historique, gardée pour les anciens liens) : { action: 'etat' | 'commencer' | 'question' | 'repondre', ... }
// Les pages utilisent désormais partie-start, partie-question et partie-answer (même moteur).
import { avantPropos, json } from '../_shared/http.ts';
import { Action, traiter } from '../_shared/partie.ts';

const ACTIONS = new Set(['etat', 'commencer', 'question', 'repondre']);
Deno.serve(async (req) => avantPropos(req) ?? traiter(req, f =>
  typeof f.action === 'string' && ACTIONS.has(f.action) ? [f.action as Action] : json(req, { erreur: 'Requête invalide.' }, 400)));
