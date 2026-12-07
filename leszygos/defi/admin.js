/* Admin du Défi : rien n'est affiché tant que le serveur n'a pas confirmé le rôle admin.
   Toutes les lectures et actions passent par l'Edge Function « admin » (rôle vérifié à chaque appel). */
(function () {
  const D = window.Defi, sb = D.sb, $ = id => document.getElementById(id), el = D.el;
  const SECTIONS = ['chargement', 'connexion', 'refuse', 'admin'];
  let sessionsCache = [];

  function montrer(id) { SECTIONS.forEach(s => { $(s).hidden = s !== id; }); }
  function etat(n, texte, type) { n.textContent = texte || ''; n.className = 'etat ' + (type || ''); }
  const date = s => s ? new Intl.DateTimeFormat('fr-BE', { timeZone: 'Europe/Brussels', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(s)) : '—';
  async function admin(action, extra) {
    const r = await D.appeler('admin', Object.assign({ action }, extra || {}));
    if (r.status === 401 || r.status === 403) { montrer(r.status === 403 ? 'refuse' : 'connexion'); throw new Error('acces'); }
    return r;
  }
  async function action(bouton, nom, extra, okMsg) {
    bouton.disabled = true;
    try {
      const r = await admin(nom, extra);
      if (!r.ok) { alert((r.data && r.data.erreur) || 'Erreur.'); return null; }
      if (okMsg) D.toast(okMsg);
      return r.data;
    } catch (e) { return null; } finally { bouton.disabled = false; }
  }

  /* ---------------- Connexion ---------------- */
  if (!sb) { montrer('connexion'); return; }
  $('form-connexion').addEventListener('submit', async ev => {
    ev.preventDefault();
    const email = $('email').value.trim().toLowerCase();
    if (!D.regles.email.test(email)) return etat($('connexion-etat'), 'E-mail invalide.', 'ko');
    $('envoyer-lien').disabled = true;
    await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname, shouldCreateUser: false } });
    $('envoyer-lien').disabled = false;
    etat($('connexion-etat'), 'Si ce compte existe, un lien vient de partir. Ouvre-le dans ce navigateur.', 'ok');
  });
  $('deconnexion').addEventListener('click', async () => { await sb.auth.signOut(); location.replace(location.pathname); });

  let pret = false;
  async function verifier(session) {
    if (!session) { montrer('connexion'); return; }
    if (pret) return;
    $('deconnexion').hidden = false;
    try {
      const r = await admin('moi');
      if (!r.ok || !r.data.admin) { montrer('refuse'); return; }
    } catch (e) { return; }
    pret = true;
    montrer('admin');
    chargerVitrines();
  }
  sb.auth.onAuthStateChange((evt, session) => { if (evt === 'SIGNED_OUT') { pret = false; montrer('connexion'); } else if (session) setTimeout(() => verifier(session), 0); });
  sb.auth.getSession().then(({ data }) => verifier(data.session));

  /* ---------------- Onglets ---------------- */
  const charges = {};
  document.querySelectorAll('[data-onglet]').forEach(b => b.addEventListener('click', () => {
    const o = b.dataset.onglet;
    document.querySelectorAll('[data-onglet]').forEach(x => x.setAttribute('aria-selected', String(x === b)));
    document.querySelectorAll('[data-panneau]').forEach(p => { p.hidden = p.dataset.panneau !== o; });
    if (o === 'joueurs' && !charges.joueurs) { charges.joueurs = 1; chargerJoueurs(); chargerEmails(); }
    if (o === 'stats') chargerStats();
    if (o === 'sessions') { chargerSessions(); chargerJournal(); chargerTaches(); }
    if (o === 'parties') chargerParties();
  }));

  /* ---------------- Vitrines ---------------- */
  const TLD_SUSPECTS = ['xyz', 'top', 'click', 'icu', 'buzz', 'rest', 'loan', 'win', 'bid', 'tk', 'ml', 'ga', 'cf', 'gq', 'work', 'fit', 'cam', 'monster', 'sbs', 'cfd', 'quest', 'zip', 'mov', 'cyou', 'bond'];
  const MOTS_SUSPECTS = ['casino', 'bet', 'pari', 'poker', 'slot', 'roulette', 'jackpot', 'gambl', 'crypto', 'bitcoin', 'btc', 'forex', 'trading', 'invest', 'nft', 'airdrop', 'wallet',
    'porn', 'xxx', 'sex', 'escort', 'onlyfans', 'viagra', 'cbd', 'loan', 'pret-rapide', 'credit', 'gagner-argent', 'argent-facile'];
  function alertesLien(lien, accroche) {
    const a = [];
    let u; try { u = new URL(lien); } catch (e) { return ['Lien illisible']; }
    const h = u.hostname.toLowerCase().replace(/^www\./, '');
    if ((D.regles.raccourcisseurs || []).some(r => h === r || h.endsWith('.' + r))) a.push('Raccourcisseur');
    const tld = h.split('.').pop();
    if (TLD_SUSPECTS.includes(tld)) a.push('Domaine .' + tld);
    if (h.includes('xn--')) a.push('Domaine en caractères spéciaux');
    if (h.split('.').length > 4) a.push('Beaucoup de sous-domaines');
    const texte = (h + ' ' + u.pathname + ' ' + u.search + ' ' + (accroche || '')).toLowerCase();
    MOTS_SUSPECTS.forEach(m => { if (new RegExp('(^|[^a-z])' + m.replace('-', '[- ]?'), 'i').test(texte)) a.push('« ' + m + ' »'); });
    if (/[?&](ref|aff|affiliate|utm_source|click_?id)=/i.test(u.search)) a.push('Lien affilié / pisteur');
    return a;
  }
  const MOTIFS = [['interdit', 'Contenu interdit'], ['casse', 'Lien cassé'], ['redirige', 'Lien raccourci ou redirigé'], ['vide', 'Site vide'], ['autre', 'Autre (texte libre)']];

  async function chargerVitrines() {
    const statut = $('filtre-vitrines').value;
    const box = $('liste-vitrines'); box.innerHTML = '<p class="muted">Chargement…</p>';
    let r; try { r = await admin('vitrines', { statut }); } catch (e) { return; }
    if (!r.ok) { box.textContent = r.data.erreur || 'Erreur.'; return; }
    const n = r.data.en_attente;
    const c = $('compteur-vitrines'); c.textContent = n; c.classList.toggle('zero', !n);
    box.innerHTML = '';
    if (!r.data.vitrines.length) { box.append(el('p', { class: 'vide', text: statut === 'en_attente' ? '🎉 Aucune vitrine en attente.' : 'Aucune vitrine.' })); return; }
    r.data.vitrines.forEach(v => box.append(carteVitrine(v, statut)));
  }
  function carteVitrine(v, statut) {
    const j = v.joueur || {};
    const al = alertesLien(v.lien, v.accroche);
    const div = el('div', { class: 'item' + (al.length ? ' suspect' : '') });
    div.append(
      el('div', { class: 'tete' },
        el('b', { text: `${j.pays ? j.pays.drapeau : ''} ${j.pseudo || '?'}` }),
        el('span', { class: 'petit muted', text: `${j.pays ? j.pays.nom : ''}${j.ville ? ' · ' + j.ville : ''} · Session ${j.session_id} · ${date(v.maj_le)}` })),
      el('a', { class: 'lien', href: D.lienSur(v.lien) || '#', target: '_blank', rel: 'noopener noreferrer nofollow', text: v.lien + ' ↗' }),
      al.length ? el('div', { class: 'alertes' }, al.map(t => el('span', { text: '⚠️ ' + t }))) : null,
      el('div', { class: 'accroche', text: v.accroche }),
      statut === 'refusee' && v.motif_refus ? el('p', { class: 'petit', text: 'Motif : ' + v.motif_refus }) : null);
    const actions = el('div', { class: 'actions' });
    const valider = el('button', { class: 'btn btn-ok btn-petit', text: '✓ Valider' });
    const refuser = el('button', { class: 'btn btn-ko btn-petit', text: '✗ Refuser…' });
    if (statut !== 'validee') actions.append(valider);
    if (statut !== 'refusee') actions.append(refuser);
    div.append(actions);
    valider.addEventListener('click', async () => {
      if (await action(valider, 'vitrine_valider', { id: v.id }, 'Vitrine validée ✓')) chargerVitrines();
    });
    refuser.addEventListener('click', () => {
      if (div.querySelector('.refus')) return;
      const sel = el('select', null, el('option', { value: '', text: 'Choisis un motif…' }), MOTIFS.map(([k, t]) => el('option', { value: k, text: t })));
      const txt = el('textarea', { placeholder: 'Explique au joueur ce qui ne va pas (il le recevra par e-mail)', maxlength: '300', hidden: true });
      const ok = el('button', { class: 'btn btn-ko btn-petit', text: 'Refuser et prévenir le joueur par e-mail' });
      sel.addEventListener('change', () => { txt.hidden = sel.value !== 'autre'; });
      ok.addEventListener('click', async () => {
        if (!sel.value) return alert('Choisis un motif.');
        if (sel.value === 'autre' && !txt.value.trim()) return alert('Écris le motif.');
        const d = await action(ok, 'vitrine_refuser', { id: v.id, motif: sel.value, texte: txt.value });
        if (d) { D.toast(d.email_envoye ? 'Refusée, e-mail envoyé ✓' : 'Refusée, mais l\'e-mail a échoué (voir Joueurs > E-mails en échec)'); chargerVitrines(); }
      });
      div.append(el('div', { class: 'refus' }, sel, txt, ok));
    });
    return div;
  }
  $('filtre-vitrines').addEventListener('change', chargerVitrines);
  $('rafraichir-vitrines').addEventListener('click', chargerVitrines);

  /* ---------------- Joueurs ---------------- */
  let tRech;
  $('recherche').addEventListener('input', () => { clearTimeout(tRech); tRech = setTimeout(chargerJoueurs, 350); });
  async function chargerJoueurs() {
    const box = $('liste-joueurs');
    let r; try { r = await admin('joueurs', { recherche: $('recherche').value.trim() }); } catch (e) { return; }
    if (!r.ok) { box.textContent = r.data.erreur || 'Erreur.'; return; }
    const liste = r.data.joueurs || [];
    $('nb-joueurs').textContent = `${liste.length} joueur${liste.length > 1 ? 's' : ''}${liste.length >= 100 ? ' (100 premiers, affine la recherche)' : ''}`;
    box.innerHTML = '';
    if (!liste.length) box.append(el('p', { class: 'vide', text: 'Aucun joueur.' }));
    liste.forEach(j => box.append(ligneJoueur(j)));
  }
  function ligneJoueur(j) {
    const div = el('div', { class: 'item ligne-joueur' });
    const st = { paye: 'Payé', rembourse: 'Remboursé', en_attente: 'En attente' }[j.statut_paiement] || j.statut_paiement;
    div.append(
      el('div', { class: 'tete' },
        el('b', { text: `${j.drapeau || ''} ${j.pseudo}` }),
        el('span', null, el('span', { class: 'statut s-' + j.statut_paiement, text: st }), ' ', el('span', { class: 'petit muted', text: `Session ${j.session_id} · ${date(j.paye_le || j.cree_le)}` }))),
      el('p', { class: 'petit' }, el('span', { text: j.email }), el('span', { class: 'muted', text: ` · ${j.ville || 'ville ?'} · ${j.pays_code}` })),
      el('p', { class: 'petit muted', text: `Parrain : ${j.parrain || '—'} · Filleuls : ${j.filleuls} · Vitrine : ${j.vitrine_statut || 'aucune'} · Pack : ${j.pack_envoye_le ? 'envoyé' : 'non envoyé'}${j.au_generique ? '' : ' · 🚫 masqué du générique'}` }));
    const a = el('div', { class: 'actions' });
    const bBienv = el('button', { class: 'btn btn-contour btn-petit', text: '✉️ Renvoyer la bienvenue' });
    const bPseudo = el('button', { class: 'btn btn-contour btn-petit', text: '✏️ Pseudo' });
    const bGen = el('button', { class: 'btn btn-contour btn-petit', text: j.au_generique ? '🚫 Masquer du générique' : '✓ Remettre au générique' });
    const bRemb = j.statut_paiement === 'paye'
      ? el('button', { class: 'btn btn-ko btn-petit', text: '💸 Marquer remboursé' })
      : el('button', { class: 'btn btn-contour btn-petit', text: '↩︎ Réactiver (payé)' });
    if (j.statut_paiement === 'paye') a.append(bBienv);
    a.append(bPseudo, bGen, bRemb);
    div.append(a);
    bBienv.addEventListener('click', async () => {
      if (!confirm(`Renvoyer l'e-mail de bienvenue à ${j.email} (nouveau lien du pack et de connexion) ?`)) return;
      if (await action(bBienv, 'joueur_bienvenue', { joueur_id: j.id }, 'E-mail renvoyé ✓')) chargerEmails();
    });
    bPseudo.addEventListener('click', async () => {
      const p = prompt(`Nouveau pseudo pour « ${j.pseudo} » :`, j.pseudo);
      if (!p || p.trim() === j.pseudo) return;
      if (await action(bPseudo, 'joueur_pseudo', { joueur_id: j.id, pseudo: p.trim() }, 'Pseudo modifié ✓')) chargerJoueurs();
    });
    bGen.addEventListener('click', async () => {
      if (await action(bGen, 'joueur_generique', { joueur_id: j.id, au_generique: !j.au_generique }, 'C\'est noté ✓')) chargerJoueurs();
    });
    bRemb.addEventListener('click', async () => {
      const remb = j.statut_paiement === 'paye';
      if (remb && !confirm(`As-tu bien remboursé ${j.pseudo} dans Stripe ?\n\nIl sortira du classement et son pays perdra ses points.`)) return;
      if (!remb && !confirm(`Remettre ${j.pseudo} en « payé » ?`)) return;
      if (await action(bRemb, remb ? 'joueur_rembourse' : 'joueur_reactiver', { joueur_id: j.id }, remb ? 'Marqué remboursé ✓' : 'Réactivé ✓')) chargerJoueurs();
    });
    return div;
  }
  async function chargerEmails() {
    const box = $('liste-emails');
    let r; try { r = await admin('emails_echec'); } catch (e) { return; }
    box.innerHTML = '';
    const liste = (r.data && r.data.emails) || [];
    if (!liste.length) { box.append(el('p', { class: 'vide', text: '✓ Aucun e-mail en échec.' })); return; }
    const TYPES = { bienvenue: 'Bienvenue', vitrine_refusee: 'Vitrine refusée', pack: 'Pack' };
    liste.forEach(e => {
      const b = el('button', { class: 'btn btn-orange btn-petit', text: 'Renvoyer' });
      b.addEventListener('click', async () => { if (await action(b, 'email_renvoyer', { id: e.id }, 'Renvoyé ✓')) chargerEmails(); });
      box.append(el('div', { class: 'item' },
        el('div', { class: 'tete' }, el('b', { text: `${TYPES[e.type] || e.type} → ${e.joueur ? e.joueur.pseudo : ''}` }), el('span', { class: 'petit muted', text: date(e.cree_le) })),
        el('p', { class: 'petit', text: `${e.destinataire} · ${e.tentatives} tentative(s) · ${e.statut === 'erreur' ? (e.erreur || 'erreur') : 'bloqué en attente'}` }),
        el('div', { class: 'actions' }, b)));
    });
  }

  /* ---------------- Statistiques ---------------- */
  $('stats-session').addEventListener('change', chargerStats);
  async function chargerStats() {
    if (!sessionsCache.length) {
      const rs = await admin('sessions').catch(() => null);
      if (rs && rs.ok) { sessionsCache = rs.data.sessions; const sel = $('stats-session'); sessionsCache.forEach(s => sel.append(el('option', { value: s.id, text: s.nom }))); }
    }
    const v = $('stats-session').value;
    let r; try { r = await admin('stats', v ? { session_id: Number(v) } : {}); } catch (e) { return; }
    if (!r.ok) return;
    const s = r.data.stats;
    const conv = s.essais ? (100 * s.inscrits / s.essais) : null;
    const vit = s.vitrines || {};
    const cases = [
      [D.nombre(s.inscrits), 'inscrits payés'],
      [D.nombre(s.inscrits * 10) + ' €', `chiffre d'affaires brut (${D.nombre(s.ca_centimes / 100)} € encaissés)`],
      [D.nombre(s.essais), 'essais gratuits joués'],
      [conv == null ? '—' : D.pct(conv, 1), 'passage essai → inscription'],
      [D.nombre(s.parraines), `venus par parrainage${s.inscrits ? ' (' + D.pct(100 * s.parraines / s.inscrits) + ')' : ''}`],
      [D.nombre(s.rembourses), 'remboursés'],
      [`${vit.en_attente || 0} / ${vit.validee || 0} / ${vit.refusee || 0}`, 'vitrines attente / validées / refusées'],
      [D.nombre(s.emails_erreur), 'e-mails en échec']
    ];
    const g = $('grille-stats'); g.innerHTML = '';
    cases.forEach(([b, t]) => g.append(el('div', null, el('b', { text: b }), el('span', { text: t }))));
    // Histogramme par jour (jours sans inscription compris)
    const h = $('histo'); h.innerHTML = '';
    const jours = s.par_jour || [];
    if (!jours.length) { h.append(el('p', { class: 'muted petit', text: 'Pas encore d\'inscription.', style: 'margin:auto' })); }
    else {
      const map = Object.fromEntries(jours.map(x => [x.jour, x.n]));
      const d0 = new Date(jours[0].jour + 'T12:00:00Z'), d1 = new Date(jours[jours.length - 1].jour + 'T12:00:00Z');
      const tous = []; for (let d = new Date(d0); d <= d1; d.setUTCDate(d.getUTCDate() + 1)) tous.push(d.toISOString().slice(0, 10));
      const max = Math.max(...jours.map(x => x.n));
      tous.forEach((jr, i) => {
        const n = map[jr] || 0;
        h.append(el('i', { class: n ? '' : 'vide', style: `height:${Math.max(2, 100 * n / max)}%`, title: `${jr} : ${n} inscrit${n > 1 ? 's' : ''}` },
          (i % Math.ceil(tous.length / 10) === 0) ? el('span', { text: jr.slice(8, 10) + '/' + jr.slice(5, 7) }) : null));
      });
    }
    const bp = $('barres-pays'); bp.innerHTML = '';
    const maxP = Math.max(1, ...(s.par_pays || []).map(x => x.n));
    (s.par_pays || []).forEach(p => bp.append(el('div', null, el('span', { text: `${p.drapeau} ${p.nom}` }),
      el('span', { class: 'piste' }, el('i', { style: `width:${100 * p.n / maxP}%` })), el('b', { text: p.n }))));
    if (!bp.children.length) bp.append(el('p', { class: 'muted petit', text: '—' }));
  }

  /* ---------------- Sessions ---------------- */
  async function chargerSessions() {
    const box = $('liste-sessions'); box.innerHTML = '<p class="muted">Chargement…</p>';
    let r; try { r = await admin('sessions'); } catch (e) { return; }
    if (!r.ok) return;
    sessionsCache = r.data.sessions;
    box.innerHTML = '';
    sessionsCache.forEach(s => box.append(formSession(s, false)));
    const prochain = Math.max(0, ...sessionsCache.filter(s => !s.est_test).map(s => s.id)) + 1;
    const ajout = el('button', { class: 'btn btn-contour', text: `+ Créer la session ${prochain}` });
    ajout.addEventListener('click', () => { ajout.replaceWith(formSession({ id: prochain, nom: `Session ${prochain}`, pack_nom: 'Pack', pack_path: `session-${prochain}/` }, true)); });
    box.append(ajout);
  }
  function formSession(s, nouvelle) {
    const div = el('div', { class: 'item' });
    const champ = (k, label, type, large) => {
      const i = el(type === 'textarea' ? 'textarea' : 'input', { type: type === 'textarea' ? null : (type || 'text'), 'data-k': k });
      i.value = s[k] || '';
      return el('label', { class: 'champ' + (large ? ' large' : '') }, label, i);
    };
    const form = el('div', { class: 'form-session' },
      champ('nom', 'Nom'),
      champ('inscriptions_debut', 'Ouverture des inscriptions', 'datetime-local'),
      champ('inscriptions_fin', 'Fermeture des inscriptions', 'datetime-local'),
      champ('debut', 'Début du jeu', 'datetime-local'),
      champ('fin', 'Fin du jeu', 'datetime-local'),
      champ('pack_nom', 'Nom du pack (ex. Pack Nouvel An)'),
      champ('pack_path', 'Chemin du fichier dans Storage > packs', 'text', true),
      champ('pack_annonce', 'Annonce tant que le fichier n\'est pas déposé (ex. Ton Pack Nouvel An arrive le 21 décembre.)', 'text', true),
      champ('pack_description', 'Description du pack (dans l\'e-mail de bienvenue)', 'textarea', true));
    const msg = el('p', { class: 'etat' });
    const save = el('button', { class: 'btn btn-orange btn-petit', text: nouvelle ? 'Créer la session' : 'Enregistrer' });
    save.addEventListener('click', async () => {
      const corps = { id: s.id };
      form.querySelectorAll('[data-k]').forEach(i => { corps[i.dataset.k] = i.value; });
      if (!confirm(nouvelle ? `Créer la session ${s.id} ?` : `Enregistrer les modifications de la ${s.nom} ?\n(Les joueurs voient les nouvelles dates immédiatement.)`)) return;
      const d = await action(save, 'session_enregistrer', corps, 'Session enregistrée ✓');
      if (d) chargerSessions();
    });
    if (s.est_test) div.classList.add('test');
    div.append(el('div', { class: 'tete' }, el('b', { text: nouvelle ? `Nouvelle session ${s.id}` : `${s.est_test ? '🧪 ' : ''}${s.nom} (n° ${s.id})${s.est_test ? ' : cachée, pour tes tests' : ''}` }),
      nouvelle ? null : el('span', { class: 'petit muted', text: `${s.inscrits} inscrit(s)` })), form);
    if (!nouvelle) {
      const e = s.emails || {};
      div.append(el('p', { class: 'petit muted', style: 'margin-top:8px' },
        `Relance prévue : ${s.relance ? s.relance.replace('T', ' à ') : '—'} · E-mails envoyés : C'est parti ${e.cest_parti || 0}, relance ${e.relance || 0}, résultats ${e.resultats || 0} · `,
        s.cloturee_le ? `Clôturée le ${date(s.cloturee_le)}, ${s.certificats} certificat(s)` : 'Pas encore clôturée (automatique 30 min après la fin)'));
    }
    if (s.est_test) {
      div.append(el('p', { class: 'petit', style: 'margin-top:8px' }, 'Parcours complet sur ton compte : 1) inscris ton compte, 2) mets un début dans quelques minutes, ',
        'une fin 1 à 2 h plus tard, puis enregistre, 3) lance la tâche programmée (ou attends le quart d\'heure suivant). Relance à 60 % de la durée, résultats 30 min après la fin.'));
      const b1 = el('button', { class: 'btn btn-bleu btn-petit', text: '1. Inscrire mon compte (gratuit, e-mail de bienvenue)' });
      b1.addEventListener('click', async () => { const d = await action(b1, 'test_inscrire', null, 'Compte inscrit à la session de test ✓'); if (d) { if (!d.bienvenue) alert('Inscrit, mais l\'e-mail de bienvenue n\'est pas parti (voir E-mails en échec).'); chargerSessions(); } });
      const b2 = el('button', { class: 'btn btn-contour btn-petit', text: '↺ Réinitialiser (parties archivées, e-mails à renvoyer)' });
      b2.addEventListener('click', async () => { if (!confirm('Réinitialiser la session de test ? Tes parties de test sont archivées (pas supprimées) et les e-mails programmés pourront repartir.')) return;
        const d = await action(b2, 'test_reinitialiser', null, 'Session de test réinitialisée ✓'); if (d) chargerSessions(); });
      const b3 = el('button', { class: 'btn btn-contour btn-petit', text: '⚡ Lancer la tâche programmée maintenant' });
      b3.addEventListener('click', async () => { const d = await action(b3, 'taches_lancer', null, 'Tâche exécutée ✓'); if (d) { alert('Bilan : ' + JSON.stringify(d.bilan)); chargerSessions(); chargerTaches(); } });
      div.append(el('div', { class: 'actions' }, b1, b2, b3));
    }
    if (!nouvelle) {
      const pack = el('p', { class: 'petit', style: 'margin-top:10px' });
      pack.append(s.pack_depose ? '✅ Fichier du pack déposé' : `❌ Fichier pas encore déposé : dépose-le dans Supabase > Storage > packs, à l'emplacement « ${s.pack_path || '?'} »`);
      div.append(pack);
      if (s.pack_depose && s.sans_pack > 0) {
        const env = el('button', { class: 'btn btn-bleu btn-petit', text: `📤 Envoyer le pack aux ${s.sans_pack} inscrit(s) qui ne l'ont pas reçu` });
        env.addEventListener('click', async () => {
          if (!confirm(`Envoyer « ${s.pack_nom} » par e-mail à ${s.sans_pack} inscrit(s) ?`)) return;
          let total = 0;
          for (let tour = 0; tour < 100; tour++) {
            const d = await action(env, 'session_envoyer_pack', { session_id: s.id });
            if (!d) break;
            total += d.envoyes; env.textContent = `Envoi… ${total} envoyé(s), ${d.restants} restant(s)`;
            if (d.bloque || d.restants === 0 || d.envoyes === 0) { if (d.erreurs.length) alert('Certains envois ont échoué : ' + d.erreurs.slice(0, 3).join(' / ')); break; }
          }
          D.toast(`${total} pack(s) envoyé(s) ✓`); chargerSessions();
        });
        div.append(env);
      }
    }
    div.append(el('div', { class: 'actions' }, save), msg);
    return div;
  }
  async function chargerJournal() {
    let r; try { r = await admin('journal'); } catch (e) { return; }
    const box = $('journal'); box.innerHTML = '';
    const t = el('table', null, el('thead', null, el('tr', null, el('th', { text: 'Quand' }), el('th', { text: 'Action' }), el('th', { text: 'Cible' }), el('th', { text: 'Détails' }))));
    const tb = el('tbody'); t.append(tb);
    ((r.data && r.data.journal) || []).forEach(x => tb.append(el('tr', null, el('td', { text: date(x.le) }), el('td', { text: x.action }),
      el('td', { text: (x.cible || '').slice(0, 8) }), el('td', { class: 'petit muted', text: x.details ? JSON.stringify(x.details).slice(0, 120) : '' }))));
    if (!tb.children.length) box.append(el('p', { class: 'vide', text: 'Rien pour l\'instant.' })); else box.append(t);
  }

  /* ---------------- Tâche programmée (toutes les 15 min) ---------------- */
  async function chargerTaches() {
    let r; try { r = await admin('taches_etat'); } catch (e) { return; }
    const x = (r.data && r.data.taches) || {}, b = x.dernier_bilan || {}, box = $('taches-etat');
    box.innerHTML = '';
    const em = b.emails || {};
    box.append(el('b', { text: '⏱️ Tâche programmée (toutes les 15 minutes)' }), el('br'),
      el('span', { class: 'petit' }, x.derniere_execution ? `Dernier passage : ${date(x.derniere_execution)} · ` : 'Pas encore exécutée · ',
        `e-mails : ${Object.entries(em).map(([k, v]) => `${k} ${v}`).join(', ') || 'aucun'} · certificats : ${b.certificats || 0}`,
        b.erreurs ? ` · ⚠️ ${b.erreurs} erreur(s)` : '', b.quota_atteint ? ' · ⚠️ quota Brevo atteint (reprise automatique)' : ''));
  }

  /* ---------------- Parties ---------------- */
  let sessionsParties = null;
  async function remplirSessionsParties() {
    if (sessionsParties) return;
    let r; try { r = await admin('sessions'); } catch (e) { return; }
    sessionsParties = (r.data && r.data.sessions) || [];
    const sel = $('parties-session'); sel.innerHTML = '';
    const now = new Date();
    sessionsParties.forEach(s => sel.append(el('option', { value: s.id, text: s.est_test ? '🧪 Session de test' : s.nom })));
    const enCours = sessionsParties.filter(s => !s.est_test).find(s => new Date(s.fin) > now);
    if (enCours) sel.value = enCours.id;
  }
  async function chargerParties() {
    await remplirSessionsParties();
    const id = Number($('parties-session').value);
    if (!id) return;
    const box = $('liste-parties'); box.innerHTML = '<p class="muted">Chargement…</p>';
    let r, st; try { [r, st] = await Promise.all([admin('parties', { session_id: id }), admin('stats_partie', { session_id: id })]); } catch (e) { return; }
    const parties = (r.data && r.data.parties) || [];
    box.innerHTML = '';
    const actives = parties.filter(p => p.statut !== 'archivee');
    $('parties-resume').textContent = `${actives.length} partie(s) : ${actives.filter(p => p.statut === 'terminee').length} terminée(s), ${actives.filter(p => p.statut === 'en_cours').length} en cours, ${parties.length - actives.length} archivée(s).`;
    if (!parties.length) box.append(el('p', { class: 'vide', text: 'Aucune partie pour l\'instant.' }));
    else {
      const t = el('table', null, el('thead', null, el('tr', null, ['Pseudo', 'Niveau', 'Vies', 'Temps', 'Statut', 'Début', ''].map(x => el('th', { text: x })))));
      const tb = el('tbody'); t.append(tb);
      const LIB = { terminee: 'Terminée', en_cours: 'En cours', archivee: 'Archivée' };
      parties.forEach(p => {
        const s = Math.round(p.temps_ms / 1000);
        const cell = el('td');
        if (p.statut !== 'archivee' && !p.test) {
          const b = el('button', { class: 'btn btn-contour btn-petit', text: 'Autoriser une nouvelle partie' });
          b.addEventListener('click', async () => {
            const motif = prompt(`Nouvelle partie pour ${p.pseudo} (panne avérée).\nL'ancienne partie sera archivée, pas supprimée.\n\nMotif (obligatoire) :`);
            if (!motif || !motif.trim()) return;
            const d = await action(b, 'partie_autoriser', { joueur_id: p.joueur_id, motif: motif.trim() }, 'Nouvelle partie autorisée ✓');
            if (d) chargerParties();
          });
          cell.append(b);
        }
        tb.append(el('tr', null,
          el('td', null, `${p.drapeau} ${p.pseudo}`, p.test ? el('span', { class: 'petit muted', text: ' (test)' }) : null),
          el('td', { text: `${p.niveau}/10` }), el('td', { text: '❤️'.repeat(p.vies) || '—' }),
          el('td', { text: `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}` }),
          el('td', null, el('span', { class: 'statut-p ' + p.statut, text: LIB[p.statut] || p.statut, title: p.archive_motif || '' }), p.archive_motif ? el('div', { class: 'petit muted', text: p.archive_motif }) : null),
          el('td', { text: date(p.debut_le) }), cell));
      });
      box.append(el('div', { class: 'tableau' }, t));
    }
    // Statistiques (vraies parties uniquement)
    const s = (st && st.data && st.data.stats) || {};
    const rep = $('repartition-niveaux'); rep.innerHTML = '';
    const maxN = Math.max(1, ...(s.niveaux || []).map(n => n.joueurs));
    (s.niveaux || []).forEach(n => rep.append(el('div', null, el('span', { text: `Niveau ${n.niveau}` }),
      el('span', { class: 'piste' }, el('i', { style: `width:${100 * n.joueurs / maxN}%` })), el('b', { text: n.joueurs }))));
    if (!s.terminees) rep.append(el('p', { class: 'muted petit', text: 'Aucune vraie partie terminée pour l\'instant (les parties de test ne comptent pas).' }));
    const q = $('stats-questions'); q.innerHTML = '';
    const tq = el('table', null, el('thead', null, el('tr', null, ['Q', 'Thème', 'Énoncé', 'Chrono', 'Réponses', 'Réussite', 'Temps écoulés', 'Temps moyen'].map(x => el('th', { text: x })))));
    const tbq = el('tbody'); tq.append(tbq);
    (s.questions || []).forEach(x => {
      const pc = x.reponses ? Math.round(100 * x.bonnes / x.reponses) : null;
      tbq.append(el('tr', null, el('td', { text: `${x.niveau}.${x.ordre}` }), el('td', { text: (x.theme || '') + (x.memoire ? ' 🧠' : '') }),
        el('td', { class: 'petit', text: x.enonce }), el('td', { text: `${x.temps} s` }), el('td', { text: x.reponses }),
        el('td', null, el('span', { class: 'pct' + (pc == null ? '' : pc < 40 ? ' dur' : pc > 85 ? ' facile' : ''), text: pc == null ? '—' : pc + ' %' })),
        el('td', { text: x.temps_ecoules }), el('td', { text: x.temps_moyen_ms ? (x.temps_moyen_ms / 1000).toFixed(1).replace('.', ',') + ' s' : '—' })));
    });
    q.append(el('div', { class: 'tableau' }, tq));
  }
  $('parties-session').addEventListener('change', chargerParties);
  $('rafraichir-parties').addEventListener('click', chargerParties);
  $('partie-test').addEventListener('click', async () => {
    const fen = window.open('about:blank', '_blank');   // ouverte tout de suite (sinon bloquée par le navigateur)
    const d = await action($('partie-test'), 'partie_test', null, 'Partie de test prête ✓');
    if (!d) { if (fen) fen.close(); return; }
    const url = `partie.html?j=${encodeURIComponent(d.joueur_id)}`;
    if (fen) fen.location.href = url; else location.href = url;
  });
  $('export-generique').addEventListener('click', async () => {
    const id = Number($('parties-session').value);
    const d = await action($('export-generique'), 'generique_csv', { session_id: id });
    if (!d) return;
    const blob = new Blob(['\uFEFF' + d.csv], { type: 'text/csv;charset=utf-8' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `generique-session-${id}.csv` });
    document.body.append(a); a.click(); a.remove();
    D.toast(`${d.lignes} pseudo(s) exporté(s) ✓`);
  });
})();
