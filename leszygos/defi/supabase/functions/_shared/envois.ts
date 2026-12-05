// Envois d'e-mails liés à un joueur, journalisés dans emails_envois (pour pouvoir les renvoyer).
// Utilisé par stripe-webhook (bienvenue) et par l'admin (renvoi, refus de vitrine, pack).
import { supabaseServeur, SITE_URL, formatJourHeure, lienParrainage } from './http.ts';
import { emailBienvenue, emailPack, emailVitrineRefusee, envoyerBrevo } from './email.ts';

export const PACK_VALIDITE = 60 * 60 * 24 * 30; // 30 jours
const COMPTE = () => `${SITE_URL}compte.html`;

/** Lien signé vers le pack d'une session, ou null si le fichier n'est pas (encore) déposé. */
export async function lienPack(chemin: string | null | undefined, validite = PACK_VALIDITE): Promise<string | null> {
  if (!chemin) return null;
  const nom = chemin.split('/').pop() || 'Pack-des-Zygos.pdf';
  const s = await supabaseServeur().storage.from('packs').createSignedUrl(chemin, validite, { download: nom });
  if (s.error) { console.log(JSON.stringify({ evt: 'pack_indisponible', chemin, erreur: s.error.message })); return null; }
  return s.data?.signedUrl ?? null;
}

/** Nouveau lien magique de connexion (redirige vers l'espace joueur). */
export async function lienConnexion(email: string): Promise<string | null> {
  const r = await supabaseServeur().auth.admin.generateLink({ type: 'magiclink', email, options: { redirectTo: COMPTE() } });
  if (r.error) { console.error('lien magique', r.error.message); return null; }
  return r.data?.properties?.action_link ?? null;
}

export async function nouvelEnvoi(joueurId: string, type: string, destinataire: string): Promise<number> {
  const { data, error } = await supabaseServeur().from('emails_envois')
    .insert({ joueur_id: joueurId, type, destinataire: destinataire.toLowerCase() }).select('id').single();
  if (error || !data) throw error ?? new Error('Journal des e-mails indisponible');
  return data.id as number;
}

async function noter(emailId: number, res: { ok: true; messageId: string } | { ok: false; erreur: string }) {
  const sb = supabaseServeur();
  const { data: actuel } = await sb.from('emails_envois').select('tentatives').eq('id', emailId).single();
  await sb.from('emails_envois').update({
    statut: res.ok ? 'envoye' : 'erreur',
    brevo_message_id: res.ok ? res.messageId : null,
    erreur: res.ok ? null : res.erreur.slice(0, 500),
    tentatives: ((actuel?.tentatives as number) ?? 0) + 1,
    maj_le: new Date().toISOString(),
  }).eq('id', emailId);
}

const SELECT_JOUEUR = 'id, pseudo, email, code_parrainage, session_id, pays:pays_code (nom, drapeau), session:session_id (nom, debut, pack_path, pack_nom, pack_description, pack_annonce)';

// deno-lint-ignore no-explicit-any
async function joueur(joueurId: string): Promise<any | null> {
  const { data } = await supabaseServeur().from('joueurs').select(SELECT_JOUEUR).eq('id', joueurId).single();
  return data ?? null;
}

/** E-mail de bienvenue (pack ou annonce du pack, lien de connexion, parrainage). Ne lève jamais d'erreur. */
export async function envoyerBienvenue(joueurId: string, emailId: number, lienMagique: string | null): Promise<boolean> {
  const sb = supabaseServeur();
  const j = await joueur(joueurId);
  if (!j) { await noter(emailId, { ok: false, erreur: 'Joueur introuvable' }); return false; }
  const pack = await lienPack(j.session?.pack_path);
  const mail = emailBienvenue({
    pseudo: j.pseudo, paysNom: j.pays?.nom ?? '', drapeau: j.pays?.drapeau ?? '',
    sessionNom: j.session?.nom ?? 'Session', departTexte: j.session ? formatJourHeure(new Date(j.session.debut)) : '',
    lienPack: pack, packNom: j.session?.pack_nom ?? 'Pack Fêtes', packDescription: j.session?.pack_description ?? null,
    packAnnonce: j.session?.pack_annonce ?? null,
    lienConnexion: lienMagique ?? COMPTE(), lienCompte: COMPTE(), lienParrainage: lienParrainage(j.code_parrainage),
  });
  const res = await envoyerBrevo({ email: j.email, name: j.pseudo }, mail, ['defi-bienvenue']);
  await noter(emailId, res);
  // Le pack n'est « livré » que si le lien était dans l'e-mail
  if (res.ok && pack) await sb.from('joueurs').update({ pack_envoye_le: new Date().toISOString() }).eq('id', joueurId);
  if (!res.ok) console.error('e-mail bienvenue', res.erreur);
  return res.ok;
}

/** E-mail « ta vitrine doit être corrigée ». */
export async function envoyerRefusVitrine(joueurId: string, motif: string, emailId?: number): Promise<boolean> {
  const j = await joueur(joueurId);
  if (!j) return false;
  const id = emailId ?? await nouvelEnvoi(joueurId, 'vitrine_refusee', j.email);
  const res = await envoyerBrevo({ email: j.email, name: j.pseudo }, emailVitrineRefusee({ pseudo: j.pseudo, motif, lienCompte: COMPTE() }), ['defi-vitrine-refusee']);
  await noter(id, res);
  return res.ok;
}

/** E-mail « ton pack est arrivé » (pack déposé après l'inscription). */
export async function envoyerPack(joueurId: string, emailId?: number): Promise<{ ok: boolean; erreur?: string }> {
  const sb = supabaseServeur();
  const j = await joueur(joueurId);
  if (!j) return { ok: false, erreur: 'Joueur introuvable' };
  const pack = await lienPack(j.session?.pack_path);
  if (!pack) return { ok: false, erreur: 'Le fichier du pack n\'est pas encore déposé.' };
  const id = emailId ?? await nouvelEnvoi(joueurId, 'pack', j.email);
  const res = await envoyerBrevo({ email: j.email, name: j.pseudo },
    emailPack({ pseudo: j.pseudo, packNom: j.session?.pack_nom ?? 'Pack', lienPack: pack, lienCompte: COMPTE() }), ['defi-pack']);
  await noter(id, res);
  if (res.ok) await sb.from('joueurs').update({ pack_envoye_le: new Date().toISOString() }).eq('id', joueurId);
  return res.ok ? { ok: true } : { ok: false, erreur: res.erreur };
}
