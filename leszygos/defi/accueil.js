/* Page d'accueil du Défi Impossible : compte à rebours, stats, carte en direct, vitrines. */
(function () {
  const D = window.Defi, C = D.C, sb = D.sb, $ = id => document.getElementById(id);
  let sessions = [], sit = null, paysListe = [];

  /* ---------------- Liens réglables ---------------- */
  document.querySelectorAll('[data-lien="youtube"]').forEach(a => { if (C.youtube) a.href = C.youtube; });
  const contact = $('contact-marques');
  if (C.contactMarques) contact.href = C.contactMarques; else contact.removeAttribute('href');

  /* ---------------- 2. Compte à rebours ---------------- */
  const deux = n => String(n).padStart(2, '0');
  function majChrono() {
    const now = new Date();
    sit = D.situation(sessions, now);
    const { enCours, prochaine } = sit;

    $('chrono-encours').hidden = !enCours;
    if (enCours) {
      $('encours-nom').innerHTML = '';
      $('encours-nom').append(D.el('b', { text: enCours.nom }), ' en cours');
      $('encours-jour').textContent = `Jour ${sit.jour} sur 7`;
      $('encours-fin').textContent = `Fin ${D.formatJourHeure(enCours.fin)}. Tu peux jouer quand tu veux d'ici là.`;
    }

    const bloc = $('chrono-prochaine');
    if (!prochaine) {
      $('chrono-sep').hidden = true;
      bloc.hidden = !!enCours;
      $('prochaine-titre').textContent = 'Prochaine session bientôt annoncée';
      $('cases').hidden = true;
      $('prochaine-detail').textContent = 'Abonne-toi à la chaîne pour être prévenu.';
      return;
    }
    bloc.hidden = false; $('chrono-sep').hidden = false; $('cases').hidden = false;
    $('prochaine-titre').innerHTML = '';
    $('prochaine-titre').append(enCours ? 'Prochaine session dans' : 'Départ de la ', enCours ? '' : D.el('b', { text: prochaine.nom.toLowerCase() }), enCours ? '' : ' dans');

    let r = Math.max(0, Math.floor((prochaine.debut - now) / 1000));
    const j = Math.floor(r / 86400); r -= j * 86400;
    const h = Math.floor(r / 3600); r -= h * 3600;
    const m = Math.floor(r / 60), s = r - m * 60;
    $('cj').textContent = j; $('ch').textContent = deux(h); $('cm').textContent = deux(m); $('cs').textContent = deux(s);

    const detail = $('prochaine-detail'); detail.innerHTML = '';
    const loc = D.heureLocaleSiDifferente(prochaine.debut);
    detail.append(D.el('b', { text: cap(D.formatJourHeure(prochaine.debut)) }), ' (heure de Bruxelles' + (loc ? ', ' + loc : '') + ')');
    if (now < prochaine.inscriptions_debut) {
      detail.append(D.el('br'), `Inscriptions dès le ${D.formatDate(prochaine.inscriptions_debut, { weekday: 'long', day: 'numeric', month: 'long' })}.`);
    }
  }
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

  /* ---------------- 3. Taux de réussite ---------------- */
  function afficherReussite(stats) {
    const lignes = (stats || []).filter(x => x.joueurs_termines > 0).sort((a, b) => a.niveau - b.niveau);
    const ok = lignes.length === 10;
    $('reussite-attente').hidden = ok; $('reussite-donnees').hidden = !ok;
    if (!ok) return;
    const n10 = lignes[9];
    const p = $('reussite-phrase'); p.innerHTML = '';
    if (n10.pct > 0) p.append('Seulement ', D.el('em', { text: D.pct(n10.pct, n10.pct < 10 ? 1 : 0) }), ' ont atteint le niveau 10.');
    else {
      const max = [...lignes].reverse().find(l => l.pct > 0);
      p.append('Personne n\'a encore atteint le niveau 10. ', max ? D.el('em', { text: `Record : niveau ${max.niveau}.` }) : '');
    }
    const ol = $('barres'); ol.innerHTML = '';
    lignes.forEach(l => {
      ol.append(D.el('li', { title: `${D.nombre(l.ont_atteint)} joueurs sur ${D.nombre(l.joueurs_termines)} ont atteint le niveau ${l.niveau}` },
        D.el('span', { text: `Niveau ${l.niveau}` }),
        D.el('span', { class: 'piste' }, D.el('span', { class: 'rempli', style: `width:${Math.max(0, Math.min(100, l.pct))}%` })),
        D.el('span', { class: 'val', text: D.pct(l.pct) })));
    });
    $('reussite-base').textContent = `Sur ${D.nombre(lignes[0].joueurs_termines)} joueurs qui ont terminé leur partie.`;
  }

  /* ---------------- 6. La carte : 1 000 cases (composant carte.js) ---------------- */
  const carte = D.creerCarte($('carte'), { bulle: $('bulle'), wrap: $('carte-wrap') });
  let guerre = [];           // lignes de guerre_pays (session affichée)

  function afficherGuerre(lignes) {
    guerre = lignes || [];
    $('carte-vide').hidden = carte.afficher(guerre);

    // Légende = tableau des points (lisible sans les couleurs)
    const tb = $('legende').tBodies[0]; tb.innerHTML = '';
    guerre.filter(l => l.points > 0).sort((a, b) => b.points - a.points).forEach((l, i) => {
      tb.append(D.el('tr', null,
        D.el('td', null, D.el('span', { class: 'pastille', style: `background:${l.couleur}` })),
        D.el('td', null, D.el('span', { class: 'rang', text: `${i + 1}.` }), `${l.drapeau} ${l.nom}`),
        D.el('td', null, D.el('span', { class: 'pts', text: `${D.nombre(l.points)} pts` }), D.el('span', { class: 'pc', text: D.pct(l.part_pct, 1) }))));
    });

    // 7. Pays le plus malin
    const eligibles = guerre.filter(l => l.eligible_malin && l.niveau_moyen != null).sort((a, b) => b.niveau_moyen - a.niveau_moyen);
    $('malin').hidden = !eligibles.length; $('malin-attente').hidden = !!eligibles.length;
    if (eligibles.length) {
      const m = eligibles[0];
      $('malin-nom').textContent = `${m.drapeau} ${m.nom}`;
      $('malin-detail').textContent = `Niveau moyen ${String(m.niveau_moyen).replace('.', ',')} sur ${D.nombre(m.joueurs_termines)} joueurs`;
    }
  }

  /* ---------------- 8. Top 10 des vitrines ---------------- */
  function afficherVitrines(liste) {
    const ol = $('vitrines'); ol.innerHTML = '';
    (liste || []).slice(0, 10).forEach((v, i) => {
      const url = D.lienSur(v.vitrine_lien); if (!url) return;
      const qui = D.el('div', { class: 'qui' }, D.el('b', { text: `${v.drapeau || ''} ${v.pseudo}` }), D.el('span', { text: v.vitrine_accroche || '' }));
      const logo = v.vitrine_logo && D.lienSur(v.vitrine_logo) ? D.el('img', { class: 'logo', src: v.vitrine_logo, alt: '', loading: 'lazy' }) : null;
      ol.append(D.el('li', null,
        D.el('span', { class: 'num', text: v.rang || i + 1 }),
        logo ? D.el('div', { style: 'display:flex;gap:10px;align-items:center;min-width:0' }, logo, qui) : qui,
        D.el('a', { class: 'aller', href: url, target: '_blank', rel: 'sponsored nofollow noopener', text: 'Voir ↗', 'aria-label': `Visiter ${D.domaine(url)}` })));
    });
    const n = ol.children.length;
    const libres = n === 0 ? 3 : (n < 10 ? 1 : 0);
    for (let k = 0; k < libres; k++) {
      ol.append(D.el('li', { class: 'libre' },
        D.el('span', { class: 'num', text: n + k + 1 }),
        D.el('div', { class: 'qui' }, D.el('b', { text: 'Place libre' }), D.el('span', { text: 'Ta vitrine ici : ton lien et ton accroche, vus par tous les joueurs.' })),
        D.el('a', { href: 'inscription.html', text: 'Je la veux' })));
    }
  }

  /* ---------------- Bandeau À la une & sponsor du jour ---------------- */
  function afficherUne(liste) {
    const r = $('une-rangee'); r.innerHTML = '';
    (liste || []).forEach(v => {
      const url = D.lienSur(v.lien); if (!url) return;
      r.append(D.el('a', { href: url, target: '_blank', rel: 'sponsored nofollow noopener' },
        v.logo && D.lienSur(v.logo) ? D.el('img', { src: v.logo, alt: '', loading: 'lazy' }) : null,
        D.el('span', null, D.el('b', { text: v.nom }), D.el('br'), v.accroche || '')));
    });
    $('une').hidden = !r.children.length;
  }
  function afficherSponsor(liste) {
    const auj = D.jourBruxelles(new Date());
    const s = (liste || []).find(x => x.jour === auj);
    const p = $('sponsor-jour'); p.innerHTML = '';
    p.hidden = !s; if (!s) return;
    const url = D.lienSur(s.lien);
    const nom = url ? D.el('a', { href: url, target: '_blank', rel: 'sponsored nofollow noopener', text: s.nom_affiche }) : D.el('b', { text: s.nom_affiche });
    p.append('La carte du jour présentée par ', nom);
    if (s.logo && D.lienSur(s.logo)) p.append(D.el('img', { src: s.logo, alt: '' }));
  }

  /* ---------------- 9. Compteurs ---------------- */
  function afficherCompteurs(st) {
    $('n-inscrits').textContent = D.nombre(st ? st.inscrits : 0);
    $('n-essais').textContent = D.nombre(st ? st.essais : 0);
    $('n-pays').textContent = D.nombre(st ? st.pays : 0);
  }

  /* ---------------- Chargement des données ---------------- */
  async function charger() {
    const s = sit && sit.affichee;
    if (D.demo) { const d = donneesDemo(); return appliquer(d); }
    if (!sb || !s) { afficherGuerre([]); afficherVitrines([]); afficherCompteurs(null); return; }
    const sessionStats = sit.enCours ? sit.enCours.id : (sit.derniere ? sit.derniere.id : s.id);
    const [g, st, stn, cl, une, sp] = await Promise.all([
      sb.from('guerre_pays').select('*').eq('session_id', s.id),
      sb.from('stats_publiques').select('*').eq('session_id', s.id).maybeSingle(),
      sb.from('stats_niveaux').select('*').eq('session_id', sessionStats),
      sb.from('classement_joueurs').select('pseudo,drapeau,rang,vitrine_lien,vitrine_accroche,vitrine_logo,paye_le')
        .eq('session_id', s.id).not('vitrine_lien', 'is', null)
        .order('rang', { ascending: true, nullsFirst: false }).order('paye_le', { ascending: true }).limit(10),
      sb.from('vitrines_une').select('*').eq('session_id', s.id).order('paye_le'),
      sb.from('sponsors_du_jour').select('*').eq('session_id', s.id)
    ]);
    [g, st, stn, cl, une, sp].forEach(r => { if (r.error) console.warn(r.error); });
    appliquer({ guerre: g.data, stats: st.data, niveaux: stn.data, vitrines: cl.data, une: une.data, sponsors: sp.data });
    chargerPalmares();
  }
  // Palmarès de la dernière session terminée : pays vainqueur et « Pays le plus malin » (figés à la clôture)
  async function chargerPalmares() {
    const { data } = await sb.from('palmares_sessions').select('nom, pays_nom, pays_drapeau, malin_nom, malin_drapeau')
      .order('fin', { ascending: false }).limit(1);
    const p = data && data[0], box = $('palmares-une');
    if (!p || !p.pays_nom) { box.hidden = true; return; }
    $('palmares-titre').textContent = `Palmarès de la ${p.nom.toLowerCase()}`;
    const l = $('palmares-lignes'); l.innerHTML = '';
    l.append(D.el('span', null, '🏆 Vainqueur de la Guerre des pays : ', D.el('b', { text: `${p.pays_drapeau} ${p.pays_nom}` })));
    if (p.malin_nom) l.append(D.el('br'), D.el('span', null, '🧠 Pays le plus malin : ', D.el('b', { text: `${p.malin_drapeau} ${p.malin_nom}` })));
    box.hidden = false;
  }
  function appliquer(d) {
    afficherGuerre(d.guerre || []);
    afficherReussite(d.niveaux);
    afficherVitrines(d.vitrines);
    afficherUne(d.une);
    afficherSponsor(d.sponsors);
    afficherCompteurs(d.stats);
  }

  /* ---------------- Temps réel ---------------- */
  function brancherDirect() {
    const badge = $('direct');
    if (D.demo) { badge.classList.add('actif'); $('direct-txt').textContent = 'Démo'; return; }
    if (!sb) { $('direct-txt').textContent = 'Hors ligne'; return; }
    let t;
    const relire = () => { clearTimeout(t); t = setTimeout(charger, 1200); };
    sb.channel('carte-direct')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'signaux_direct' }, relire)
      .subscribe(etat => { badge.classList.toggle('actif', etat === 'SUBSCRIBED'); });
    // Filet de sécurité : relecture toutes les 60 s quand la page est visible
    setInterval(() => { if (!document.hidden) charger(); }, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) relire(); });
  }

  /* ---------------- Fausses données (?demo=1) ---------------- */
  function donneesDemo() {
    const pts = { FR: 1840, BE: 1210, CI: 960, SN: 610, CA: 240, CH: 180, CM: 150, MA: 90, XX: 40 };
    const base = paysListe.length ? paysListe : C.paysSecours;
    const somme = Object.values(pts).reduce((a, b) => a + b, 0);
    const g = base.map(p => ({
      code: p.code, nom: p.nom, drapeau: p.drapeau, couleur: p.couleur,
      points: pts[p.code] || 0, inscrits: Math.round((pts[p.code] || 0) / 14),
      part_pct: +(100 * (pts[p.code] || 0) / somme).toFixed(2),
      joueurs_termines: Math.round((pts[p.code] || 0) / 15),
      niveau_moyen: { FR: 4.1, BE: 4.6, CI: 4.9, SN: 5.2, CA: 3.8, CH: 4.4 }[p.code] || null,
      eligible_malin: ['FR', 'BE', 'CI', 'SN', 'CA', 'CH'].includes(p.code)
    }));
    const pctN = [91, 78, 66, 52, 39, 27, 18, 9, 4, 1.6];
    const niveaux = pctN.map((p, i) => ({ niveau: i + 1, joueurs_termines: 312, ont_atteint: Math.round(312 * p / 100), pct: p }));
    const vitrines = [
      ['Mamadou_Dkr', '🇸🇳', 'Mes recettes de thieb en vidéo, simple et rapide'],
      ['LaBelgeQuiRit', '🇧🇪', 'Blagues belges 100 % maison, abonne-toi une fois !'],
      ['Koffi225', '🇨🇮', 'Ma boutique de wax fait main à Abidjan'],
      ['SophieLyon', '🇫🇷', 'Mon podcast sur la vie de parents débordés']
    ].map((v, i) => ({ pseudo: v[0], drapeau: v[1], vitrine_accroche: v[2], vitrine_lien: 'https://www.youtube.com/@LesZygos', rang: i + 1 }));
    return { guerre: g, niveaux, vitrines, une: [], sponsors: [{ jour: D.jourBruxelles(new Date()), nom_affiche: 'Ta marque ici', lien: null }],
      stats: { inscrits: 348, essais: 4127, pays: 9 } };
  }

  /* ---------------- Démarrage ---------------- */
  (async function demarrer() {
    sessions = await D.chargerSessions();
    majChrono();
    setInterval(majChrono, 1000);
    try { paysListe = await D.chargerPays(); } catch (e) { paysListe = C.paysSecours || []; }
    await charger();
    brancherDirect();
  })();
})();
