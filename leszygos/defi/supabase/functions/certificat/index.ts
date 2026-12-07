// certificat : lien de téléchargement (1 h) du certificat du joueur connecté.
//   { session_id? }  → { url, session_id } ou 404 si le certificat n'est pas (encore) prêt
import { avantPropos, json, lireJson, supabaseServeur, utilisateurConnecte } from '../_shared/http.ts';
import { lienCertificat } from '../_shared/envois.ts';

Deno.serve(async (req) => {
  const pre = avantPropos(req); if (pre) return pre;
  const user = await utilisateurConnecte(req);
  if (!user) return json(req, { erreur: 'Connecte-toi pour télécharger ton certificat.' }, 401);
  const f = (await lireJson(req)) ?? {};
  if (f.session_id != null && !Number.isSafeInteger(f.session_id)) return json(req, { erreur: 'Requête invalide.' }, 400);
  const sb = supabaseServeur();
  const { data: joueurs } = await sb.from('joueurs').select('id').eq('user_id', user.id);
  const ids = (joueurs ?? []).map(j => j.id);
  if (!ids.length) return json(req, { erreur: 'Aucune inscription trouvée.' }, 404);
  let q = sb.from('resultats_joueurs').select('session_id, certificat_path').in('joueur_id', ids).not('certificat_path', 'is', null)
    .order('session_id', { ascending: false }).limit(1);
  if (f.session_id != null) q = q.eq('session_id', f.session_id as number);
  const { data } = await q;
  const r = data?.[0];
  if (!r) return json(req, { erreur: 'Ton certificat n\'est pas encore prêt. Il arrive juste après la fin de la session.' }, 404);
  const url = await lienCertificat(r.certificat_path, 3600);
  if (!url) return json(req, { erreur: 'Certificat momentanément indisponible. Réessaie dans un instant.' }, 503);
  return json(req, { url, session_id: r.session_id });
});
