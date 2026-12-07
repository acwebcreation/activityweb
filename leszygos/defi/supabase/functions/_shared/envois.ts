// Envois d'e-mails liés à un joueur, journalisés dans emails_envois (pour pouvoir les renvoyer).
// Utilisé par stripe-webhook (bienvenue) et par l'admin (renvoi, refus de vitrine, pack).
import { supabaseServeur, SITE_URL, formatJourHeure, lienParrainage } from './http.ts';
import { emailBienvenue, emailCestParti, emailPack, emailRelance, emailResultats, emailVitrineRefusee, envoyerBrevo } from './email.ts';
import { NOMS_BADGES } from './certificat.ts';

export const PACK_VALIDITE = 60 * 60 * 24 * 30; // 30 jours
const COMPTE = () => `${SITE_URL}compte.html`;
// deno-lint-ignore no-explicit-any
const sessionEnCours = (s: any) => !!s && Date.now() >= new Date(s.debut).getTime() && Date.now() < new Date(s.fin).getTime();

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

const SELECT_JOUEUR = 'id, pseudo, email, code_parrainage, session_id, pays:pays_code (nom, drapeau), consent_emails, jeton_prefs, session:session_id (id, nom, debut, fin, est_test, pack_path, pack_nom, pack_description, pack_annonce)';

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
    finTexte: sessionEnCours(j.session) ? formatJourHeure(new Date(j.session.fin)) : null,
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

/** Lien signé vers un certificat (bucket privé « certificats »). */
export async function lienCertificat(chemin: string | null | undefined, validite = PACK_VALIDITE): Promise<string | null> {
  if (!chemin) return null;
  const s = await supabaseServeur().storage.from('certificats').createSignedUrl(chemin, validite, { download: chemin.split('/').pop() });
  if (s.error) { console.log(JSON.stringify({ evt: 'certificat_indisponible', chemin, erreur: s.error.message })); return null; }
  return s.data?.signedUrl ?? null;
}

export type TypeProgramme = 'cest_parti' | 'relance' | 'resultats';
export type ResultatEnvoi = { ok: boolean; erreur?: string; deja?: boolean; quota?: boolean };

/** E-mails programmés de la session. Chaque type ne part qu'une fois par joueur (index unique en base). */
export async function envoyerProgramme(type: TypeProgramme, joueurId: string, emailId?: number): Promise<ResultatEnvoi> {
  const sb = supabaseServeur();
  const j = await joueur(joueurId);
  if (!j || !j.session) return { ok: false, erreur: 'Joueur introuvable' };
  let id = emailId;
  if (id == null) {
    const { data, error } = await sb.from('emails_envois')
      .insert({ joueur_id: joueurId, type, destinataire: String(j.email).toLowerCase() }).select('id').single();
    if (error) {
      if ((error as { code?: string }).code === '23505') return { ok: false, deja: true };
      return { ok: false, erreur: error.message };
    }
    id = data!.id as number;
  }
  const base = { pseudo: j.pseudo, paysNom: j.pays?.nom ?? '', drapeau: j.pays?.drapeau ?? '', lienCompte: COMPTE() };
  const finTexte = formatJourHeure(new Date(j.session.fin));
  // deno-lint-ignore no-explicit-any
  let mail: any, tag: string;
  if (type === 'cest_parti' || type === 'relance') {
    const lien = (await lienConnexion(j.email)) ?? COMPTE();
    mail = type === 'cest_parti' ? emailCestParti({ ...base, finTexte, lienJouer: lien }) : emailRelance({ ...base, finTexte, lienJouer: lien });
    tag = 'defi-' + type.replace('_', '-');
  } else {
    const { data: r } = await sb.from('resultats_joueurs').select('*').eq('session_id', j.session_id).eq('joueur_id', joueurId).maybeSingle();
    if (!r) { await noter(id, { ok: false, erreur: 'Aucun résultat pour ce joueur' }); return { ok: false, erreur: 'Aucun résultat' }; }
    // deno-lint-ignore no-explicit-any
    const { data: pl }: { data: any } = await sb.from('palmares').select('pays:pays_code (nom, drapeau), malin:malin_code (nom, drapeau)')
      .eq('session_id', j.session_id).maybeSingle();
    // Annonce de la session suivante : e-mail promotionnel, seulement avec le consentement du joueur
    // deno-lint-ignore no-explicit-any
    let suivante: any = null;
    if (j.consent_emails) {
      const { data: s2 } = await sb.from('sessions').select('nom, debut, pack_nom, inscriptions_debut')
        .eq('est_test', false).gt('debut', j.session.debut).order('debut').limit(1).maybeSingle();
      if (s2) suivante = { nom: s2.nom, departTexte: formatJourHeure(new Date(s2.debut)), packNom: s2.pack_nom ?? 'nouveau pack',
                           lienInscription: `${SITE_URL}inscription.html?ref=${encodeURIComponent(j.code_parrainage)}` };
    }
    mail = emailResultats({
      ...base, sessionNom: j.session.nom, niveau: r.niveau, badgeNom: NOMS_BADGES[r.badge] ?? r.badge, rang: r.rang, classes: r.classes,
      mieuxQuePct: r.mieux_que_pct, vainqueur: pl?.pays ?? null, malin: pl?.malin ?? null,
      lienCertificat: await lienCertificat(r.certificat_path), lienClassement: `${SITE_URL}classement.html`,
      suivante, lienDesabo: suivante ? `${SITE_URL}desabonnement.html?t=${j.jeton_prefs}` : null,
    });
    tag = 'defi-resultats';
  }
  const res = await envoyerBrevo({ email: j.email, name: j.pseudo }, mail, [tag]);
  await noter(id, res);
  if (!res.ok) {
    console.error('e-mail ' + type, res.erreur);
    return { ok: false, erreur: res.erreur, quota: /\b(402|429)\b|quota|limit/i.test(res.erreur) };
  }
  return { ok: true };
}
