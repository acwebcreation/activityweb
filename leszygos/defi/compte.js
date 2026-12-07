/* Espace joueur : connexion par lien magique, pack, parrainage, vitrine. */
(function () {
  const D = window.Defi, sb = D.sb, $ = id => document.getElementById(id);
  let participations = [], courante = null, vitrineInitiale = null, rendu = false;

  function montrer(sec) { ['chargement', 'connexion', 'vide', 'espace'].forEach(s => { $(s).hidden = s !== sec; }); }
  function etat(id, texte, type) { const e = $(id); e.textContent = texte || ''; e.className = 'etat ' + (type || ''); }

  // Lien magique expiré ou déjà utilisé : Supabase renvoie #error=…&error_code=otp_expired
  const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (hash.get('error_code') || hash.get('error')) {
    $('lien-expire').hidden = false;
    history.replaceState(null, '', location.pathname);
  }

  if (!sb) {
    montrer('connexion');
    etat('email-etat', 'Service momentanément indisponible. Réessaie plus tard.', 'ko');
    $('envoyer-lien').disabled = true;
    return;
  }

  /* ---------------- Connexion ---------------- */
  $('form-connexion').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const email = $('email').value.trim().toLowerCase();
    if (!D.regles.email.test(email)) return etat('email-etat', 'Cette adresse e-mail ne semble pas valide.', 'ko');
    etat('email-etat', '');
    const b = $('envoyer-lien'); b.disabled = true; b.textContent = 'Envoi en cours…';
    const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname, shouldCreateUser: false } });
    b.disabled = false; b.textContent = 'Recevoir mon lien de connexion';
    if (error && /rate|seconds|too many/i.test(error.message)) {
      return etat('email-etat', 'Un lien vient déjà d\'être envoyé. Patiente une minute avant d\'en redemander un.', 'ko');
    }
    // Même réponse que le compte existe ou non (on ne révèle pas qui est inscrit)
    $('lien-envoye').hidden = false;
  });

  document.querySelectorAll('[data-deconnexion]').forEach(b => b.addEventListener('click', async () => {
    await sb.auth.signOut(); location.replace(location.pathname);
  }));

  /* ---------------- Chargement de l'espace ---------------- */
  async function charger(session) {
    if (!session) { montrer('connexion'); return; }
    if (rendu) return; rendu = true;
    const { data, error } = await sb.from('joueurs')
      .select('id, pseudo, ville, session_id, code_parrainage, pays_code, pays:pays_code (nom, drapeau), session:session_id (id, nom, debut, fin, pack_nom)')
      .eq('statut_paiement', 'paye').order('session_id', { ascending: false });
    if (error) { console.warn(error); rendu = false; montrer('connexion'); etat('email-etat', 'Impossible de charger ton espace. Réessaie.', 'ko'); return; }
    participations = (data || []).map(p => Object.assign(p, { debut: new Date(p.session.debut), fin: new Date(p.session.fin) }));
    if (!participations.length) { montrer('vide'); return; }
    const now = new Date();
    // Par défaut : la session pas encore terminée la plus proche, sinon la plus récente
    courante = [...participations].sort((a, b) => a.debut - b.debut).find(p => p.fin > now) || participations[0];
    afficher();
    montrer('espace');
  }

  function afficher() {
    const p = courante, now = new Date();
    $('pseudo').textContent = p.pseudo;
    $('drapeau').textContent = p.pays ? p.pays.drapeau : '🚩';
    $('pays-nom').textContent = p.pays ? p.pays.nom : p.pays_code;
    $('ville').textContent = p.ville || '';
    $('session-texte').innerHTML = '';
    $('session-texte').append(D.el('b', { text: p.session.nom }), now < p.debut
      ? ` : départ le ${D.formatJourHeure(p.debut)} (heure de Bruxelles).`
      : now <= p.fin ? ` : en cours jusqu'au ${D.formatJourHeure(p.fin)}.` : ' : terminée.');

    // Plusieurs participations : petit sélecteur
    const box = $('participations'); box.innerHTML = '';
    box.hidden = participations.length < 2;
    participations.forEach(x => {
      const b = D.el('button', { type: 'button', 'aria-pressed': String(x.id === p.id), text: x.session.nom });
      b.addEventListener('click', () => { courante = x; afficher(); });
      box.append(b);
    });

    $('partie-texte').textContent = now < p.debut
      ? `Ta partie s'ouvrira le ${D.formatJourHeure(p.debut)}`
      : now <= p.fin ? 'C\'est l\'heure : ta partie t\'attend !' : 'Cette session est terminée.';
    const jouer = $('jouer');
    jouer.href = `partie.html?j=${encodeURIComponent(p.id)}`;
    jouer.textContent = '🎮 Jouer ma partie';
    jouer.hidden = now < p.debut || now > p.fin;
    $('partager-resultat').hidden = true; $('certificat').hidden = true; etat('certificat-etat', '');
    compteARebours(p);
    chargerPartie(p);

    const nomPack = p.session.pack_nom || 'Pack Fêtes';
    $('pack-titre').textContent = `Ton ${nomPack}`;
    $('pack').textContent = `🎁 Télécharger mon ${nomPack}`;
    etat('pack-etat', '');
    const lien = `${D.C.siteUrl}?ref=${encodeURIComponent(p.code_parrainage)}`;
    $('ref').value = lien;
    $('apercu-nom').textContent = `${p.pays ? p.pays.drapeau : ''} ${p.pseudo}`;
    chargerFilleuls();
    chargerVitrine();
  }

  // Avant le départ : compte à rebours
  let tRebours = 0;
  function compteARebours(p) {
    clearInterval(tRebours);
    const box = $('rebours');
    const maj = () => {
      const ms = p.debut - new Date();
      if (ms <= 0) { box.hidden = true; clearInterval(tRebours); if (courante === p) afficher(); return; }
      const j = Math.floor(ms / 86400000), h = Math.floor(ms / 3600000) % 24, m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
      box.textContent = (j ? `${j} j ` : '') + `${String(h).padStart(2, '0')} h ${String(m).padStart(2, '0')} min ${String(s).padStart(2, '0')} s`;
      box.hidden = false;
    };
    if (new Date() < p.debut) { maj(); tRebours = setInterval(maj, 1000); } else box.hidden = true;
  }

  const NOMS_BADGES = { bronze: 'Badge Bronze 🥉', argent: 'Badge Argent 🥈', or: 'Badge Or 🥇', legende: 'Badge Légende 👑' };
  // Partie en cours ou terminée : « Reprendre ma partie » ou le résultat avec « Partager »
  async function chargerPartie(p) {
    const { data } = await sb.from('parties').select('niveau_atteint, fin_le').eq('joueur_id', p.id).is('archivee_le', null).maybeSingle();
    if (!data || courante !== p) return;
    const jouer = $('jouer');
    if (data.fin_le) {
      const badge = NOMS_BADGES[{ 1: 'bronze', 2: 'bronze', 3: 'bronze', 4: 'bronze', 5: 'argent', 6: 'argent', 7: 'argent', 8: 'or', 9: 'or', 10: 'legende' }[data.niveau_atteint]];
      $('partie-texte').textContent = `Partie terminée : niveau ${data.niveau_atteint}/10 🎉${badge ? ' · ' + badge : ''}`;
      jouer.textContent = '🏅 Voir mon résultat'; jouer.hidden = false;
      $('partager-resultat').href = `partie.html?j=${encodeURIComponent(p.id)}#partager`; $('partager-resultat').hidden = false;
      const { data: r } = await sb.from('resultats_joueurs').select('rang, classes, certificat_path').eq('joueur_id', p.id).maybeSingle();
      if (r && courante === p) {
        $('partie-texte').textContent += ` · ${r.rang}e sur ${r.classes}`;
        $('certificat').hidden = !r.certificat_path;
      }
    } else if (new Date() <= p.fin) {
      $('partie-texte').textContent = `Partie en cours : niveau ${data.niveau_atteint}/10 atteint`;
      jouer.textContent = '▶️ Reprendre ma partie'; jouer.hidden = false;
    }
  }
  $('certificat').addEventListener('click', async () => {
    const b = $('certificat'); b.disabled = true; etat('certificat-etat', 'Préparation du certificat…');
    const r = await D.appeler('certificat', { session_id: courante.session_id });
    b.disabled = false;
    if (r.ok && r.data.url) { etat('certificat-etat', ''); location.href = r.data.url; return; }
    etat('certificat-etat', (r.data && r.data.erreur) || 'Certificat indisponible pour le moment.', 'ko');
  });

  async function chargerFilleuls() {
    const { data } = await sb.rpc('mes_filleuls');
    const n = data || 0;
    $('filleuls').textContent = `${n} ami${n > 1 ? 's' : ''} inscrit${n > 1 ? 's' : ''}`;
    [...$('bonus').children].forEach((i, k) => i.classList.toggle('plein', k < Math.min(3, n)));
  }

  /* ---------------- Pack ---------------- */
  $('pack').addEventListener('click', async () => {
    const b = $('pack'); b.disabled = true; b.textContent = 'Préparation du lien…'; etat('pack-etat', '');
    const r = await D.appeler('get-pack', { joueur_id: courante.id });
    b.disabled = false; b.textContent = `🎁 Télécharger mon ${courante.session.pack_nom || 'Pack Fêtes'}`;
    if (r.ok && r.data.url) { location.href = r.data.url; return; }
    etat('pack-etat', (r.data && r.data.erreur) || 'Téléchargement impossible pour le moment.', 'ko');
  });

  /* ---------------- Parrainage ---------------- */
  $('copier').addEventListener('click', async () => { if (await D.copier($('ref').value)) D.toast('Lien copié !'); });
  $('partager').addEventListener('click', () => D.partager({
    titre: 'Le Défi Impossible des Zygos',
    texte: `Je participe au Défi Impossible des Zygos ${courante.pays ? courante.pays.drapeau : ''} 10 niveaux, 3 vies, peu de gens iront au bout. Tu viens défendre ton pays ?`,
    url: $('ref').value
  }));

  /* ---------------- Vitrine ---------------- */
  const STATUTS = { en_attente: '⏳ En attente de vérification', validee: '✅ Validée, visible au classement', refusee: '❌ Refusée' };
  async function chargerVitrine() {
    const { data } = await sb.from('vitrines').select('lien, accroche, statut, motif_refus').eq('joueur_id', courante.id).maybeSingle();
    vitrineInitiale = data || null;
    $('lien').value = data ? data.lien : '';
    $('accroche').value = data ? data.accroche : '';
    afficherStatut(data);
    majApercu();
    etat('vitrine-message', '');
  }
  function afficherStatut(v) {
    const s = $('vitrine-statut');
    s.hidden = !v;
    if (!v) return;
    s.className = 'statut ' + v.statut;
    s.textContent = STATUTS[v.statut] + (v.statut === 'refusee' && v.motif_refus ? ` : ${v.motif_refus}` : '');
  }
  function majApercu() {
    const acc = D.nettoyer($('accroche').value);
    const n = D.longueur(acc);
    const c = $('compteur'); c.textContent = `${n} / 80`; c.classList.toggle('ko', n > 80);
    if (n > 0 && n <= 80 && $('accroche-etat').classList.contains('ko')) etat('accroche-etat', '');
    $('apercu-accroche').textContent = acc || 'Ton accroche apparaîtra ici';
    const erreurLien = $('lien').value.trim() ? D.verifierLien($('lien').value) : null;
    const a = $('apercu-lien');
    if ($('lien').value.trim() && !erreurLien) { a.href = new URL($('lien').value.trim()).href; a.removeAttribute('aria-disabled'); a.style.opacity = 1; }
    else { a.href = '#'; a.setAttribute('aria-disabled', 'true'); a.style.opacity = .4; }
    // Prévenir qu'une modification remet la vitrine en attente
    if (vitrineInitiale && vitrineInitiale.statut === 'validee' && ($('lien').value.trim() !== vitrineInitiale.lien || acc !== vitrineInitiale.accroche)) {
      etat('vitrine-message', 'Attention : modifier ta vitrine la remettra en attente de vérification.', '');
    }
  }
  $('accroche').addEventListener('input', majApercu);
  $('lien').addEventListener('input', () => { etat('lien-etat', ''); majApercu(); });
  $('lien').addEventListener('blur', () => { const v = $('lien').value.trim(); if (v) { const e = D.verifierLien(v); etat('lien-etat', e || '✓ Lien accepté', e ? 'ko' : 'ok'); } });
  $('apercu-lien').addEventListener('click', e => { if ($('apercu-lien').getAttribute('aria-disabled')) e.preventDefault(); });

  $('form-vitrine').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const lien = $('lien').value.trim(), acc = D.nettoyer($('accroche').value);
    const eL = D.verifierLien(lien);
    let ko = false;
    if (eL) { etat('lien-etat', eL, 'ko'); ko = true; }
    if (!acc) { etat('accroche-etat', 'Écris ton accroche.', 'ko'); ko = true; }
    else if (D.longueur(acc) > 80) { etat('accroche-etat', 'Ton accroche fait plus de 80 caractères.', 'ko'); ko = true; }
    else etat('accroche-etat', '');
    if (ko) return;
    const b = $('envoyer-vitrine'); b.disabled = true; b.textContent = 'Envoi…';
    const r = await D.appeler('save-vitrine', { joueur_id: courante.id, lien, accroche: acc });
    b.disabled = false; b.textContent = 'Envoyer ma vitrine';
    if (r.ok && r.data.vitrine) {
      vitrineInitiale = Object.assign({ motif_refus: null }, r.data.vitrine);
      afficherStatut(vitrineInitiale);
      etat('vitrine-message', '✓ ' + (r.data.message || 'Ta vitrine sera vérifiée sous 24 h.'), 'ok');
      return;
    }
    const d = r.data || {};
    if (d.champ === 'lien') etat('lien-etat', d.erreur, 'ko');
    else if (d.champ === 'accroche') etat('accroche-etat', d.erreur, 'ko');
    else etat('vitrine-message', d.erreur || 'Envoi impossible. Réessaie.', 'ko');
    if (r.status === 401) { rendu = false; montrer('connexion'); }
  });

  /* ---------------- Démarrage ---------------- */
  sb.auth.onAuthStateChange((evt, session) => {
    if (evt === 'SIGNED_OUT') { rendu = false; montrer('connexion'); }
    else if (session) setTimeout(() => charger(session), 0);
  });
  sb.auth.getSession().then(({ data }) => charger(data.session));
})();
