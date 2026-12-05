// get-pack : joueur connecté → nouveau lien signé (1 h) vers le Pack Fêtes de sa session.
import { avantPropos, json, lireJson, supabaseServeur, utilisateurConnecte } from '../_shared/http.ts';
import { lienPack } from '../_shared/envois.ts';

Deno.serve(async (req) => {
  const pre = avantPropos(req); if (pre) return pre;
  const user = await utilisateurConnecte(req);
  if (!user) return json(req, { erreur: 'Connecte-toi pour télécharger ton pack.' }, 401);
  const f = (await lireJson(req)) ?? {};

  const sb = supabaseServeur();
  let q = sb.from('joueurs').select('id, session:session_id (pack_path, pack_annonce, debut)').eq('user_id', user.id).eq('statut_paiement', 'paye');
  if (typeof f.joueur_id === 'string') q = q.eq('id', f.joueur_id);
  const { data, error } = await q.order('session_id', { ascending: false }).limit(1);
  if (error || !data?.length) return json(req, { erreur: 'Aucune inscription payée trouvée pour ce compte.' }, 404);
  // deno-lint-ignore no-explicit-any
  const chemin = (data[0] as any).session?.pack_path;
  if (!chemin) return json(req, { erreur: 'Le pack de ta session n\'est pas encore disponible.' }, 404);

  const url = await lienPack(chemin, 60 * 60);
  // deno-lint-ignore no-explicit-any
  if (!url) return json(req, { erreur: (data[0] as any).session?.pack_annonce || 'Téléchargement momentanément indisponible.' }, 404);
  return json(req, { url });
});
