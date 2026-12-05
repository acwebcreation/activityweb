// E-mail de bienvenue (HTML simple, compatible avec les messageries) + envoi via l'API Brevo.

export const EXPEDITEUR = { name: 'Les Zygos', email: 'defi@activityweb.be' };
export const REPONDRE_A = { name: 'Les Zygos', email: 'games@activityweb.be' };
const MASCOTTE = 'https://www.activityweb.be/leszygos/mascotte.png';

export type DonneesBienvenue = {
  pseudo: string;
  paysNom: string;
  drapeau: string;
  sessionNom: string;      // « Session 1 »
  departTexte: string;     // « lundi 14 décembre à 12 h »
  lienPack: string | null; // lien signé valable 30 jours
  packNom?: string;        // « Pack Fêtes », « Pack Nouvel An »…
  packDescription?: string | null;
  packAnnonce?: string | null; // pack pas encore déposé : « Ton Pack Nouvel An arrive le 21 décembre. »
  lienConnexion: string;   // lien magique (ou page compte en secours)
  lienCompte: string;
  lienParrainage: string;
};

const echapper = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function bouton(lien: string, texte: string, couleur = '#FF7A1A', texteCouleur = '#111111') {
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:6px auto 2px"><tr><td style="border-radius:14px;background:${couleur}">
<a href="${echapper(lien)}" target="_blank" style="display:inline-block;padding:16px 28px;font-family:Arial,Helvetica,sans-serif;font-size:18px;font-weight:bold;color:${texteCouleur};text-decoration:none;border-radius:14px">${texte}</a>
</td></tr></table>`;
}

export function emailBienvenue(d: DonneesBienvenue) {
  const packNom = d.packNom || 'Pack Fêtes';
  const annonce = !d.lienPack && d.packAnnonce ? d.packAnnonce : null;
  const sujet = annonce ? '🎉 Bienvenue dans le Défi Impossible (et ton pays te remercie)' : `🎁 Ton ${packNom} est là (et ton pays te remercie)`;
  const p = echapper(d.pseudo);
  const blocPack = annonce
    ? `<p style="margin:0;padding:14px 16px;background:#fff4ec;border-radius:12px;font-size:16px;line-height:1.5;text-align:center"><b>📅 ${echapper(annonce)}</b><br><span style="font-size:14px;color:#555">Tu le recevras par e-mail dès sa sortie, et tu pourras aussi le télécharger depuis ton espace joueur.</span></p>`
    : d.lienPack
    ? `${bouton(d.lienPack, `🎁 Télécharger mon ${echapper(packNom)}`)}
<p style="margin:6px 0 0;font-size:13px;color:#777;text-align:center">${packNom === 'Pack Fêtes' ? 'PDF de 144 pages · ' : ''}lien valable 30 jours (ensuite, retélécharge-le depuis ton espace)</p>`
    : `${bouton(d.lienCompte, `🎁 Télécharger mon ${echapper(packNom)}`)}
<p style="margin:6px 0 0;font-size:13px;color:#777;text-align:center">Le téléchargement se fait depuis ton espace joueur.</p>`;

  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${sujet}</title></head>
<body style="margin:0;padding:0;background:#f4f1ee">
<div style="display:none;max-height:0;overflow:hidden">${annonce ? 'Ton inscription est confirmée' : `Ton ${echapper(packNom)} t'attend`}, et ${echapper(d.drapeau)} ${echapper(d.paysNom)} vient de gagner 10 points.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f4f1ee"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#ffffff;border-radius:18px;font-family:Arial,Helvetica,sans-serif;color:#222222">
<tr><td align="center" style="padding:28px 24px 8px">
  <img src="${MASCOTTE}" width="90" height="93" alt="La mascotte des Zygos" style="display:block;border:0">
  <h1 style="margin:14px 0 4px;font-size:26px;line-height:1.2;color:#111111">Bienvenue dans le défi, ${p}&nbsp;! 🎉</h1>
  <p style="margin:0;font-size:16px;color:#555555">Ton inscription est confirmée. Tu fais maintenant partie des rares qui osent.</p>
</td></tr>

<tr><td style="padding:18px 24px 6px">
  <h2 style="margin:0 0 6px;font-size:19px;color:#111111">1. Ton ${echapper(packNom)}${annonce ? '' : ', tout de suite'}</h2>
  ${d.packDescription ? `<p style="margin:0 0 10px;font-size:15px;line-height:1.5">${echapper(d.packDescription)}</p>` : ''}
  ${blocPack}
</td></tr>

<tr><td style="padding:18px 24px 6px">
  <h2 style="margin:0 0 6px;font-size:19px;color:#111111">2. Ta partie : ${echapper(d.sessionNom)}</h2>
  <p style="margin:0;font-size:15px;line-height:1.5">Départ le <b>${echapper(d.departTexte)}</b> (heure de Bruxelles). Ensuite, tu as 7 jours pour jouer quand tu veux : 10 niveaux, 3 questions par niveau, 3 vies, <b>une seule tentative</b> (environ 10 minutes). Échauffe tes neurones.</p>
  <p style="margin:10px 0 0;font-size:15px;line-height:1.5">Et bonne nouvelle : <b>${echapper(d.drapeau)} ${echapper(d.paysNom)} vient de gagner 10 points</b> dans la Guerre des pays grâce à toi.</p>
</td></tr>

<tr><td style="padding:18px 24px 6px">
  <h2 style="margin:0 0 6px;font-size:19px;color:#111111">3. Ton espace joueur</h2>
  <p style="margin:0 0 10px;font-size:15px;line-height:1.5">Remplis ta vitrine (ton lien + ton accroche, affichés au classement) et retrouve ton pack. Pas de mot de passe : ce bouton te connecte directement.</p>
  ${bouton(d.lienConnexion, 'Accéder à mon espace', '#111111', '#ffffff')}
  <p style="margin:6px 0 0;font-size:13px;color:#777;text-align:center">Lien valable 24 h. Ensuite, demande un nouveau lien sur <a href="${echapper(d.lienCompte)}" style="color:#FF7A1A">ton espace</a>.</p>
</td></tr>

<tr><td style="padding:18px 24px 6px">
  <h2 style="margin:0 0 6px;font-size:19px;color:#111111">4. Fais gagner encore plus ton pays</h2>
  <p style="margin:0 0 8px;font-size:15px;line-height:1.5">Envoie ce lien à tes amis : chaque inscription rapporte 10 points de plus à son pays.</p>
  <p style="margin:0;padding:12px 14px;background:#fff4ec;border:2px dashed #FF7A1A;border-radius:12px;font-size:15px;word-break:break-all"><a href="${echapper(d.lienParrainage)}" style="color:#111111;font-weight:bold">${echapper(d.lienParrainage)}</a></p>
</td></tr>

<tr><td style="padding:22px 24px 26px;border-top:1px solid #eeeeee;margin-top:10px">
  <p style="margin:0 0 6px;font-size:15px">À très vite,<br><b>Les Zygos</b> 🧡</p>
  <p style="margin:12px 0 0;font-size:12px;line-height:1.5;color:#888888">Aucun gain en argent : on joue pour la gloire, la visibilité et son pays.<br>
  Montant payé : 10,00 €. Régime particulier de franchise des petites entreprises — TVA non applicable.<br>
  Produit numérique livré immédiatement : tu as demandé la livraison immédiate et renoncé à ton droit de rétractation pour ce contenu. Usage personnel et familial uniquement.<br>
  Tu reçois cet e-mail parce que tu t'es inscrit au Défi Impossible des Zygos. Une question ? Réponds simplement à cet e-mail.</p>
</td></tr>
</table>
</td></tr></table>
</body></html>`;

  const texte = `Bienvenue dans le défi, ${d.pseudo} !

1. TON ${packNom.toUpperCase()}
${annonce ? `${annonce} Tu le recevras par e-mail dès sa sortie.` : d.lienPack ? `Télécharge-le ici (lien valable 30 jours) : ${d.lienPack}` : `Télécharge-le depuis ton espace : ${d.lienCompte}`}

2. TA PARTIE : ${d.sessionNom}
Départ le ${d.departTexte} (heure de Bruxelles). Ensuite, 7 jours pour jouer quand tu veux : 10 niveaux, 3 questions par niveau, 3 vies, une seule tentative (environ 10 minutes).
${d.drapeau} ${d.paysNom} vient de gagner 10 points grâce à toi !

3. TON ESPACE JOUEUR (lien de connexion valable 24 h)
${d.lienConnexion}
Ensuite : ${d.lienCompte}

4. TON LIEN DE PARRAINAGE
${d.lienParrainage}

À très vite,
Les Zygos

Aucun gain en argent. Montant payé : 10,00 €. Régime particulier de franchise des petites entreprises — TVA non applicable.`;

  return { sujet, html, texte };
}

/* ---------- Gabarit commun des petits e-mails ---------- */
function gabarit(sujet: string, apercu: string, titre: string, corpsHtml: string) {
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${echapper(sujet)}</title></head>
<body style="margin:0;padding:0;background:#f4f1ee">
<div style="display:none;max-height:0;overflow:hidden">${echapper(apercu)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f4f1ee"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#ffffff;border-radius:18px;font-family:Arial,Helvetica,sans-serif;color:#222222">
<tr><td align="center" style="padding:28px 24px 8px">
  <img src="${MASCOTTE}" width="80" height="83" alt="La mascotte des Zygos" style="display:block;border:0">
  <h1 style="margin:14px 0 4px;font-size:24px;line-height:1.2;color:#111111">${titre}</h1>
</td></tr>
<tr><td style="padding:12px 24px 8px;font-size:15px;line-height:1.55">${corpsHtml}</td></tr>
<tr><td style="padding:18px 24px 26px;border-top:1px solid #eeeeee">
  <p style="margin:0;font-size:15px">À très vite,<br><b>Les Zygos</b> 🧡</p>
  <p style="margin:12px 0 0;font-size:12px;line-height:1.5;color:#888888">Tu reçois cet e-mail parce que tu es inscrit au Défi Impossible des Zygos. Une question ? Réponds simplement à cet e-mail.</p>
</td></tr>
</table></td></tr></table></body></html>`;
}

export function emailVitrineRefusee(d: { pseudo: string; motif: string; lienCompte: string }) {
  const sujet = 'Ta vitrine du Défi Impossible a besoin d\'une petite correction';
  const html = gabarit(sujet, 'Ta vitrine n\'a pas pu être validée : voici pourquoi et comment la corriger.', `Petite correction à faire, ${echapper(d.pseudo)}`, `
<p style="margin:0 0 12px">On a regardé ta vitrine avec attention, mais on n'a pas pu la valider pour le moment.</p>
<p style="margin:0 0 12px;padding:12px 14px;background:#fff4ec;border-left:4px solid #FF7A1A;border-radius:8px"><b>Motif :</b> ${echapper(d.motif)}</p>
<p style="margin:0 0 12px"><b>Pas de panique, ça se corrige en 1 minute :</b> modifie ton lien ou ton accroche depuis ton espace joueur. On la revérifie sous 24 h.</p>
${bouton(d.lienCompte, 'Corriger ma vitrine')}
<p style="margin:14px 0 0">Tu préfères ne pas avoir de vitrine et être remboursé ? Réponds simplement à cet e-mail pour demander le remboursement.</p>`);
  const texte = `Petite correction à faire, ${d.pseudo}

On n'a pas pu valider ta vitrine pour le moment.
Motif : ${d.motif}

Corrige ton lien ou ton accroche depuis ton espace joueur (on revérifie sous 24 h) : ${d.lienCompte}

Tu préfères être remboursé ? Réponds simplement à cet e-mail pour le demander.

Les Zygos`;
  return { sujet, html, texte };
}

export function emailPack(d: { pseudo: string; packNom: string; lienPack: string; lienCompte: string }) {
  const sujet = `🎁 Ton ${d.packNom} est arrivé !`;
  const html = gabarit(sujet, `Ton ${d.packNom} est prêt à télécharger.`, `Ton ${echapper(d.packNom)} est arrivé, ${echapper(d.pseudo)} ! 🎉`, `
<p style="margin:0 0 12px;text-align:center">Comme promis, le voici. Bonne fête et bon jeu !</p>
${bouton(d.lienPack, `🎁 Télécharger mon ${echapper(d.packNom)}`)}
<p style="margin:6px 0 0;font-size:13px;color:#777;text-align:center">Lien valable 30 jours. Ensuite, retélécharge-le depuis <a href="${echapper(d.lienCompte)}" style="color:#FF7A1A">ton espace joueur</a>.</p>`);
  const texte = `Ton ${d.packNom} est arrivé, ${d.pseudo} !

Télécharge-le ici (lien valable 30 jours) : ${d.lienPack}
Ensuite, depuis ton espace : ${d.lienCompte}

Les Zygos`;
  return { sujet, html, texte };
}

/** Envoi via l'API transactionnelle Brevo. Ne lève pas d'erreur : renvoie le résultat. */
export async function envoyerBrevo(destinataire: { email: string; name?: string }, mail: { sujet: string; html: string; texte: string }, tags: string[] = []) {
  const cle = Deno.env.get('BREVO_API_KEY');
  if (!cle) return { ok: false as const, erreur: 'Secret BREVO_API_KEY manquant' };
  try {
    const rep = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': cle, 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({
        sender: EXPEDITEUR, replyTo: REPONDRE_A, to: [destinataire],
        subject: mail.sujet, htmlContent: mail.html, textContent: mail.texte, tags,
      }),
    });
    const corps = await rep.json().catch(() => ({}));
    if (!rep.ok) return { ok: false as const, erreur: `Brevo ${rep.status} : ${corps?.message ?? 'erreur inconnue'}` };
    return { ok: true as const, messageId: String(corps?.messageId ?? '') };
  } catch (e) {
    return { ok: false as const, erreur: `Brevo injoignable : ${(e as Error).message}` };
  }
}
