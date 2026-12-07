// partie-question : renvoie la question en cours, sans la bonne réponse (choix mélangés, ids stables,
// texte à mémoriser, échéance calculée par le serveur).
//   { joueur_id?, montrer?: boolean }  montrer = false → état seul (le chrono ne démarre pas)
import { avantPropos } from '../_shared/http.ts';
import { traiter } from '../_shared/partie.ts';

Deno.serve(async (req) => avantPropos(req) ?? traiter(req, f => [f.montrer === false ? 'etat' : 'question']));
