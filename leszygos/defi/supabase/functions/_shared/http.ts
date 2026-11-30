// Outils HTTP communs : CORS, réponses JSON, client Supabase serveur, utilisateur connecté.
import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2.118.0';

const ORIGINES = ['https://www.activityweb.be', 'https://activityweb.be'];

export const SITE_URL = (Deno.env.get('SITE_URL') ?? 'https://www.activityweb.be/leszygos/defi/').replace(/\/?$/, '/');

export function entetesCors(req: Request): Record<string, string> {
  const o = req.headers.get('origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ORIGINES.includes(o) ? o : ORIGINES[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

export function json(req: Request, corps: unknown, statut = 200): Response {
  return new Response(JSON.stringify(corps), {
    status: statut,
    headers: { ...entetesCors(req), 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

/** Réponse au « preflight » CORS, ou refus des méthodes autres que POST. */
export function avantPropos(req: Request): Response | null {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: entetesCors(req) });
  if (req.method !== 'POST') return json(req, { erreur: 'Méthode non autorisée' }, 405);
  return null;
}

/** Clé secret : SB_SECRET_KEY (à définir), sinon les clés fournies automatiquement par Supabase. */
function cleServeur(): string {
  const propre = Deno.env.get('SB_SECRET_KEY');
  if (propre) return propre;
  const liste = Deno.env.get('SUPABASE_SECRET_KEYS');
  if (liste) {
    try {
      const o = JSON.parse(liste);
      const v = o.default ?? Object.values(o)[0];
      if (typeof v === 'string' && v) return v;
    } catch { /* format inattendu : on continue */ }
  }
  const ancienne = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (ancienne) return ancienne;
  throw new Error('Clé secret Supabase introuvable (secret SB_SECRET_KEY à définir)');
}

let client: SupabaseClient | null = null;
export function supabaseServeur(): SupabaseClient {
  if (!client) {
    client = createClient(Deno.env.get('SUPABASE_URL')!, cleServeur(), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
  return client;
}

/** Utilisateur connecté d'après le jeton envoyé par le navigateur (Authorization: Bearer …). */
export async function utilisateurConnecte(req: Request) {
  const jeton = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jeton || jeton.startsWith('sb_')) return null; // clé publishable = visiteur non connecté
  const { data, error } = await supabaseServeur().auth.getUser(jeton);
  if (error || !data?.user) return null;
  return data.user;
}

export async function lireJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const t = await req.text();
    if (t.length > 10_000) return null;
    const o = JSON.parse(t);
    return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
  } catch { return null; }
}

/** « lundi 14 décembre à 12 h » (heure de Bruxelles) */
export function formatJourHeure(d: Date): string {
  const jour = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Brussels', weekday: 'long', day: 'numeric', month: 'long' }).format(d);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Brussels', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map(x => [x.type, x.value]));
  return `${jour} à ${parseInt(p.hour, 10)} h${p.minute !== '00' ? ' ' + p.minute : ''}`;
}

export const lienParrainage = (code: string) => `${SITE_URL}?ref=${encodeURIComponent(code)}`;
