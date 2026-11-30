// Accès à l'API Stripe sans bibliothèque : requêtes HTTP + vérification de signature des webhooks.

type Valeur = string | number | boolean | null | undefined | Valeur[] | { [k: string]: Valeur };

/** Encode un objet imbriqué au format attendu par Stripe : a[b][0][c]=… */
export function encoderFormulaire(obj: Record<string, Valeur>, prefixe = ''): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const cle = prefixe ? `${prefixe}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((x, i) => {
        if (x !== null && typeof x === 'object') out.push(...encoderFormulaire(x as Record<string, Valeur>, `${cle}[${i}]`));
        else out.push(`${encodeURIComponent(`${cle}[${i}]`)}=${encodeURIComponent(String(x))}`);
      });
    } else if (typeof v === 'object') {
      out.push(...encoderFormulaire(v as Record<string, Valeur>, cle));
    } else {
      out.push(`${encodeURIComponent(cle)}=${encodeURIComponent(String(v))}`);
    }
  }
  return out;
}

export async function stripe(chemin: string, params?: Record<string, Valeur>, methode = 'POST') {
  const cle = Deno.env.get('STRIPE_SECRET_KEY');
  if (!cle) throw new Error('Secret STRIPE_SECRET_KEY manquant');
  const rep = await fetch(`https://api.stripe.com/v1/${chemin}`, {
    method: methode,
    headers: {
      'Authorization': `Bearer ${cle}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Stripe-Version': '2024-06-20',
    },
    body: params && methode !== 'GET' ? encoderFormulaire(params).join('&') : undefined,
  });
  const corps = await rep.json();
  if (!rep.ok) throw new Error(`Stripe ${rep.status} : ${corps?.error?.message ?? 'erreur inconnue'}`);
  return corps;
}

export const modeLive = () => (Deno.env.get('STRIPE_SECRET_KEY') ?? '').startsWith('sk_live_') || (Deno.env.get('STRIPE_SECRET_KEY') ?? '').startsWith('rk_live_');

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function egaliteConstante(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/**
 * Vérifie l'en-tête Stripe-Signature (t=…,v1=…) : HMAC-SHA256 de « t.corps » avec le secret whsec_…
 * Refuse les événements de plus de `tolerance` secondes (rejeu).
 */
export async function verifierSignatureStripe(corps: string, entete: string | null, secret: string, tolerance = 300, maintenant = Date.now()): Promise<boolean> {
  if (!entete || !secret) return false;
  const morceaux = entete.split(',').map(x => x.trim().split('='));
  const t = morceaux.find(([k]) => k === 't')?.[1];
  const signatures = morceaux.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !signatures.length) return false;
  const age = Math.abs(maintenant / 1000 - Number(t));
  if (!Number.isFinite(age) || age > tolerance) return false;
  const cle = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const attendu = hex(await crypto.subtle.sign('HMAC', cle, new TextEncoder().encode(`${t}.${corps}`)));
  return signatures.some(s => egaliteConstante(s, attendu));
}
