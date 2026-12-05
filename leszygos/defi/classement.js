/* Classement : joueurs (podium, top 10, liste paginée), Guerre des pays, villes, palmarès. Temps réel. */
(function () {
  const D = window.Defi, sb = D.sb, $ = id => document.getElementById(id), el = D.el;
  const PAR_PAGE = 50;
  let sessions = [], session = null, onglet = 'joueurs', page = 0, total = 0, recherche = '';
  const carte = D.creerCarte($('carte'), { bulle: $('bulle'), wrap: $('carte-wrap') });

  const duree = ms => { if (ms == null) return ''; const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`; };
  const demarre = () => session && new Date() >= session.debut;
  const SELECT = 'pseudo, drapeau, pays_nom, ville, niveau_atteint, temps_total_ms, rang, partie_terminee, vitrine_lien, vitrine_accroche, paye_le';

  /* ---------------- Onglets (mémorisés dans l'adresse : #pays, #villes) ---------------- */
  function choisirOnglet(o, sansHash) {
    onglet = ['joueurs', 'pays', 'villes'].includes(o) ? o : 'joueurs';
    document.querySelectorAll('[data-onglet]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.onglet === onglet)));
    document.querySelectorAll('[data-panneau]').forEach(p => { p.hidden = p.dataset.panneau !== onglet; });
    if (!sansHash) history.replaceState(null, '', onglet === 'joueurs' ? location.pathname + location.search : '#' + onglet);
    charger();
  }
  document.querySelectorAll('[data-onglet]').forEach(b => b.addEventListener('click', () => choisirOnglet(b.dataset.onglet)));

  /* ---------------- Joueurs ---------------- */
  function vitrine(j) {
    const url = j.vitrine_lien && D.lienSur(j.vitrine_lien);
    if (!url) return null;
    return el('div', { class: 'vitrine' },
      el('span', null, el('em', { text: 'Sponsorisé' }), j.vitrine_accroche || D.domaine(url)),
      el('a', { href: url, target: '_blank', rel: 'sponsored nofollow noopener', text: 'Voir ↗', 'aria-label': `Visiter ${D.domaine(url)} (lien sponsorisé)` }));
  }
  function ligne(j, numero) {
    const avant = !demarre();
    const sc = avant ? null
      : j.partie_terminee ? el('div', { class: 'sc' }, el('b', { text: `Niv. ${j.niveau_atteint}` }), el('small', { text: duree(j.temps_total_ms) }))
      : el('div', { class: 'sc attente' }, el('small', { text: 'pas encore terminé' }));
    return el('li', null,
      el('span', { class: 'rg', text: avant ? numero : (j.rang || '–') }),
      el('div', { class: 'qui' }, el('b', { text: `${j.drapeau || ''} ${j.pseudo}` }), el('small', { text: [j.ville, j.pays_nom].filter(Boolean).join(' · ') })),
      sc || el('span'), vitrine(j));
  }
  function podium(liste) {
    const box = $('podium'); box.innerHTML = '';
    const MED = ['🥇', '🥈', '🥉'];
    liste.slice(0, 3).forEach((j, i) => {
      box.append(el('div', { class: `p r${Math.min(3, j.rang || i + 1)}` },
        el('span', { class: 'med', text: MED[Math.min(2, (j.rang || i + 1) - 1)] }),
        el('div', { class: 'nom', text: `${j.drapeau || ''} ${j.pseudo}` }),
        el('div', { class: 'det', text: [j.ville, j.pays_nom].filter(Boolean).join(' · ') }),
        el('div', { class: 'score' }, el('span', null, el('b', { text: j.niveau_atteint }), ' /10'), el('span', { class: 'muted', text: duree(j.temps_total_ms) })),
        vitrine(j) ? el('div', { style: 'margin-top:8px' }, vitrine(j)) : null));
    });
    box.hidden = !box.children.length;
  }

  async function chargerJoueurs() {
    const avant = !demarre();
    $('avant-depart').hidden = !avant;
    if (avant) $('avant-titre').textContent = `Le classement démarre le ${D.formatJourHeure(session.debut)}`;
    $('titre-liste').innerHTML = '';
    $('titre-liste').append(avant ? 'Les ' : 'Tous les ', el('span', { text: avant ? 'inscrits' : 'joueurs' }));

    // Podium + top 10 (seulement une fois le jeu commencé)
    if (avant) { $('podium').hidden = true; $('bloc-top10').hidden = true; }
    else {
      const top = D.demo ? demo.joueurs().filter(j => j.rang).slice(0, 10)
        : ((await sb.from('classement_joueurs').select(SELECT).eq('session_id', session.id).not('rang', 'is', null)
          .order('rang').order('paye_le').limit(10)).data || []);
      podium(top);
      const ol = $('top10'); ol.innerHTML = '';
      top.slice(3).forEach(j => ol.append(ligne(j)));
      $('bloc-top10').hidden = top.length <= 3;
    }

    // Liste complète paginée (+ recherche)
    let lignes, n;
    if (D.demo) {
      const tous = demo.joueurs().filter(j => !recherche || j.pseudo.toLowerCase().includes(recherche.toLowerCase()));
      n = tous.length; lignes = tous.slice(page * PAR_PAGE, (page + 1) * PAR_PAGE);
    } else {
      let q = sb.from('classement_joueurs').select(SELECT, { count: 'exact' }).eq('session_id', session.id);
      if (recherche) q = q.ilike('pseudo', `%${recherche}%`);
      q = avant ? q.order('paye_le') : q.order('rang', { ascending: true, nullsFirst: false }).order('paye_le');
      const r = await q.range(page * PAR_PAGE, page * PAR_PAGE + PAR_PAGE - 1);
      if (r.error) console.warn(r.error);
      lignes = r.data || []; n = r.count || 0;
    }
    total = n;
    const ol = $('liste'); ol.innerHTML = '';
    ol.start = page * PAR_PAGE + 1;
    lignes.forEach((j, i) => ol.append(ligne(j, page * PAR_PAGE + i + 1)));
    if (!lignes.length) ol.append(el('li', { class: 'vide-liste', style: 'display:block', text: recherche ? 'Aucun pseudo ne correspond.' : 'Personne pour l\'instant. Le premier inscrit apparaîtra ici !' }));
    const pages = Math.max(1, Math.ceil(total / PAR_PAGE));
    $('pages').hidden = pages <= 1;
    $('page-txt').textContent = `Page ${page + 1} sur ${pages} · ${D.nombre(total)} ${avant ? 'inscrits' : 'joueurs'}`;
    $('prec').disabled = page === 0; $('suiv').disabled = page >= pages - 1;
  }
  $('prec').addEventListener('click', () => { if (page > 0) { page--; chargerJoueurs(); $('titre-liste').scrollIntoView({ behavior: 'smooth' }); } });
  $('suiv').addEventListener('click', () => { page++; chargerJoueurs(); $('titre-liste').scrollIntoView({ behavior: 'smooth' }); });
  let tRech;
  $('recherche').addEventListener('input', () => {
    clearTimeout(tRech);
    tRech = setTimeout(() => { recherche = D.nettoyer($('recherche').value).replace(/[%_*(),]/g, '').slice(0, 20); page = 0; chargerJoueurs(); }, 300);
  });

  /* ---------------- Pays ---------------- */
  async function chargerPays() {
    let g, malin;
    if (D.demo) { g = demo.pays(); malin = g.filter(x => x.eligible_malin).sort((a, b) => b.niveau_moyen - a.niveau_moyen)[0]; }
    else {
      const [rg, rm] = await Promise.all([
        sb.from('guerre_pays').select('*').eq('session_id', session.id),
        sb.from('pays_plus_malin').select('*').eq('session_id', session.id).maybeSingle()]);
      g = rg.data || []; malin = rm.data;
    }
    $('carte-vide').hidden = carte.afficher(g);
    const tb = $('table-pays'); tb.innerHTML = '';
    g.filter(l => l.points > 0).sort((a, b) => b.points - a.points).forEach((l, i) => tb.append(el('tr', null,
      el('td', { text: l.rang || i + 1 }),
      el('td', null, el('span', { class: 'pastille', style: `background:${l.couleur}` }), `${l.drapeau} ${l.nom}`),
      el('td', null, el('b', { text: D.nombre(l.points) })),
      el('td', { text: D.pct(l.part_pct, 1) }),
      el('td', { class: 'cache', text: D.nombre(l.inscrits) }),
      el('td', { class: 'cache', text: l.niveau_moyen != null ? String(l.niveau_moyen).replace('.', ',') : '–' }))));
    if (!tb.children.length) tb.append(el('tr', null, el('td', { colspan: '6', style: 'text-align:center;border-radius:10px', text: 'Aucun point pour l\'instant.' })));
    $('malin').hidden = !malin; $('malin-attente').hidden = !!malin;
    if (malin) {
      $('malin-nom').textContent = `${malin.drapeau} ${malin.nom}`;
      $('malin-detail').textContent = `Niveau moyen ${String(malin.niveau_moyen).replace('.', ',')} sur ${D.nombre(malin.joueurs_termines)} joueurs`;
    }
  }

  /* ---------------- Villes ---------------- */
  async function chargerVilles() {
    const v = D.demo ? demo.villes()
      : ((await sb.from('classement_villes').select('ville, drapeau, inscrits, niveau_moyen').eq('session_id', session.id)
        .order('inscrits', { ascending: false }).order('ville').limit(50)).data || []);
    const tb = $('table-villes'); tb.innerHTML = '';
    let rang = 0, prec = null;
    v.forEach((x, i) => {
      if (x.inscrits !== prec) { rang = i + 1; prec = x.inscrits; }
      tb.append(el('tr', null, el('td', { text: rang }), el('td', { text: `${x.drapeau || ''} ${x.ville}` }),
        el('td', null, el('b', { text: D.nombre(x.inscrits) })),
        el('td', { class: 'cache', text: x.niveau_moyen != null ? String(x.niveau_moyen).replace('.', ',') : '–' })));
    });
    $('villes-vide').hidden = v.length > 0;
  }

  /* ---------------- Palmarès ---------------- */
  async function chargerPalmares() {
    if (D.demo || !sb) return;
    const { data } = await sb.from('palmares_sessions').select('*').order('session_id', { ascending: false });
    const ul = $('palmares'); ul.innerHTML = '';
    (data || []).forEach(p => ul.append(el('li', null,
      el('b', { text: `${p.nom} · ${D.nombre(p.inscrits)} joueurs` }), el('br'),
      p.pays_nom ? `🏆 Guerre des pays : ${p.pays_drapeau} ${p.pays_nom} (${D.nombre(p.pays_points)} pts)` : '', p.pays_nom ? el('br') : null,
      p.malin_nom ? `👑 Pays le plus malin : ${p.malin_drapeau} ${p.malin_nom}` : '', p.malin_nom ? el('br') : null,
      p.champion ? `🥇 Champion : ${p.champion_drapeau || ''} ${p.champion} (niveau ${p.champion_niveau})` : '')));
    $('palmares-vide').hidden = !!ul.children.length;
  }

  /* ---------------- Chargement + temps réel ---------------- */
  let enCours = false, encore = false;
  async function charger() {
    if (!session) return;
    if (enCours) { encore = true; return; }
    enCours = true;
    try {
      if (onglet === 'joueurs') await chargerJoueurs();
      else if (onglet === 'pays') await chargerPays();
      else await chargerVilles();
      $('maj').textContent = 'Mis à jour à ' + new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(new Date());
    } catch (e) { console.warn(e); }
    enCours = false;
    if (encore) { encore = false; charger(); }
  }
  function brancherDirect() {
    const badge = $('direct');
    if (D.demo) { badge.classList.add('actif'); $('direct-txt').textContent = 'Démo'; return; }
    if (!sb) { $('direct-txt').textContent = 'Hors ligne'; return; }
    let t;
    const relire = () => { clearTimeout(t); t = setTimeout(charger, 1200); };
    sb.channel('classement-direct')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'signaux_direct' }, p => {
        if (!p.new || p.new.cle === 'session-' + session.id) relire();
      })
      .subscribe(etat => badge.classList.toggle('actif', etat === 'SUBSCRIBED'));
    setInterval(() => { if (!document.hidden) charger(); }, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) relire(); });
  }

  function choixSessions(sit) {
    const visibles = sessions.filter(s => s.inscriptions_debut <= new Date());
    const box = $('sessions'); box.innerHTML = '';
    box.hidden = visibles.length < 2;
    visibles.forEach(s => {
      const b = el('button', { type: 'button', 'aria-pressed': String(s.id === session.id), text: s.nom });
      b.addEventListener('click', () => { session = s; page = 0; choixSessions(sit); charger(); chargerPalmares(); });
      box.append(b);
    });
    $('sous').textContent = sit.enCours && sit.enCours.id === session.id ? `${session.nom} en cours · jour ${sit.jour} sur 7` : `${session.nom} · mis à jour en direct`;
  }

  /* ---------------- Données de démonstration (?demo=1) ---------------- */
  const demo = (function () {
    let cacheJ = null;
    const PAYS = [['FR', '🇫🇷', 'France', '#3B82F6', 64], ['BE', '🇧🇪', 'Belgique', '#FFD400', 41], ['CI', '🇨🇮', 'Côte d\'Ivoire', '#FF7A1A', 33], ['SN', '🇸🇳', 'Sénégal', '#16A34A', 21],
      ['CA', '🇨🇦', 'Canada', '#D946EF', 9], ['CH', '🇨🇭', 'Suisse', '#E63946', 7], ['CM', '🇨🇲', 'Cameroun', '#8B5CF6', 5], ['MA', '🇲🇦', 'Maroc', '#0D9488', 3]];
    const VILLES = { FR: ['Paris', 'Lyon', 'Marseille', 'Lille'], BE: ['Bruxelles', 'Liège', 'Namur', 'Charleroi'], CI: ['Abidjan', 'Bouaké'], SN: ['Dakar', 'Thiès'], CA: ['Montréal', 'Québec'], CH: ['Genève', 'Lausanne'], CM: ['Douala', 'Yaoundé'], MA: ['Casablanca'] };
    const NOMS = ['Koffi225', 'LaBelgeQuiRit', 'Mamadou_Dkr', 'SophieLyon', 'Zoé', 'Tonton Jojo', 'Mélo', 'Yasmine', 'Le Grand Phil', 'Awa', 'Bastien', 'Nono', 'Fatou', 'Kev', 'Julie.B', 'Moussa', 'Chloé', 'Ibra', 'Lulu', 'Max'];
    function joueurs() {
      if (cacheJ) return cacheJ;
      let graine = 7; const alea = () => (graine = (graine * 16807) % 2147483647) / 2147483647;
      const out = [];
      PAYS.forEach(([code, dr, nom, , n]) => { for (let i = 0; i < n; i++) {
        const fini = alea() < 0.8;
        out.push({ pseudo: NOMS[out.length % NOMS.length] + (out.length >= NOMS.length ? Math.floor(out.length / NOMS.length) : ''), drapeau: dr, pays_nom: nom, code,
          ville: VILLES[code][Math.floor(alea() * VILLES[code].length)], partie_terminee: fini,
          niveau_atteint: fini ? Math.min(10, Math.floor(Math.pow(alea(), 1.6) * 11)) : null, temps_total_ms: fini ? Math.round(120000 + alea() * 500000) : null,
          vitrine_lien: out.length % 4 === 0 ? 'https://www.youtube.com/@LesZygos' : null, vitrine_accroche: 'Ma chaîne de recettes faciles, abonne-toi !', paye_le: new Date(Date.now() - out.length * 3600000).toISOString() });
      } });
      out.sort((a, b) => (b.partie_terminee - a.partie_terminee) || (b.niveau_atteint - a.niveau_atteint) || (a.temps_total_ms - b.temps_total_ms));
      out.forEach((j, i) => { j.rang = j.partie_terminee ? i + 1 : null; });
      return (cacheJ = out);
    }
    function pays() {
      const j = joueurs(); const tot = {};
      j.forEach(x => { tot[x.code] = tot[x.code] || { pts: 0, n: 0, fin: 0, niv: 0 }; const t = tot[x.code]; t.n++; t.pts += 10 + (x.niveau_atteint || 0); if (x.partie_terminee) { t.fin++; t.niv += x.niveau_atteint; } });
      const somme = Object.values(tot).reduce((s, t) => s + t.pts, 0);
      return PAYS.map(([code, drapeau, nom, couleur]) => { const t = tot[code]; return { code, drapeau, nom, couleur, points: t.pts, inscrits: t.n, joueurs_termines: t.fin,
        niveau_moyen: t.fin ? +(t.niv / t.fin).toFixed(2) : null, part_pct: +(100 * t.pts / somme).toFixed(2), eligible_malin: t.fin >= 10 }; })
        .sort((a, b) => b.points - a.points).map((x, i) => Object.assign(x, { rang: i + 1 }));
    }
    function villes() {
      const m = {}; joueurs().forEach(j => { const k = j.ville; m[k] = m[k] || { ville: k, drapeau: j.drapeau, inscrits: 0 }; m[k].inscrits++; });
      return Object.values(m).sort((a, b) => b.inscrits - a.inscrits);
    }
    return { joueurs, pays, villes };
  })();

  /* ---------------- Démarrage ---------------- */
  (async function demarrer() {
    sessions = await D.chargerSessions();
    const sit = D.situation(sessions, new Date());
    session = sit.affichee;
    if (D.demo && session) session = Object.assign({}, session, { debut: new Date(Date.now() - 86400000) });
    if (!session) { $('liste').append(el('li', { class: 'vide-liste', style: 'display:block', text: 'Aucune session pour l\'instant.' })); return; }
    choixSessions(sit);
    choisirOnglet(location.hash.replace('#', ''), true);
    chargerPalmares();
    brancherDirect();
  })();
})();
