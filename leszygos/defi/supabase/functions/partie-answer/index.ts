// partie-answer : reçoit l'id du choix, vérifie l'échéance, corrige côté serveur et renvoie seulement
// « correct / incorrect », les vies restantes et si la partie continue. Un deuxième envoi est ignoré.
//   { joueur_id?, question_id, choix_id | null }
import { avantPropos } from '../_shared/http.ts';
import { traiter } from '../_shared/partie.ts';

Deno.serve(async (req) => avantPropos(req) ?? traiter(req, () => ['repondre']));
