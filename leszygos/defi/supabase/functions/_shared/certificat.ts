// Certificat officiel du Défi Impossible (PDF A4 paysage, couleurs des Zygos), généré avec pdf-lib.
import { PDFDocument, PDFFont, StandardFonts, rgb } from 'npm:pdf-lib@1.17.1';

export const NOMS_BADGES: Record<string, string> = {
  bronze: 'Badge Bronze', argent: 'Badge Argent', or: 'Badge Or', legende: 'Badge Légende', aucun: 'Participation',
};
const COULEURS_BADGES: Record<string, [number, number, number]> = {
  bronze: [0.82, 0.54, 0.31], argent: [0.81, 0.84, 0.87], or: [1, 0.83, 0], legende: [1, 0.48, 0.1], aucun: [0.6, 0.6, 0.6],
};

export type DonneesCertificat = {
  pseudo: string; niveau: number; badge: string; rang: number; classes: number;
  paysNom: string; sessionNom: string; dateTexte: string;
};

const NOIR = rgb(0x11 / 255, 0x11 / 255, 0x11 / 255);
const ORANGE = rgb(1, 0x7a / 255, 0x1a / 255);
const BLEU = rgb(0x2d / 255, 0x9c / 255, 1);
const BLANC = rgb(1, 1, 1);
const GRIS = rgb(0.72, 0.72, 0.72);

/** Remplace les caractères que la police standard ne sait pas écrire (accents conservés quand c'est possible). */
export function texteSur(font: PDFFont, s: string): string {
  let out = '';
  for (const ch of s) {
    try { font.encodeText(ch); out += ch; continue; } catch { /* caractère hors WinAnsi */ }
    const simple = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
    try { font.encodeText(simple); out += simple; } catch { /* emoji, autre alphabet : ignoré */ }
  }
  return out.replace(/\s+/g, ' ').trim() || '?';
}

let mascotteCache: Uint8Array | null | undefined;
async function mascotte(): Promise<Uint8Array | null> {
  if (mascotteCache !== undefined) return mascotteCache;
  try {
    const r = await fetch('https://www.activityweb.be/leszygos/mascotte.png');
    mascotteCache = r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  } catch { mascotteCache = null; }
  return mascotteCache;
}

export async function genererCertificat(d: DonneesCertificat, avecMascotte = true): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Certificat officiel – ${d.pseudo}`);
  pdf.setAuthor('Les Zygos');
  pdf.setSubject('Le Défi Impossible des Zygos');
  const W = 841.89, H = 595.28;
  const page = pdf.addPage([W, H]);
  const gras = await pdf.embedFont(StandardFonts.HelveticaBold);
  const normal = await pdf.embedFont(StandardFonts.Helvetica);

  const centre = (t: string, y: number, taille: number, font: PDFFont, couleur = BLANC, maxL = W - 140) => {
    let txt = texteSur(font, t), s = taille;
    while (font.widthOfTextAtSize(txt, s) > maxL && s > 10) s -= 1;
    page.drawText(txt, { x: (W - font.widthOfTextAtSize(txt, s)) / 2, y, size: s, font, color: couleur });
  };

  // Fond et cadre
  page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: NOIR });
  page.drawRectangle({ x: 22, y: 22, width: W - 44, height: H - 44, borderColor: ORANGE, borderWidth: 4 });
  page.drawRectangle({ x: 32, y: 32, width: W - 64, height: H - 64, borderColor: BLEU, borderWidth: 1.2 });

  // Mascotte (si le fichier est joignable), sinon logo texte
  const img = avecMascotte ? await mascotte() : null;
  if (img) {
    try {
      const png = await pdf.embedPng(img);
      const h = 78, w = png.width * (h / png.height);
      page.drawImage(png, { x: (W - w) / 2, y: H - 58 - h, width: w, height: h });
    } catch { centre('LES ZYGOS', H - 100, 26, gras, ORANGE); }
  } else centre('LES ZYGOS', H - 100, 26, gras, ORANGE);

  centre('CERTIFICAT OFFICIEL', H - 172, 38, gras, BLANC);
  centre('Le Défi Impossible des Zygos', H - 202, 20, gras, ORANGE);
  centre('est décerné à', H - 240, 15, normal, GRIS);
  centre(d.pseudo, H - 292, 46, gras, BLANC);

  centre(`pour avoir atteint le niveau ${d.niveau}/10`, H - 330, 20, normal, BLANC);

  // Badge (pastille colorée)
  const nomBadge = (NOMS_BADGES[d.badge] ?? d.badge).toUpperCase();
  const [r, g, b] = COULEURS_BADGES[d.badge] ?? COULEURS_BADGES.aucun;
  const tb = texteSur(gras, nomBadge), lb = gras.widthOfTextAtSize(tb, 20) + 48;
  page.drawRectangle({ x: (W - lb) / 2, y: H - 382, width: lb, height: 38, color: rgb(r, g, b) });
  page.drawText(tb, { x: (W - gras.widthOfTextAtSize(tb, 20)) / 2, y: H - 369, size: 20, font: gras, color: NOIR });

  centre(`Rang : ${d.rang}e sur ${d.classes}   ·   Pays : ${d.paysNom}`, H - 420, 16, normal, BLANC);
  centre(`${d.sessionNom}   ·   ${d.dateTexte}`, H - 444, 14, normal, GRIS);

  page.drawLine({ start: { x: W / 2 - 120, y: 92 }, end: { x: W / 2 + 120, y: 92 }, thickness: 1, color: ORANGE });
  centre('Les Zygos', 72, 14, gras, ORANGE);
  centre('activityweb.be/leszygos/defi', 52, 11, normal, GRIS);

  return await pdf.save();
}
