/* La partie unique. Tout est décidé par le serveur (Edge Functions partie-start, partie-question, partie-answer) :
   le navigateur ne reçoit jamais la bonne réponse. Il affiche, chronomètre et envoie l'id du choix. */
(function () {
  const D = window.Defi, sb = D.sb, $ = id => document.getElementById(id);
  const joueurId = new URLSearchParams(location.search).get('j') || null;
  const ECRANS = ['chargement', 'message', 'intro', 'jeu', 'resultat'];
  const BADGES = {
    legende: { nom: 'Badge Légende', emoji: '👑', msg: 'Niveau 10. Tu fais partie des très rares à avoir dompté le Défi Impossible. Respect total.' },
    or: { nom: 'Badge Or', emoji: '🥇', msg: 'Si près du sommet ! Ton pays peut être fier de toi.' },
    argent: { nom: 'Badge Argent', emoji: '🥈', msg: 'Belle partie : tu as passé la moitié du défi, beaucoup n\'y arrivent pas.' },
    bronze: { nom: 'Badge Bronze', emoji: '🥉', msg: 'Le Défi Impossible porte bien son nom… mais tu as marqué des points pour ton pays !' },
    aucun: { nom: 'Pas de badge cette fois', emoji: '😅', msg: 'Le premier niveau t\'a résisté. Ça arrive aux meilleurs (enfin, presque).' }
  };
  let etat = null, question = null, tChrono = 0, tMemo = 0, finChrono = 0, envoi = false, enJeu = false, format = 'story', joueurCourant = joueurId;

  function montrer(id) { ECRANS.forEach(e => { $(e).hidden = e !== id; }); window.scrollTo(0, 0); }
  function message(titre, texte, bouton) {
    $('message-titre').textContent = titre; $('message-texte').textContent = texte;
    const b = $('message-bouton'); b.textContent = (bouton && bouton.texte) || 'Aller à mon espace'; b.href = (bouton && bouton.href) || 'compte.html';
    montrer('message');
  }
  function stopTimers() { cancelAnimationFrame(tChrono); clearTimeout(tMemo); }
  const attendre = ms => new Promise(ok => setTimeout(ok, ms));

  window.addEventListener('beforeunload', e => { if (enJeu && question && !envoi) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------- Appels au serveur (nouvel essai si le réseau coupe) ---------- */
  async function serveur(fonction, extra, essais) {
    const corps = Object.assign({ joueur_id: joueurCourant }, extra || {});
    const n = essais || 1;
    for (let i = 0; i < n; i++) {
      const r = await D.appeler(fonction, corps);
      if (r.status !== 0 && r.status < 500) { $('reseau').hidden = true; return r; }
      if (i < n - 1) { $('reseau').hidden = false; await attendre(1200 * (i + 1)); }
      else { $('reseau').hidden = true; return r; }
    }
  }

  /* ---------- Aiguillage selon l'état renvoyé par le serveur ---------- */
  function appliquer(d) {
    etat = d;
    if (d.joueur_id) joueurCourant = d.joueur_id;
    enJeu = d.statut === 'en_cours';
    ['intro-test', 'jeu-test', 'resultat-test'].forEach(x => { $(x).hidden = !d.test; });
    if (d.statut === 'terminee') return afficherResultat(d);
    // Partie pas commencée, ou préparée mais aucune question encore montrée (partie de test) : écran d'accueil
    if (d.statut === 'pas_commencee' || (d.statut === 'en_cours' && d.phase === 'prete' && d.questions_passees === 0)) return montrer('intro');
    if (d.statut === 'pas_encore') return message('Patience…', `Ta partie s'ouvrira le ${D.formatJourHeure(new Date(d.debut))} (heure de Bruxelles). Révise en attendant !`, { texte: '🧠 M\'entraîner avec l\'essai gratuit', href: 'essai.html' });
    if (d.statut === 'session_terminee') return message('Session terminée', 'Cette session est terminée et tu n\'as pas joué ta partie. On se retrouve à la prochaine ?');
    if (d.statut !== 'en_cours') return message('Oups', 'État de partie inattendu. Recharge la page.');
    montrer('jeu');
    hud(d, d.question);
    const q = d.question;
    ['prete', 'memo', 'question', 'verdict'].forEach(x => { $(x).hidden = true; });
    if (d.phase === 'prete') {
      $('prete-texte').textContent = q.numero === 1 ? 'Ta partie est prête.'
        : q.ordre === 1 ? `Niveau ${q.niveau} : 3 nouvelles questions t'attendent.` : `Prochaine étape : question ${q.numero} sur ${d.total_questions}.`;
      $('suivante-prete').textContent = q.ordre === 1 && q.numero > 1 ? `Niveau ${q.niveau} →` : 'Afficher la question';
      $('prete').hidden = false;
    } else if (d.phase === 'memo') afficherMemo(q);
    else if (d.phase === 'question') afficherQuestion(q);
  }

  function hud(d, q) {
    $('niveau').textContent = q ? q.niveau : d.niveau_atteint;
    const v = $('vies'); v.innerHTML = '';
    for (let i = 0; i < 3; i++) v.append(D.el('span', { class: i < d.vies ? '' : 'perdue', text: '❤️' }));
    v.setAttribute('aria-label', `${d.vies} vie${d.vies > 1 ? 's' : ''} restante${d.vies > 1 ? 's' : ''}`);
    const p = $('progression'); p.innerHTML = '';
    for (let n = 1; n <= 10; n++) p.append(D.el('i', { class: n <= d.niveau_atteint ? 'fait' : (q && n === q.niveau ? 'ici' : '') }));
    if (q) { $('numero').textContent = `Question ${q.numero}/${d.total_questions}`; $('theme').textContent = q.theme || ''; }
  }

  /* ---------- 3. Mémorisation : texte en grand + compte à rebours, puis question ---------- */
  function afficherMemo(q) {
    stopTimers();
    $('memo').hidden = false;
    $('memo-texte').textContent = q.a_memoriser;
    const fin = performance.now() + q.memo_ms_restant;
    const tic = () => {
      const reste = fin - performance.now();
      $('memo-reste').textContent = Math.max(0, Math.ceil(reste / 1000));
      if (reste <= 0) { $('memo-texte').textContent = ''; return chargerQuestion(); }
      tMemo = setTimeout(tic, Math.min(250, reste));
    };
    tic();
  }

  async function chargerQuestion() {
    const r = await serveur('partie-question', { montrer: true }, 4);
    if (!r.ok) return erreurPartie(r);
    appliquer(r.data);
  }

  /* ---------- 2. Question : 4 gros boutons, chrono en barre (orange, puis rouge sous 5 s) ---------- */
  function afficherQuestion(q) {
    stopTimers();
    question = q; envoi = false;
    $('question').hidden = false;
    $('enonce').textContent = q.enonce;
    const box = $('choix'); box.innerHTML = ''; box.classList.remove('fige');
    q.choix.forEach((c, i) => {
      const b = D.el('button', { type: 'button', 'data-id': c.id });
      b.append(D.el('span', { class: 'l', text: 'ABCD'[i] || '•' }), D.el('span', { text: c.texte }));
      b.addEventListener('click', () => repondre(c.id, b));
      box.append(b);
    });
    const total = q.temps_secondes * 1000;
    finChrono = performance.now() + q.ms_restant;
    const barre = $('barre'), sec = $('secondes');
    const tic = () => {
      const reste = Math.max(0, finChrono - performance.now());
      barre.style.transform = `scaleX(${reste / total})`;
      barre.className = reste < 5000 ? 'urgent' : '';
      sec.textContent = Math.ceil(reste / 1000);
      sec.className = reste < 5000 ? 'urgent' : '';
      if (reste <= 0) return repondre(null, null);   // temps écoulé
      tChrono = requestAnimationFrame(tic);
    };
    tic();
  }

  async function repondre(choixId, bouton) {
    if (envoi || !question) return;          // double clic : ignoré (le serveur l'ignore aussi)
    envoi = true; stopTimers();
    const box = $('choix'); box.classList.add('fige');
    [...box.children].forEach(b => { b.disabled = true; });
    if (bouton) bouton.classList.add('choisi');
    const r = await serveur('partie-answer', { question_id: question.id, choix_id: choixId }, 5);
    if (!r.ok) { envoi = false; return erreurPartie(r); }
    const d = r.data;
    if (!d.verdict) return appliquer(d);   // question périmée / mémorisation : on se recale sur le serveur
    afficherVerdict(d, bouton);
  }

  // Seulement « Bonne réponse ! » ou « Raté ! » : la bonne réponse n'est jamais montrée
  function afficherVerdict(d, bouton) {
    const v = d.verdict;
    etat = d; enJeu = d.statut === 'en_cours';
    if (bouton) { bouton.classList.remove('choisi'); bouton.classList.add(v.correct ? 'bon' : 'faux'); }
    $('verdict').className = 'verdict ' + (v.correct ? 'ok' : 'ko');
    $('verdict-emoji').textContent = v.correct ? '✅' : v.temps_ecoule ? '⏱️' : '❌';
    $('verdict-titre').textContent = v.correct ? 'Bonne réponse !' : 'Raté !';
    $('verdict-texte').textContent = (v.temps_ecoule && !v.correct ? 'Temps écoulé. ' : '')
      + (d.vies > 0 ? `Il te reste ${d.vies} vie${d.vies > 1 ? 's' : ''}.` : 'C\'était ta dernière vie…');
    if (!v.correct) {
      const vs = $('vies'); vs.classList.remove('choc'); void vs.offsetWidth; vs.classList.add('choc');
      if (navigator.vibrate) navigator.vibrate(120);
    }
    hud(d, question);
    question = null;
    const fini = d.statut === 'terminee';
    $('suivante').textContent = fini ? 'Voir mon résultat 🏁' : 'Question suivante →';
    $('suivante').hidden = !!v.niveau_passe;     // niveau terminé : on enchaîne automatiquement
    $('verdict').hidden = false;
    $('verdict').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (v.niveau_passe) setTimeout(() => palier(v.niveau, fini), 1300);
    else $('suivante').focus({ preventScroll: true });
  }

  /* ---------- 4. Entre deux niveaux : 2 secondes avec la mascotte ---------- */
  async function palier(niveau, fini) {
    $('palier-texte').textContent = niveau === 10 ? '👑 Niveau 10 terminé !' : `Niveau ${niveau} terminé !`;
    $('palier-sous').textContent = fini ? 'Tu es allé au bout du Défi Impossible !' : `En route pour le niveau ${niveau + 1}…`;
    $('palier').hidden = false;
    await attendre(2000);
    $('palier').hidden = true;
    if (fini) return afficherResultat(etat);
    appliquer(etat);   // question suivante prête (le chrono ne démarre qu'au clic)
  }

  $('suivante').addEventListener('click', async () => {
    if (etat && etat.statut === 'terminee') return afficherResultat(etat);
    $('suivante').disabled = true;
    await chargerQuestion();
    $('suivante').disabled = false;
  });
  $('suivante-prete').addEventListener('click', async () => {
    $('suivante-prete').disabled = true;
    await chargerQuestion();
    $('suivante-prete').disabled = false;
  });

  /* ---------- 1. Accueil : case « Je suis prêt » obligatoire ---------- */
  $('pret-case').addEventListener('change', () => { $('commencer').disabled = !$('pret-case').checked; });
  $('commencer').addEventListener('click', async () => {
    if (!$('pret-case').checked) return;
    const b = $('commencer'); b.disabled = true; b.textContent = 'Lancement…';
    const r = await serveur('partie-start', null, 3);
    b.disabled = false; b.textContent = '🚀 Lancer ma partie';
    if (!r.ok) { $('intro-erreur').textContent = (r.data && r.data.erreur) || 'Impossible de lancer la partie. Réessaie.'; $('intro-erreur').hidden = false; return; }
    appliquer(r.data);
  });

  /* ---------- 5. Fin de partie ---------- */
  function duree(ms) { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}`; }
  const lienRef = () => {
    const code = etat && etat.bilan && etat.bilan.code_parrainage;
    return code ? `${D.C.siteUrl}?ref=${encodeURIComponent(code)}` : D.C.siteUrl;
  };
  const donneesCarte = () => {
    const b = etat.bilan || {};
    return { pseudo: b.pseudo || '', niveau: etat.niveau_atteint, badge: b.badge || 'aucun', drapeau: b.drapeau, pays_nom: b.pays_nom, mieux_que_pct: b.mieux_que_pct };
  };

  function afficherResultat(d) {
    etat = d; enJeu = false; stopTimers();
    const b = d.bilan || { badge: 'aucun' };
    const c = BADGES[b.badge] || BADGES.aucun;
    $('medaille').textContent = c.emoji;
    $('niveau-final').textContent = d.niveau_atteint;
    const ce = $('certif'); ce.className = 'certif ' + b.badge; ce.textContent = c.nom;
    $('r-mieux').textContent = b.mieux_que_pct == null ? 'Tu fais partie des premiers à finir ta partie !' : `Tu fais mieux que ${b.mieux_que_pct} % des joueurs`;
    $('r-points').textContent = b.test ? 'Partie de test : aucun point marqué.'
      : `+${b.points_pays} points pour ${b.drapeau || ''} ${b.pays_nom || 'ton pays'} (10 pour ton inscription + ${d.niveau_atteint} pour tes niveaux). ${c.msg}`;
    $('r-bonnes').textContent = `${d.bonnes_reponses}/${d.total_questions}`;
    $('r-vies').textContent = d.vies;
    $('r-temps').textContent = duree(d.temps_total_ms);
    ['intro-test', 'jeu-test', 'resultat-test'].forEach(x => { $(x).hidden = !d.test; });
    montrer('resultat');
    apercu();
    if (location.hash === '#partager') setTimeout(() => $('partager').scrollIntoView({ behavior: 'smooth', block: 'center' }), 300);
    if (d.niveau_atteint >= 5 && !$('resultat').dataset.fete) { $('resultat').dataset.fete = '1'; confettis(); }
  }
  function apercu() { D.carteResultat.dessiner($('apercu-carte'), donneesCarte(), format); }
  document.querySelectorAll('.formats button').forEach(bt => bt.addEventListener('click', () => {
    format = bt.dataset.format;
    document.querySelectorAll('.formats button').forEach(x => x.setAttribute('aria-pressed', String(x === bt)));
    apercu();
  }));

  $('partager').addEventListener('click', async () => {
    const b = $('partager'); b.disabled = true;
    const res = await D.carteResultat.partager(donneesCarte(), { lien: lienRef(), format });
    b.disabled = false;
    if (res === 'impossible') { $('repli').hidden = false; $('repli').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  });
  $('telecharger').addEventListener('click', () => D.carteResultat.telecharger(donneesCarte(), format));
  $('copier-lien').addEventListener('click', async () => {
    if (await D.copier(`${D.carteResultat.texte(donneesCarte())} ${lienRef()}`)) D.toast('Lien copié ! Colle-le dans WhatsApp 😉');
  });
  $('inviter').addEventListener('click', () => D.partager({
    titre: 'Le Défi Impossible des Zygos',
    texte: `Je viens de jouer au Défi Impossible des Zygos ${(etat.bilan && etat.bilan.drapeau) || ''} 10 niveaux, 3 vies, une seule tentative. Viens défendre ton pays !`,
    url: lienRef()
  }));

  function confettis() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const cv = D.el('canvas', { style: 'position:fixed;inset:0;pointer-events:none;z-index:20' });
    document.body.append(cv);
    const ctx = cv.getContext('2d'); cv.width = innerWidth; cv.height = innerHeight;
    const couleurs = ['#FF7A1A', '#2D9CFF', '#FFD400', '#22C55E', '#ffffff'];
    const ps = Array.from({ length: 120 }, () => ({ x: Math.random() * cv.width, y: -20 - Math.random() * cv.height * .5, v: 2 + Math.random() * 3, r: Math.random() * 6, c: couleurs[Math.random() * 5 | 0], a: Math.random() * 6 }));
    const t0 = performance.now();
    (function anim(t) {
      ctx.clearRect(0, 0, cv.width, cv.height);
      ps.forEach(p => { p.y += p.v; p.a += .1; ctx.fillStyle = p.c; ctx.fillRect(p.x + Math.sin(p.a) * 8, p.y, 4 + p.r, 8); });
      if (t - t0 < 3500) requestAnimationFrame(anim); else cv.remove();
    })(t0);
  }

  /* ---------- Erreurs ---------- */
  function erreurPartie(r) {
    if (r.status === 401) return message('Connecte-toi', 'Ta connexion a expiré. Reconnecte-toi depuis ton espace : ta partie t\'attend là où tu l\'as laissée.');
    const texte = (r.data && r.data.erreur) || 'Connexion impossible.';
    message('Petit souci technique', `${texte} Ta partie est sauvegardée sur nos serveurs : recharge la page pour reprendre.`, { texte: '🔄 Recharger', href: location.href });
  }

  /* ---------- Démarrage : état seul (le chrono ne démarre jamais sans clic) ---------- */
  async function demarrer() {
    if (!sb) return message('Service indisponible', 'Réessaie dans quelques minutes.');
    const { data } = await sb.auth.getSession();
    if (!data.session) return message('Connecte-toi pour jouer', 'Ta partie est liée à ton compte : connecte-toi avec ton lien magique depuis ton espace.', { texte: 'Me connecter', href: 'compte.html' });
    const r = await serveur('partie-question', { montrer: false }, 3);
    if (!r.ok) {
      if (r.status === 404) return message('Pas d\'inscription trouvée', (r.data && r.data.erreur) || '', { texte: 'Je m\'inscris', href: 'inscription.html' });
      return erreurPartie(r);
    }
    appliquer(r.data);
  }
  demarrer();
})();
