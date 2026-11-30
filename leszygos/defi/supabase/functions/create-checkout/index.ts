// create-checkout : vérifie le formulaire d'inscription, réserve le pseudo 30 min,
// puis crée la page de paiement Stripe Checkout (10 €).
import { avantPropos, json, lireJson, supabaseServeur, SITE_URL } from '../_shared/http.ts';
import { stripe, modeLive } from '../_shared/stripe.ts';
import { nettoyerPseudo, nettoyerTexte, pseudoValide, emailValide, longueur, CODE_PARRAINAGE_RE } from '../_shared/validation.ts';

const MESSAGES_PSEUDO: Record<string, string> = {
  pris: 'Ce pseudo est déjà pris. Essaie une variante (ajoute ta ville, un chiffre…).',
  invalide: 'Ton pseudo doit faire entre 3 et 20 caractères (lettres, chiffres, espace, tiret, point, apostrophe).',
  interdit: 'Ce pseudo est réservé. Choisis-en un autre.',
  ferme: 'Les inscriptions sont fermées pour le moment.',
};

Deno.serve(async (req) => {
  const pre = avantPropos(req); if (pre) return pre;
  const f = await lireJson(req);
  if (!f) return json(req, { erreur: 'Formulaire illisible.' }, 400);

  // 1. Vérification des champs
  const pseudo = nettoyerPseudo(f.pseudo);
  const pays = String(f.pays ?? '').toUpperCase().trim();
  const ville = nettoyerTexte(f.ville);
  const email = String(f.email ?? '').trim().toLowerCase();
  const refBrut = String(f.ref ?? '').trim().toUpperCase();
  const ref = CODE_PARRAINAGE_RE.test(refBrut) ? refBrut : '';
  const consentEmails = f.emails === true;

  const ep = pseudoValide(pseudo);
  if (ep) return json(req, { erreur: ep, champ: 'pseudo' }, 400);
  if (!/^[A-Z]{2}$/.test(pays)) return json(req, { erreur: 'Choisis ton pays.', champ: 'pays' }, 400);
  if (!ville || longueur(ville) > 60) return json(req, { erreur: 'Indique ta ville (60 caractères maximum).', champ: 'ville' }, 400);
  if (!emailValide(email)) return json(req, { erreur: 'Cette adresse e-mail ne semble pas valide.', champ: 'email' }, 400);
  if (f.cgv !== true) return json(req, { erreur: 'Tu dois accepter le règlement et les CGV.', champ: 'cgv' }, 400);
  if (f.renonciation !== true) return json(req, { erreur: 'Coche la case de livraison immédiate du Pack Fêtes pour continuer.', champ: 'renonciation' }, 400);

  const sb = supabaseServeur();
  try {
    // 2. Session d'inscription et pays
    const { data: sessionId, error: e1 } = await sb.rpc('session_inscription');
    if (e1) throw e1;
    if (!sessionId) return json(req, { erreur: MESSAGES_PSEUDO.ferme }, 409);
    const { data: session } = await sb.from('sessions').select('id, nom, debut').eq('id', sessionId).single();
    const { data: paysLigne } = await sb.from('pays').select('code').eq('code', pays).eq('actif', true).maybeSingle();
    if (!paysLigne) return json(req, { erreur: 'Choisis ton pays dans la liste.', champ: 'pays' }, 400);

    // 3. Déjà inscrit à cette session avec cet e-mail ?
    const { data: deja } = await sb.from('joueurs').select('id').eq('session_id', sessionId).eq('email', email).eq('statut_paiement', 'paye').limit(1);
    if (deja && deja.length) {
      return json(req, { erreur: `Cette adresse e-mail est déjà inscrite à la ${session!.nom.toLowerCase()}. Connecte-toi à ton espace pour retrouver ton pack.`, champ: 'email', compte: true }, 409);
    }

    // 4. Pseudo libre puis réservé 31 minutes (le lien Stripe expire après 30 min)
    const { data: dispo, error: e2 } = await sb.rpc('pseudo_disponible', { p_pseudo: pseudo, p_email: email });
    if (e2) throw e2;
    if (dispo !== 'libre') return json(req, { erreur: MESSAGES_PSEUDO[dispo as string] ?? MESSAGES_PSEUDO.pris, champ: 'pseudo' }, 409);
    const { data: reserve, error: e3 } = await sb.rpc('reserver_pseudo', { p_session: sessionId, p_pseudo: pseudo, p_email: email, p_minutes: 31 });
    if (e3) throw e3;
    if (!reserve) return json(req, { erreur: MESSAGES_PSEUDO.pris, champ: 'pseudo' }, 409);

    // 5. Page de paiement Stripe
    const maintenant = new Date().toISOString();
    const metadata = {
      pseudo, pays, ville, email,
      consent_emails: consentEmails ? 'oui' : 'non',
      ref,
      session_defi: String(sessionId),
      cgv_le: maintenant,
      renonciation_le: maintenant,
    };
    const prix = Deno.env.get('STRIPE_PRICE_ID');
    const checkout = await stripe('checkout/sessions', {
      mode: 'payment',
      locale: 'fr',
      submit_type: 'pay',
      customer_email: email,
      line_items: [prix
        ? { price: prix, quantity: 1 }
        : { quantity: 1, price_data: { currency: 'eur', unit_amount: 1000, product_data: { name: 'Le Défi Impossible des Zygos' } } }],
      success_url: `${SITE_URL}merci.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${SITE_URL}inscription.html?annule=1`,
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60 + 60,
      metadata,
      payment_intent_data: {
        description: `Le Défi Impossible des Zygos – ${session!.nom} – ${pseudo}`,
        metadata: { pseudo, pays, session_defi: String(sessionId) },
      },
      custom_text: {
        submit: { message: 'Régime particulier de franchise des petites entreprises — TVA non applicable. Le Pack Fêtes (PDF) est livré immédiatement après le paiement : tu as renoncé à ton droit de rétractation pour ce contenu numérique.' },
      },
    });

    console.log(JSON.stringify({ evt: 'checkout_cree', id: checkout.id, live: modeLive(), moyens: checkout.payment_method_types, session: sessionId }));
    return json(req, { url: checkout.url });
  } catch (e) {
    console.error('create-checkout', (e as Error).message);
    return json(req, { erreur: 'Le paiement est momentanément indisponible. Réessaie dans un instant.' }, 502);
  }
});
