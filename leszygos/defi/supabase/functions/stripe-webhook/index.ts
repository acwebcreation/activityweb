// stripe-webhook : reçoit les événements Stripe, crée le compte et le joueur (une seule fois),
// puis envoie l'e-mail de bienvenue (Pack Fêtes + lien de connexion + parrainage).
import { json, supabaseServeur, SITE_URL } from '../_shared/http.ts';
import { verifierSignatureStripe, modeLive } from '../_shared/stripe.ts';
import { envoyerBienvenue } from '../_shared/envois.ts';

// deno-lint-ignore no-explicit-any
type Objet = any;

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(req, { erreur: 'Méthode non autorisée' }, 405);
  const corps = await req.text();
  const ok = await verifierSignatureStripe(corps, req.headers.get('stripe-signature'), Deno.env.get('STRIPE_WEBHOOK_SECRET') ?? '');
  if (!ok) return json(req, { erreur: 'Signature invalide' }, 400);

  const evt: Objet = JSON.parse(corps);
  const cs: Objet = evt.data?.object;
  try {
    switch (evt.type) {
      case 'checkout.session.completed':
        if (cs.payment_status === 'paid' || cs.payment_status === 'no_payment_required') await traiterPaiement(evt.id, cs);
        else console.log(JSON.stringify({ evt: 'paiement_en_attente', id: cs.id, statut: cs.payment_status }));
        break;
      case 'checkout.session.async_payment_succeeded':
        await traiterPaiement(evt.id, cs);
        break;
      case 'checkout.session.expired':
        await libererPseudo(cs);
        break;
      default:
        break; // autres événements : ignorés
    }
    return json(req, { recu: true });
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    console.error('stripe-webhook', evt.type, cs?.id, msg);
    // Trace de l'erreur ; Stripe renverra l'événement (réponse 500)
    if (cs?.id) {
      await supabaseServeur().from('paiements').upsert(
        { stripe_session_id: cs.id, stripe_event_id: evt.id, statut: 'erreur', erreur: msg.slice(0, 500), email: cs.customer_details?.email ?? cs.customer_email ?? null, metadata: cs.metadata ?? null },
        { onConflict: 'stripe_session_id', ignoreDuplicates: true },
      );
      await supabaseServeur().from('paiements').update({ erreur: msg.slice(0, 500) }).eq('stripe_session_id', cs.id).is('joueur_id', null);
    }
    return json(req, { erreur: 'Traitement impossible, Stripe réessaiera' }, 500);
  }
});

async function traiterPaiement(eventId: string, cs: Objet) {
  const sb = supabaseServeur();
  const m = cs.metadata ?? {};
  const email = String(m.email || cs.customer_details?.email || cs.customer_email || '').trim().toLowerCase();
  if (!email) throw new Error('E-mail absent de la session Stripe');

  // 1. Compte Supabase Auth (créé avec l'e-mail confirmé, ou retrouvé s'il existe déjà)
  const cree = await sb.auth.admin.createUser({ email, email_confirm: true, user_metadata: { pseudo: m.pseudo } });
  if (cree.error && !/already|exists|registered/i.test(cree.error.message)) throw cree.error;
  // Le lien magique renvoie aussi l'utilisateur : c'est notre façon fiable d'obtenir son id
  const lien = await sb.auth.admin.generateLink({ type: 'magiclink', email, options: { redirectTo: `${SITE_URL}compte.html` } });
  if (lien.error || !lien.data?.user) throw lien.error ?? new Error('Lien magique impossible');
  const userId = lien.data.user.id;

  // 2. Joueur + paiement, en une transaction idempotente
  const { data, error } = await sb.rpc('enregistrer_inscription', {
    p_stripe_session_id: cs.id, p_event_id: eventId, p_payment_intent: typeof cs.payment_intent === 'string' ? cs.payment_intent : null,
    p_montant: cs.amount_total ?? null, p_devise: cs.currency ?? null, p_live: !!cs.livemode,
    p_user_id: userId, p_email: email, p_pseudo: m.pseudo || email.split('@')[0].slice(0, 20), p_pays: m.pays || 'XX',
    p_ville: m.ville || null, p_consent_emails: m.consent_emails === 'oui', p_ref: m.ref || null,
    p_cgv_le: m.cgv_le || new Date().toISOString(), p_renonciation_le: m.renonciation_le || new Date().toISOString(),
    p_metadata: m,
  });
  if (error) throw error;
  const r = Array.isArray(data) ? data[0] : data;
  console.log(JSON.stringify({ evt: 'paiement_traite', id: cs.id, joueur: r?.joueur_id, deja: r?.deja, doublon: r?.doublon, live: modeLive() }));
  if (!r || r.deja || r.doublon || !r.email_id) return; // rien de plus à faire (événement rejoué ou doublon)

  // 3. E-mail de bienvenue (un échec n'annule jamais le paiement)
  await envoyerBienvenue(r.joueur_id, r.email_id, lien.data.properties?.action_link ?? null);
}

async function libererPseudo(cs: Objet) {
  const m = cs.metadata ?? {};
  if (!m.pseudo || !m.session_defi || !m.email) return;
  await supabaseServeur().from('reservations_pseudo').delete()
    .eq('session_id', Number(m.session_defi)).eq('pseudo_cle', String(m.pseudo).toLowerCase()).eq('email', String(m.email).toLowerCase());
}
