#!/usr/bin/env node
/*
  Import des questions du Défi Impossible (relançable, sans doublons).

  Usage :
    node supabase/outils/importer-questions.mjs questions-session-1.json > import-questions.sql
  puis colle le contenu de import-questions.sql dans Supabase > SQL Editor > Run.

  ⚠️ Le fichier JSON contient les bonnes réponses : ne le mets JAMAIS dans le dépôt
  (le site est publié tel quel par GitHub Pages). Il est ignoré par .gitignore.
*/
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const fichier = process.argv[2];
if (!fichier) { console.error('Usage : node importer-questions.mjs questions-session-N.json > import.sql'); process.exit(1); }

let questions;
try { questions = JSON.parse(readFileSync(fichier, 'utf8')); }
catch (e) { console.error(`Lecture impossible de ${fichier} : ${e.message}`); process.exit(1); }
if (!Array.isArray(questions) || !questions.length) { console.error('Le fichier doit contenir une liste de questions.'); process.exit(1); }

// Vérifications rapides avant d'envoyer (la base revérifie tout)
const erreurs = [];
const vues = new Set();
for (const q of questions) {
  const id = `session ${q.session}, niveau ${q.niveau}, ordre ${q.ordre}`;
  if (vues.has(id)) erreurs.push(`${id} : en double`);
  vues.add(id);
  if (!(q.niveau >= 1 && q.niveau <= 10) || !(q.ordre >= 1 && q.ordre <= 3)) erreurs.push(`${id} : niveau ou ordre invalide`);
  if (!Array.isArray(q.choix) || q.choix.length !== 4) erreurs.push(`${id} : il faut 4 choix`);
  if (!(Number.isInteger(q.bonne_reponse) && q.bonne_reponse >= 0 && q.bonne_reponse <= 3)) erreurs.push(`${id} : bonne_reponse doit valoir 0 à 3`);
  if (!(q.temps_secondes >= 5 && q.temps_secondes <= 55)) erreurs.push(`${id} : temps_secondes entre 5 et 55`);
  if ((q.a_memoriser == null) !== (q.memo_secondes == null)) erreurs.push(`${id} : a_memoriser et memo_secondes vont ensemble`);
}
if (erreurs.length) { console.error('Fichier refusé :\n- ' + erreurs.join('\n- ')); process.exit(1); }

// Le JSON est passé entre « dollar quotes » avec une étiquette aléatoire (aucun échappement à faire)
const tag = '$q' + randomBytes(6).toString('hex') + '$';
const corps = JSON.stringify(questions);
if (corps.includes(tag)) { console.error('Relance le script (collision improbable).'); process.exit(1); }
process.stdout.write(`-- Import de ${questions.length} questions. Relançable sans doublons.\n`);
process.stdout.write(`select * from public.importer_questions(${tag}${corps}${tag}::jsonb);\n`);
console.error(`OK : ${questions.length} questions prêtes à importer.`);
