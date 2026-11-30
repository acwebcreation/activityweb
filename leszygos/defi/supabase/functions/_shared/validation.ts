// Règles de validation partagées (les mêmes que dans le navigateur et dans la base).

export const PSEUDO_RE = /^[\p{L}\p{N} _.'-]{3,20}$/u;
export const PSEUDO_INTERDIT_RE = /(zygo|admin|modérat|moderat|support|staff|officiel)/i;
export const CODE_PARRAINAGE_RE = /^[A-Z0-9]{6,12}$/;
export const SESSION_STRIPE_RE = /^cs_(test|live)_[A-Za-z0-9]{10,200}$/;

/** Longueur en caractères « visibles » (comme char_length en SQL), pas en unités UTF-16. */
export const longueur = (s: string) => [...s].length;

export function nettoyerTexte(s: unknown): string {
  // Retire les caractères de contrôle et les espaces en trop
  return String(s ?? '').replace(/[\u0000-\u001F\u007F\u200B-\u200F\u2028-\u202E\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
}

export function nettoyerPseudo(s: unknown): string {
  return nettoyerTexte(s);
}

export function pseudoValide(p: string): string | null {
  if (!PSEUDO_RE.test(p)) return 'Ton pseudo doit faire entre 3 et 20 caractères (lettres, chiffres, espace, tiret, point, apostrophe).';
  if (PSEUDO_INTERDIT_RE.test(p)) return 'Ce pseudo est réservé. Choisis-en un autre.';
  return null;
}

export function emailValide(e: string): boolean {
  return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
}

// Raccourcisseurs d'URL refusés pour les vitrines (on doit voir la vraie destination)
export const RACCOURCISSEURS = [
  'bit.ly', 'bitly.com', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'v.gd', 'buff.ly', 'cutt.ly',
  'rebrand.ly', 'shorturl.at', 'tiny.cc', 'rb.gy', 's.id', 't.ly', 'bl.ink', 'lnkd.in', 'shorte.st', 'adf.ly',
  'bit.do', 'qrco.de', 'tr.im', 'x.co', 'soo.gd', 'clck.ru', 'urlz.fr', 'u.to', 'snip.ly', 'short.gy',
  'shorturl.com', 'surl.li', 'tiny.one', 'gg.gg', 'cli.re', 'lc.cx', 'kutt.it', 'chilp.it', 'ouo.io', 'shrtco.de',
];

export type ResultatLien = { ok: true; url: string } | { ok: false; erreur: string };

export function verifierLienVitrine(brut: unknown): ResultatLien {
  const texte = String(brut ?? '').trim();
  if (!texte) return { ok: false, erreur: 'Indique le lien de ta vitrine.' };
  if (texte.length > 300) return { ok: false, erreur: 'Ce lien est trop long (300 caractères maximum).' };
  let u: URL;
  try { u = new URL(texte); } catch { return { ok: false, erreur: 'Ce lien n\'est pas valide. Il doit commencer par https://' }; }
  if (u.protocol !== 'https:') return { ok: false, erreur: 'Le lien doit commencer par https:// (site sécurisé).' };
  if (u.username || u.password) return { ok: false, erreur: 'Ce lien n\'est pas accepté.' };
  if (u.port && u.port !== '443') return { ok: false, erreur: 'Ce lien n\'est pas accepté.' };
  const hote = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!hote.includes('.') || /^[\d.]+$/.test(hote) || hote.includes(':') || hote === 'localhost' || hote.endsWith('.local')) {
    return { ok: false, erreur: 'Indique l\'adresse d\'un vrai site (ex. https://www.monsite.be).' };
  }
  const sansWww = hote.replace(/^www\./, '');
  if (RACCOURCISSEURS.some(r => sansWww === r || sansWww.endsWith('.' + r))) {
    return { ok: false, erreur: 'Les liens raccourcis (bit.ly, tinyurl…) ne sont pas acceptés : colle l\'adresse complète.' };
  }
  return { ok: true, url: u.href };
}

export function verifierAccroche(brut: unknown): { ok: true; texte: string } | { ok: false; erreur: string } {
  const t = nettoyerTexte(brut);
  if (!t) return { ok: false, erreur: 'Écris ton accroche.' };
  if (longueur(t) > 80) return { ok: false, erreur: 'Ton accroche fait plus de 80 caractères.' };
  return { ok: true, texte: t };
}
