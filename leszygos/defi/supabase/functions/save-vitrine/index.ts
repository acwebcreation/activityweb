// save-vitrine : le joueur connecté enregistre SA vitrine (lien + accroche).
// Toute modification la remet « en attente » de validation à la main.
import { avantPropos, json, lireJson, supabaseServeur, utilisateurConnecte } from '../_shared/http.ts';
import { verifierLienVitrine, verifierAccroche } from '../_shared/validation.ts';

Deno.serve(async (req) => {
  const pre = avantPropos(req); if (pre) return pre;
  const user = await utilisateurConnecte(req);
  if (!user) return json(req, { erreur: 'Ta connexion a expiré. Reconnecte-toi.' }, 401);
  const f = await lireJson(req);
  if (!f) return json(req, { erreur: 'Formulaire illisible.' }, 400);

  const lien = verifierLienVitrine(f.lien);
  if (!lien.ok) return json(req, { erreur: lien.erreur, champ: 'lien' }, 400);
  const acc = verifierAccroche(f.accroche);
  if (!acc.ok) return json(req, { erreur: acc.erreur, champ: 'accroche' }, 400);

  const sb = supabaseServeur();
  // La participation doit appartenir au joueur connecté et être payée
  let q = sb.from('joueurs').select('id').eq('user_id', user.id).eq('statut_paiement', 'paye');
  if (typeof f.joueur_id === 'string') q = q.eq('id', f.joueur_id);
  const { data: j } = await q.order('session_id', { ascending: false }).limit(1);
  if (!j?.length) return json(req, { erreur: 'Aucune inscription payée trouvée pour ce compte.' }, 403);

  const { data, error } = await sb.from('vitrines').upsert({
    joueur_id: j[0].id, lien: lien.url, accroche: acc.texte,
    statut: 'en_attente', motif_refus: null, modere_le: null,
  }, { onConflict: 'joueur_id' }).select('lien, accroche, statut, maj_le').single();
  if (error) {
    console.error('save-vitrine', error.message);
    return json(req, { erreur: 'Enregistrement impossible pour le moment. Réessaie.' }, 500);
  }
  return json(req, { vitrine: data, message: 'Ta vitrine sera vérifiée sous 24 h.' });
});
