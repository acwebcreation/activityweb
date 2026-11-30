# Supabase – Le Défi Impossible des Zygos

## Base de données (SQL Editor, dans cet ordre)
1. `schema.sql` : tables, vues publiques, RLS, temps réel (jour 1)
2. `migrations/002_jour2_inscription_paiement.sql` : paiements, réservations de pseudo, journal des e-mails, `sessions.pack_path`, consentements, bucket `packs`

Les deux scripts peuvent être relancés sans casse.

## Edge Functions (`functions/`)
Toutes sont déployées avec « Verify JWT » **désactivé** : les nouvelles clés `sb_publishable_…` ne sont pas des JWT,
et chaque fonction vérifie elle-même ce qu'il faut (signature Stripe, ou utilisateur connecté).

| Fonction | Appelée par | Rôle |
|---|---|---|
| `create-checkout` | inscription.html | vérifie le formulaire, réserve le pseudo 31 min, crée la session Stripe Checkout |
| `stripe-webhook` | Stripe | signature vérifiée, crée compte + joueur (idempotent), envoie l'e-mail de bienvenue |
| `get-order` | merci.html | renvoie pseudo, session, lien du pack, parrainage, seulement si le paiement est confirmé |
| `get-pack` | compte.html | nouveau lien signé (1 h) vers le pack, pour le joueur connecté |
| `save-vitrine` | compte.html | enregistre la vitrine du joueur connecté, remise « en attente » |

Code partagé : `functions/_shared/` (http, validation, stripe, email). Tests : `deno test functions/tests/`.

## Secrets (Edge Functions > Secrets)
| Nom | Valeur |
|---|---|
| `STRIPE_SECRET_KEY` | `sk_test_…` (puis `sk_live_…` vendredi) |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…` du point de terminaison webhook |
| `STRIPE_PRICE_ID` | `price_…` du produit à 10 € |
| `BREVO_API_KEY` | clé API Brevo (`xkeysib-…`) |

La clé secret Supabase est fournie automatiquement aux fonctions (`SUPABASE_SECRET_KEYS`) : rien à copier.

## E-mails
- Bienvenue : `functions/_shared/email.ts` (envoyé par l'API Brevo, expéditeur `Les Zygos <defi@activityweb.be>`)
- Lien de connexion : `emails/lien-magique.html` (modèle « Magic Link » de Supabase Auth)
- En cas d'échec d'envoi : ligne `emails_envois` en statut `erreur` (renvoi depuis l'admin, à venir)
