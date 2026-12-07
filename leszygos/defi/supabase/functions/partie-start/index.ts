// partie-start : vérifie l'inscription payée et la session ouverte, crée LA partie (jamais une deuxième)
// et renvoie la première question. Si une partie existe déjà, renvoie simplement son état (reprise).
//   { joueur_id? }
import { avantPropos } from '../_shared/http.ts';
import { traiter } from '../_shared/partie.ts';

Deno.serve(async (req) => avantPropos(req) ?? traiter(req, () => ['commencer', 'question']));
