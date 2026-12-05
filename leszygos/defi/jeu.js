/* Partie officielle : tout est décidé par le serveur (Edge Function « partie »).
   Le navigateur ne reçoit jamais la bonne réponse : il affiche, chronomètre et envoie l'id du choix. */
(function () {
  const D = window.Defi, sb = D.sb, $ = id => document.getElementById(id);
  const joueurId = new URLSearchParams(location.search).get('j') || null;
  const ECRANS = ['chargement', 'message', 'intro', 'jeu', 'resultat'];
  let etat = null, question = null, tChrono = 0, tMemo = 0, finChrono = 0, envoi = false, enJeu = false;

  function montrer(id) { ECRANS.forEach(e => { $(e).hidden = e !== id; }); window.scrollTo(0, 0); }
  function message(titre, texte, bouton) {
    $('message-titre').textContent = titre; $('message-texte').textContent = texte;
    const b = $('message-bouton'); b.textContent = (bouton && bouton.texte) || 'Aller à mon espace'; b.href = (bouton && bouton.href) || 'compte.html';
    montrer('message');
  }
  function stopTimers() { cancelAnimationFrame(tChrono); clearTimeout(tMemo); }

  // Quitter pendant une question : le navigateur demande confirmation
  window.addEventListener('beforeunload', e => { if (enJeu) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------- Appels au serveur (avec nouvel essai si le réseau coupe) ---------- */
  async function serveur(action, extra, essais) {
    const corps = Object.assign({ action, joueur_id: joueurId }, extra || {});
    for (let i = 0; i < (essais || 1); i++) {
      const r = await D.appeler('partie', corps);
      if (r.status !== 0 && r.status < 500) { $('reseau').hidden = true; return r; }
      if (i < (essais || 1) - 1) { $('reseau').hidden = false; await new Promise(ok => setTimeout(ok, 1200 * (i + 1))); }
      else { $('reseau').hidden = true; return r; }
    }
  }

  /* ---------- Aiguillage selon l'état renvoyé par le serveur ---------- */
  function appliquer(d) {
    etat = d;
    enJeu = d.statut === 'en_cours';
    if (d.statut === 'terminee') return afficherResultat(d);
    if (d.statut === 'pas_commencee') return montrer('intro');
    if (d.statut === 'pas_encore') return message('Patience…', `Ta partie s'ouvrira le ${D.formatJourHeure(new Date(d.debut))} (heure de Bruxelles). Révise en attendant !`, { texte: '🧠 M\'entraîner avec l\'essai gratuit', href: 'essai.html' });
    if (d.statut === 'session_terminee') return message('Session terminée', 'Cette session est terminée et tu n\'as pas joué ta partie. On se retrouve à la prochaine ?');
    if (d.statut !== 'en_cours') return message('Oups', 'État de partie inattendu. Recharge la page.');
    montrer('jeu');
    hud(d);
    const q = d.question;
    ['prete', 'memo', 'question', 'verdict'].forEach(x => { $(x).hidden = true; });
    if (d.phase === 'prete') {
      $('prete-texte').textContent = q.numero === 1 ? 'Ta partie est prête.' : `Prochaine étape : question ${q.numero} sur ${d.total_questions}.`;
      $('prete').hidden = false;
    } else if (d.phase === 'memo') afficherMemo(q);
    else if (d.phase === 'question') afficherQuestion(q);
  }

  function hud(d) {
    const q = d.question;
    $('niveau').textContent = q ? q.niveau : d.niveau_atteint;
    const v = $('vies'); v.innerHTML = '';
    for (let i = 0; i < 3; i++) v.append(D.el('span', { class: i < d.vies ? '' : 'perdue', text: '❤️' }));
    v.setAttribute('aria-label', `${d.vies} vie${d.vies > 1 ? 's' : ''} restante${d.vies > 1 ? 's' : ''}`);
    const p = $('progression'); p.innerHTML = '';
    for (let n = 1; n <= 10; n++) p.append(D.el('i', { class: n <= d.niveau_atteint ? 'fait' : (q && n === q.niveau ? 'ici' : '') }));
    if (q) {
      $('numero').textContent = `Question ${q.numero}/${d.total_questions} · ${q.ordre}/3 du niveau`;
      $('theme').textContent = q.theme || '';
    }
  }

  /* ---------- Mémorisation : texte en grand + compte à rebours, puis question ---------- */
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
    const r = await serveur('question', null, 4);
    if (!r.ok) return erreurPartie(r);
    appliquer(r.data);
  }

  /* ---------- Question : choix mélangés par le serveur, chrono propre ---------- */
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
      const f = reste / total;
      barre.style.transform = `scaleX(${f})`;
      barre.className = f < 0.25 ? 'urgent' : f < 0.5 ? 'moyen' : '';
      sec.textContent = Math.ceil(reste / 1000);
      sec.className = reste < 5000 ? 'urgent' : '';
      if (reste <= 0) return repondre(null, null);   // temps écoulé
      tChrono = requestAnimationFrame(tic);
    };
    tic();
  }

  async function repondre(choixId, bouton) {
    if (envoi || !question) return;
    envoi = true; stopTimers();
    const box = $('choix'); box.classList.add('fige');
    [...box.children].forEach(b => { b.disabled = true; });
    if (bouton) bouton.classList.add('choisi');
    const r = await serveur('repondre', { question_id: question.id, choix_id: choixId }, 5);
    if (!r.ok) { envoi = false; return erreurPartie(r); }
    const d = r.data;
    if (!d.verdict) return appliquer(d);   // question périmée / mémorisation : on se recale sur le serveur
    afficherVerdict(d, bouton);
  }

  function afficherVerdict(d, bouton) {
    const v = d.verdict;
    etat = d; enJeu = d.statut === 'en_cours';
    if (bouton) { bouton.classList.remove('choisi'); bouton.classList.add(v.correct ? 'bon' : 'faux'); }
    $('verdict').className = 'verdict ' + (v.correct ? 'ok' : 'ko');
    $('verdict-emoji').textContent = v.correct ? '✅' : v.temps_ecoule ? '⏱️' : '❌';
    $('verdict-titre').textContent = v.correct ? 'Bien joué !' : v.temps_ecoule ? 'Temps écoulé !' : 'Raté !';
    $('verdict-texte').textContent = v.correct ? 'Ton cerveau est chaud.'
      : d.vies > 0 ? `Tu perds une vie. Il t'en reste ${d.vies}.` : 'C\'était ta dernière vie…';
    const n = $('verdict-niveau');
    n.hidden = !v.niveau_passe;
    if (v.niveau_passe) n.textContent = v.niveau === 10 ? '👑 Niveau 10 atteint : tu es une LÉGENDE !' : `🎉 Niveau ${v.niveau} atteint !`;
    if (!v.correct) {
      const vs = $('vies'); vs.classList.remove('choc'); void vs.offsetWidth; vs.classList.add('choc');
      if (navigator.vibrate) navigator.vibrate(120);
    }
    // Mise à jour des vies/niveau sans changer de question affichée
    const qAff = d.question; d.question = question; hud(d); d.question = qAff;
    $('suivante').textContent = d.statut === 'terminee' ? 'Voir mon résultat 🏁' : 'Question suivante →';
    $('verdict').hidden = false;
    $('suivante').focus({ preventScroll: true });
    $('verdict').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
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

  /* ---------- Intro : double confirmation avant de lancer ---------- */
  $('pret').addEventListener('click', () => { $('pret').hidden = true; $('confirmer').hidden = false; });
  $('annuler').addEventListener('click', () => { $('pret').hidden = false; $('confirmer').hidden = true; });
  $('commencer').addEventListener('click', async () => {
    const b = $('commencer'); b.disabled = true; b.textContent = 'Lancement…';
    const r = await serveur('commencer', null, 3);
    b.disabled = false; b.textContent = '🚀 Lancer ma partie';
    if (!r.ok) { $('intro-erreur').textContent = (r.data && r.data.erreur) || 'Impossible de lancer la partie. Réessaie.'; $('intro-erreur').hidden = false; return; }
    if (r.data.statut === 'en_cours' && r.data.phase === 'prete') return chargerQuestion();   // première question tout de suite
    appliquer(r.data);
  });

  /* ---------- Résultat et certificat ---------- */
  const CERTIFS = [
    { min: 10, nom: 'Certificat Légende', cl: 'legende', emoji: '👑', msg: 'Niveau 10. Tu fais partie des très rares à avoir dompté le Défi Impossible. Respect total.' },
    { min: 8, nom: 'Certificat Or', cl: 'or', emoji: '🥇', msg: 'Si près du sommet ! Ton pays peut être fier de toi.' },
    { min: 5, nom: 'Certificat Argent', cl: 'argent', emoji: '🥈', msg: 'Belle partie : tu as passé la moitié du défi, beaucoup n\'y arrivent pas.' },
    { min: 1, nom: 'Certificat Bronze', cl: 'bronze', emoji: '🥉', msg: 'Le Défi Impossible porte bien son nom… mais tu as marqué des points pour ton pays !' },
    { min: 0, nom: 'Pas de certificat cette fois', cl: 'aucun', emoji: '😅', msg: 'Le premier niveau t\'a résisté. Ça arrive aux meilleurs (enfin, presque).' }
  ];
  const certificat = n => CERTIFS.find(c => n >= c.min);
  function duree(ms) { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}`; }

  function afficherResultat(d) {
    enJeu = false; stopTimers();
    const c = certificat(d.niveau_atteint);
    $('medaille').textContent = c.emoji;
    $('niveau-final').textContent = d.niveau_atteint;
    const ce = $('certif'); ce.className = 'certif ' + c.cl; ce.textContent = c.nom;
    $('r-bonnes').textContent = `${d.bonnes_reponses}/${d.total_questions}`;
    $('r-vies').textContent = d.vies;
    $('r-temps').textContent = duree(d.temps_total_ms);
    $('r-message').textContent = c.msg + (d.niveau_atteint > 0 ? ` +${d.niveau_atteint} point${d.niveau_atteint > 1 ? 's' : ''} pour ton pays.` : '');
    montrer('resultat');
    if (d.niveau_atteint >= 5 && !$('resultat').dataset.fete) { $('resultat').dataset.fete = '1'; confettis(); }
  }
  $('partager').addEventListener('click', () => {
    const n = etat ? etat.niveau_atteint : 0;
    D.partager({
      titre: 'Le Défi Impossible des Zygos',
      texte: `J'ai atteint le niveau ${n}/10 du Défi Impossible des Zygos (${certificat(n).nom.replace('Pas de certificat cette fois', 'aïe')}). Tu fais mieux ?`,
      url: D.C.siteUrl
    });
  });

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

  /* ---------- Démarrage ---------- */
  async function demarrer() {
    if (!sb) return message('Service indisponible', 'Réessaie dans quelques minutes.');
    const { data } = await sb.auth.getSession();
    if (!data.session) return message('Connecte-toi pour jouer', 'Ta partie est liée à ton compte : connecte-toi avec ton lien magique depuis ton espace.', { texte: 'Me connecter', href: 'compte.html' });
    const r = await serveur('etat', null, 3);
    if (!r.ok) {
      if (r.status === 404) return message('Pas d\'inscription trouvée', (r.data && r.data.erreur) || '', { texte: 'Je m\'inscris', href: 'inscription.html' });
      return erreurPartie(r);
    }
    appliquer(r.data);
  }
  demarrer();
})();
