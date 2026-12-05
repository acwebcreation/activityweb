// get-order : pour merci.html. Renvoie, SEULEMENT si le paiement est confirmé,
// le pseudo, la session, un lien signé du pack et le lien de parrainage.
import { avantPropos, json, lireJson, supabaseServeur, lienParrainage, formatJourHeure } from '../_shared/http.ts';
import { SESSION_STRIPE_RE } from '../_shared/validation.ts';
import { lienPack as lienDuPack } from '../_shared/envois.ts';

Deno.serve(async (req) => {
  const pre = avantPropos(req); if (pre) return pre;
  const f = await lireJson(req);
  const id = String(f?.session_id ?? '');
  if (!SESSION_STRIPE_RE.test(id)) return json(req, { statut: 'inconnu', erreur: 'Lien de commande invalide.' }, 400);

  const sb = supabaseServeur();
  const { data: pa, error } = await sb.from('paiements').select('statut, joueur_id').eq('stripe_session_id', id).maybeSingle();
  if (error) return json(req, { statut: 'en_attente' }, 200);
  if (!pa || !pa.joueur_id || !['traite', 'doublon'].includes(pa.statut)) return json(req, { statut: 'en_attente' });

  const { data: j } = await sb.from('joueurs')
    .select('pseudo, code_parrainage, session_id, pays_code, pays:pays_code (nom, drapeau), session:session_id (id, nom, debut, fin, pack_path, pack_nom, pack_annonce)')
    .eq('id', pa.joueur_id).single();
  if (!j) return json(req, { statut: 'en_attente' });
  // deno-lint-ignore no-explicit-any
  const jj = j as any;

  const lienPack = await lienDuPack(jj.session?.pack_path, 60 * 60 * 24 * 7);
  const { data: g } = await sb.from('guerre_pays').select('points, rang').eq('session_id', jj.session_id).eq('code', jj.pays_code).maybeSingle();

  return json(req, {
    statut: 'confirme',
    doublon: pa.statut === 'doublon',
    pseudo: jj.pseudo,
    pays: { code: jj.pays_code, nom: jj.pays?.nom, drapeau: jj.pays?.drapeau, points: g?.points ?? null, rang: g?.rang ?? null },
    session: { id: jj.session?.id, nom: jj.session?.nom, debut: jj.session?.debut, depart_texte: jj.session ? formatJourHeure(new Date(jj.session.debut)) : null },
    lien_pack: lienPack,
    pack_nom: jj.session?.pack_nom ?? 'Pack Fêtes',
    pack_annonce: lienPack ? null : (jj.session?.pack_annonce ?? null),
    lien_parrainage: lienParrainage(jj.code_parrainage),
  });
});
