// Tests unitaires : deno test supabase/functions/tests/
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert@1';
import { verifierLienVitrine, verifierAccroche, pseudoValide, emailValide, nettoyerPseudo, longueur } from '../_shared/validation.ts';
import { verifierSignatureStripe, encoderFormulaire } from '../_shared/stripe.ts';
import { emailBienvenue } from '../_shared/email.ts';

Deno.test('pseudo', () => {
  assertEquals(pseudoValide('Zoé la Belge'), null);
  assertEquals(pseudoValide("N'Golo-225"), null);
  assert(pseudoValide('ab'));
  assert(pseudoValide('a'.repeat(21)));
  assert(pseudoValide('😀😀😀'));
  assert(pseudoValide('<script>'));
  assert(pseudoValide('LeVraiZygo'));
  assertEquals(nettoyerPseudo('  Koffi   225 '), 'Koffi 225');
});

Deno.test('e-mail', () => {
  assert(emailValide('alex@test.be'));
  assertFalse(emailValide('alex@test'));
  assertFalse(emailValide('alex test@x.be'));
});

Deno.test('lien de vitrine', () => {
  assert(verifierLienVitrine('https://www.monsite.be/page?x=1').ok);
  assert(verifierLienVitrine('https://youtube.com/@LesZygos').ok);
  for (const mauvais of ['http://monsite.be', 'https://bit.ly/abc', 'https://www.bit.ly/abc', 'https://sub.tinyurl.com/x', 'https://t.co/x',
    'javascript:alert(1)', 'https://192.168.1.1/', 'https://localhost/', 'https://user:pw@site.be', 'https://site.be:8443/', 'monsite.be', '']) {
    assertFalse(verifierLienVitrine(mauvais).ok, mauvais);
  }
});

Deno.test('accroche', () => {
  assert(verifierAccroche('Mes recettes de thieb 🍲').ok);
  assertFalse(verifierAccroche('   ').ok);
  assertFalse(verifierAccroche('x'.repeat(81)).ok);
  assert(verifierAccroche('é'.repeat(80)).ok);
  assertEquals(longueur('🍲🍲'), 2); // un emoji = 1 caractère, comme en SQL
  const r = verifierAccroche('Bonjour\u200B\u2028 le   monde');
  assert(r.ok && r.texte === 'Bonjour le monde');
});

Deno.test('signature Stripe : valide, falsifiée, trop vieille', async () => {
  const secret = 'whsec_test123', corps = '{"id":"evt_1"}', t = Math.floor(Date.now() / 1000);
  const cle = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', cle, new TextEncoder().encode(`${t}.${corps}`)))].map(b => b.toString(16).padStart(2, '0')).join('');
  assert(await verifierSignatureStripe(corps, `t=${t},v1=${sig}`, secret));
  assert(await verifierSignatureStripe(corps, `t=${t},v1=deadbeef,v1=${sig}`, secret)); // plusieurs signatures (rotation)
  assertFalse(await verifierSignatureStripe(corps + ' ', `t=${t},v1=${sig}`, secret));
  assertFalse(await verifierSignatureStripe(corps, `t=${t},v1=${sig}`, 'whsec_autre'));
  assertFalse(await verifierSignatureStripe(corps, `t=${t},v1=${sig}`, secret, 300, (t + 600) * 1000));
  assertFalse(await verifierSignatureStripe(corps, null, secret));
});

Deno.test('encodage Stripe', () => {
  const s = encoderFormulaire({ mode: 'payment', line_items: [{ price: 'price_1', quantity: 1 }], metadata: { pseudo: 'Zoé & co' }, vide: undefined }).join('&');
  assertEquals(decodeURIComponent(s), 'mode=payment&line_items[0][price]=price_1&line_items[0][quantity]=1&metadata[pseudo]=Zoé & co');
});

Deno.test('e-mail de bienvenue : contenu et échappement', () => {
  const m = emailBienvenue({ pseudo: '<b>Zoé</b>', paysNom: "Côte d'Ivoire", drapeau: '🇨🇮', sessionNom: 'Session 1', departTexte: 'lundi 14 décembre à 12 h',
    lienPack: 'https://x.supabase.co/storage/v1/object/sign/packs/a.pdf?token=abc&download=Pack.pdf', lienConnexion: 'https://x.supabase.co/auth/v1/verify?token=t',
    lienCompte: 'https://www.activityweb.be/leszygos/defi/compte.html', lienParrainage: 'https://www.activityweb.be/leszygos/defi/?ref=ABCD2345' });
  assertEquals(m.sujet, '🎁 Ton Pack Fêtes est là (et ton pays te remercie)');
  assertFalse(m.html.includes('<b>Zoé</b>'));
  assert(m.html.includes('&lt;b&gt;Zoé&lt;/b&gt;'));
  assert(m.html.includes('token=abc&amp;download'));
  assert(m.html.includes('#FF7A1A') && m.html.includes('TVA non applicable') && m.html.includes('?ref=ABCD2345'));
  assert(m.texte.includes('lundi 14 décembre à 12 h'));
});

Deno.test('e-mails : pack déposé, pack annoncé, refus de vitrine', async () => {
  const { emailBienvenue, emailVitrineRefusee, emailPack } = await import('../_shared/email.ts');
  const base = { pseudo: 'Zoé <b>', paysNom: 'Belgique', drapeau: '🇧🇪', sessionNom: 'Session 1', departTexte: 'lundi 14 décembre à 12 h',
    lienConnexion: 'https://x/c', lienCompte: 'https://x/compte', lienParrainage: 'https://x/?ref=AB12CD' };
  const s1 = emailBienvenue({ ...base, lienPack: 'https://x/pack.pdf', packNom: 'Pack Fêtes', packDescription: 'Une soirée de jeux' });
  if (s1.sujet !== '🎁 Ton Pack Fêtes est là (et ton pays te remercie)') throw new Error('sujet session 1 : ' + s1.sujet);
  if (!s1.html.includes('PDF de 144 pages') || !s1.html.includes('https://x/pack.pdf') || s1.html.includes('<b>,')) throw new Error('html session 1');
  if (s1.html.includes('Zoé <b>')) throw new Error('pseudo non échappé');
  const s2 = emailBienvenue({ ...base, sessionNom: 'Session 2', lienPack: null, packNom: 'Pack Nouvel An', packAnnonce: 'Ton Pack Nouvel An arrive le 21 décembre.' });
  if (!s2.sujet.startsWith('🎉 Bienvenue') || !s2.html.includes('arrive le 21 décembre') || s2.html.includes('Télécharger mon')) throw new Error('session 2');
  if (!s2.texte.includes('arrive le 21 décembre')) throw new Error('texte session 2');
  const r = emailVitrineRefusee({ pseudo: 'Zoé', motif: 'Lien cassé', lienCompte: 'https://x/compte' });
  if (!r.html.includes('Lien cassé') || !r.html.includes('remboursement') || !r.texte.includes('rembours')) throw new Error('refus');
  const p = emailPack({ pseudo: 'Zoé', packNom: 'Pack Nouvel An', lienPack: 'https://x/p.pdf', lienCompte: 'https://x/compte' });
  if (!p.sujet.includes('Pack Nouvel An') || !p.html.includes('https://x/p.pdf')) throw new Error('pack');
});
