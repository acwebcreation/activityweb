/* Inscription : vérification du pseudo en direct, puis redirection vers Stripe Checkout. */
(function () {
  const D = window.Defi, sb = D.sb, $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const CLE_BROUILLON = 'defiZygos.brouillon';
  let pseudoStatut = null, tPseudo = 0, numeroVerif = 0, envoi = false;

  if (params.has('annule')) $('annule').hidden = false;
  if (D.codeParrainage()) $('parraine').hidden = false;

  /* ---------- Brouillon (pour ne rien perdre après une annulation) ---------- */
  const brouillon = D.stockage.lire(CLE_BROUILLON) || {};
  ['pseudo', 'ville', 'email'].forEach(k => { if (brouillon[k]) $(k).value = brouillon[k]; });
  if (brouillon.emails) $('emails').checked = true;
  function sauver() {
    D.stockage.ecrire(CLE_BROUILLON, { pseudo: $('pseudo').value, pays: $('pays').value, ville: $('ville').value, email: $('email').value, emails: $('emails').checked });
  }
  ['pseudo', 'pays', 'ville', 'email', 'emails'].forEach(k => $(k).addEventListener('change', sauver));

  /* ---------- Pays et session ---------- */
  (async function init() {
    const pays = await D.chargerPays();
    const sel = $('pays');
    pays.forEach(p => sel.append(D.el('option', { value: p.code, text: `${p.drapeau} ${p.nom}` })));
    const choisi = brouillon.pays || D.stockage.lire('defiZygos.pays');
    if (choisi && pays.some(p => p.code === choisi)) sel.value = choisi;

    const sessions = await D.chargerSessions();
    const s = D.sessionInscription(sessions);
    if (!s) { $('ferme').hidden = false; $('payer').disabled = true; return; }
    const sp = $('session'); sp.innerHTML = '';
    sp.append('Tu joueras la ', D.el('b', { text: s.nom.toLowerCase() }), ` : départ le ${D.formatJourHeure(s.debut)} (heure de Bruxelles).`);
    if ($('pseudo').value) verifierPseudo();
  })();

  /* ---------- Messages par champ ---------- */
  function etat(champ, texte, type) {
    const e = $(champ + '-etat'); if (e) { e.textContent = texte || ''; e.className = 'etat ' + (type || ''); }
    const c = $('c-' + champ); if (c) c.classList.toggle('erreur', type === 'ko');
  }

  /* ---------- Pseudo vérifié en direct ---------- */
  const MSG = {
    libre: ['✓ Ce pseudo est libre !', 'ok'],
    pris: ['Ce pseudo est déjà pris. Essaie une variante (ta ville, un chiffre…).', 'ko'],
    invalide: ['3 à 20 caractères : lettres, chiffres, espace, tiret, point, apostrophe.', 'ko'],
    interdit: ['Ce pseudo est réservé. Choisis-en un autre.', 'ko'],
    ferme: ['Les inscriptions sont fermées pour le moment.', 'ko']
  };
  function verifLocale(p) {
    if (!p) return null;
    if (!D.regles.pseudo.test(p)) return 'invalide';
    if (D.regles.pseudoInterdit.test(p)) return 'interdit';
    return 'ok';
  }
  async function verifierPseudo() {
    const p = D.nettoyer($('pseudo').value);
    const local = verifLocale(p);
    if (!local) { pseudoStatut = null; return etat('pseudo', ''); }
    if (local !== 'ok') { pseudoStatut = local; return etat('pseudo', ...MSG[local]); }
    if (!sb) { pseudoStatut = 'libre'; return etat('pseudo', ''); }
    etat('pseudo', 'Vérification…', 'attente');
    const n = ++numeroVerif;
    const email = $('email').value.trim().toLowerCase();
    const { data, error } = await sb.rpc('pseudo_disponible', { p_pseudo: p, p_email: D.regles.email.test(email) ? email : null });
    if (n !== numeroVerif) return; // une frappe plus récente a pris le relais
    if (error) { pseudoStatut = null; return etat('pseudo', ''); }
    pseudoStatut = data;
    etat('pseudo', ...(MSG[data] || MSG.pris));
  }
  $('pseudo').addEventListener('input', () => { pseudoStatut = null; clearTimeout(tPseudo); tPseudo = setTimeout(verifierPseudo, 450); });
  $('email').addEventListener('change', () => { if (pseudoStatut === 'pris') verifierPseudo(); });

  /* ---------- Envoi ---------- */
  function verifierTout() {
    const erreurs = [];
    const pseudo = D.nettoyer($('pseudo').value);
    const l = verifLocale(pseudo);
    if (!l) { etat('pseudo', 'Choisis ton pseudo.', 'ko'); erreurs.push('pseudo'); }
    else if (l !== 'ok') { etat('pseudo', ...MSG[l]); erreurs.push('pseudo'); }
    else if (pseudoStatut === 'pris') { etat('pseudo', ...MSG.pris); erreurs.push('pseudo'); }
    if (!$('pays').value) { etat('pays', 'Choisis ton pays.', 'ko'); erreurs.push('pays'); } else etat('pays', '');
    const ville = D.nettoyer($('ville').value);
    if (!ville) { etat('ville', 'Indique ta ville.', 'ko'); erreurs.push('ville'); } else etat('ville', '');
    const email = $('email').value.trim();
    if (!D.regles.email.test(email)) { etat('email', 'Cette adresse e-mail ne semble pas valide.', 'ko'); erreurs.push('email'); } else etat('email', '');
    ['cgv', 'renonciation'].forEach(k => {
      const ok = $(k).checked; $('c-' + k).classList.toggle('erreur', !ok); if (!ok) erreurs.push(k);
    });
    return erreurs;
  }
  ['cgv', 'renonciation'].forEach(k => $(k).addEventListener('change', () => $('c-' + k).classList.toggle('erreur', !$(k).checked)));
  // Dès qu'on corrige un champ, son message d'erreur disparaît
  ['pays', 'ville', 'email'].forEach(k => $(k).addEventListener('input', () => { if ($('c-' + k).classList.contains('erreur')) etat(k, ''); }));

  $('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (envoi) return;
    $('erreur').textContent = '';
    const erreurs = verifierTout();
    if (erreurs.length) {
      $('erreur').textContent = erreurs.some(e => e === 'cgv' || e === 'renonciation') && erreurs.length <= 2 && !erreurs.some(e => !['cgv', 'renonciation'].includes(e))
        ? 'Coche les deux cases obligatoires pour continuer.' : 'Vérifie les champs en rouge.';
      const premier = $(erreurs[0]); if (premier) premier.focus({ preventScroll: false });
      return;
    }
    sauver();
    envoi = true;
    const bouton = $('payer'); bouton.disabled = true; bouton.textContent = 'Redirection vers le paiement sécurisé…';
    const r = await D.appeler('create-checkout', {
      pseudo: D.nettoyer($('pseudo').value), pays: $('pays').value, ville: D.nettoyer($('ville').value),
      email: $('email').value.trim().toLowerCase(), cgv: $('cgv').checked, renonciation: $('renonciation').checked,
      emails: $('emails').checked, ref: D.codeParrainage()
    });
    if (r.ok && r.data && r.data.url && /^https:\/\/checkout\.stripe\.com\//.test(r.data.url)) {
      location.href = r.data.url;
      return;
    }
    envoi = false; bouton.disabled = false; bouton.textContent = 'Payer 10 € et recevoir mon Pack Fêtes';
    const d = r.data || {};
    if (d.champ && $(d.champ)) {
      if (['cgv', 'renonciation'].includes(d.champ)) $('c-' + d.champ).classList.add('erreur'); else etat(d.champ, d.erreur, 'ko');
      $(d.champ).focus();
    }
    const e = $('erreur'); e.textContent = d.erreur || 'Oups, une erreur est survenue. Réessaie.';
    if (d.compte) { e.append(' '); e.append(D.el('a', { href: 'compte.html', text: 'Aller à mon espace →', style: 'color:var(--orange)' })); }
  });
})();
