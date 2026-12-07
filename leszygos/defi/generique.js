/* Générique de fin de session (vidéo verticale 9:16) : défilement lent des pseudos.
   Paramètres : ?session=1  ?vitesse=90 (pixels par seconde, 20 à 400)  ?guides=1  ?demo=1 */
(function () {
  const D = window.Defi, sb = D.sb, $ = id => document.getElementById(id), el = D.el;
  const P = new URLSearchParams(location.search);
  const VITESSE = Math.min(400, Math.max(20, Number(P.get('vitesse')) || 90));
  if (P.get('guides') === '1') document.body.classList.add('guides');
  let anim = 0;

  function ajuster() {
    const s = Math.min(innerWidth / 1080, innerHeight / 1920);
    $('scene').style.transform = `translate(-50%,-50%) scale(${s})`;
  }
  addEventListener('resize', ajuster); ajuster();

  const duree = ms => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}`; };

  async function tousLesPseudos(id) {
    const out = [];
    for (let de = 0; de < 100000; de += 1000) {
      const { data, error } = await sb.from('generique_pseudos').select('pseudo, drapeau').eq('session_id', id).order('paye_le').range(de, de + 999);
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) break;
    }
    return out;
  }

  async function donnees() {
    if (D.demo) return demo();
    const sessions = await D.chargerSessions();
    const now = new Date();
    let s = sessions.find(x => String(x.id) === P.get('session'));
    if (!s) s = [...sessions].reverse().find(x => x.fin < now) || D.situation(sessions, now).affichee;
    if (!s) throw new Error('Aucune session');
    const [top, pal, guerre, malin, noms] = await Promise.all([
      sb.from('classement_joueurs').select('pseudo, drapeau, niveau_atteint, temps_total_ms, rang').eq('session_id', s.id)
        .not('rang', 'is', null).order('rang').order('paye_le').limit(10),
      sb.from('palmares_sessions').select('*').eq('session_id', s.id).maybeSingle(),
      sb.from('guerre_pays').select('nom, drapeau, points, rang').eq('session_id', s.id).eq('rang', 1).order('inscrits', { ascending: false }).limit(1),
      sb.from('pays_plus_malin').select('nom, drapeau, niveau_moyen').eq('session_id', s.id).maybeSingle(),
      tousLesPseudos(s.id)
    ]);
    // Palmarès figé à la clôture ; avant la clôture, les valeurs en direct
    const p = pal.data;
    return {
      session: s.nom,
      top: top.data || [],
      vainqueur: p && p.pays_nom ? { nom: p.pays_nom, drapeau: p.pays_drapeau, points: p.pays_points }
        : (guerre.data && guerre.data[0]) ? { nom: guerre.data[0].nom, drapeau: guerre.data[0].drapeau, points: guerre.data[0].points } : null,
      malin: p && p.malin_nom ? { nom: p.malin_nom, drapeau: p.malin_drapeau, niveau: p.malin_niveau }
        : malin.data ? { nom: malin.data.nom, drapeau: malin.data.drapeau, niveau: malin.data.niveau_moyen } : null,
      noms
    };
  }

  function construire(d) {
    const r = $('rouleau'); r.innerHTML = '';
    r.append(el('div', { class: 'bloc' },
      el('img', { src: '/leszygos/mascotte.png', alt: '' }),
      (() => { const h = el('h1'); h.innerHTML = 'Le Défi<br>Impossible<br>des <span>Zygos</span>'; return h; })(),
      el('p', { class: 'sous', text: d.session })));
    if (d.vainqueur) r.append(el('div', { class: 'bloc' }, el('h2', { text: 'Vainqueur de la Guerre des pays' }),
      el('div', { class: 'titre-pays' }, `${d.vainqueur.drapeau} ${d.vainqueur.nom}`, el('small', { text: `${D.nombre(d.vainqueur.points)} points` }))));
    if (d.malin) r.append(el('div', { class: 'bloc' }, el('h2', { text: 'Pays le plus malin' }),
      el('div', { class: 'titre-pays' }, `${d.malin.drapeau} ${d.malin.nom}`, el('small', { text: `niveau moyen ${String(d.malin.niveau).replace('.', ',')}` }))));
    if (d.top.length) r.append(el('div', { class: 'bloc' }, el('h2', { text: 'Le top 10' }),
      el('ol', { class: 'top' }, d.top.map(t => el('li', null, el('span', { class: 'r', text: t.rang }), el('span', { text: t.drapeau }),
        el('span', { class: 'n', text: t.pseudo }), el('span', { class: 'v', text: `niv. ${t.niveau_atteint} · ${duree(t.temps_total_ms)}` }))))));
    r.append(el('div', { class: 'bloc' }, el('h2', { text: `Merci aux ${D.nombre(d.noms.length)} joueurs` }),
      el('ul', { class: 'noms' }, d.noms.map(n => el('li', { text: `${n.drapeau} ${n.pseudo}` })))));
    r.append(el('div', { class: 'bloc', style: 'padding-bottom:120px' },
      (() => { const m = el('div', { class: 'merci' }); m.innerHTML = 'Rendez-vous à la<br><span>prochaine session</span> !'; return m; })(),
      el('div', { class: 'url', text: 'activityweb.be/leszygos/defi' })));
    $('info').textContent = `${d.noms.length} pseudos · ${VITESSE} px/s · R ou Espace pour relancer`;
  }

  function jouer() {
    cancelAnimationFrame(anim);
    const fen = $('rouleau').parentElement.clientHeight, h = $('rouleau').scrollHeight;
    const distance = fen + h, t0 = performance.now() + 800;
    document.body.classList.add('anime'); $('rejouer').hidden = true;
    const tic = t => {
      const y = fen - Math.max(0, (t - t0) / 1000) * VITESSE;
      $('rouleau').style.transform = `translateY(${y}px)`;
      if (fen - y < distance) anim = requestAnimationFrame(tic);
      else { document.body.classList.remove('anime'); $('rejouer').hidden = false; }
    };
    anim = requestAnimationFrame(tic);
  }
  $('rejouer').addEventListener('click', jouer);
  addEventListener('keydown', e => { if (e.key === 'r' || e.key === 'R' || e.key === ' ') { e.preventDefault(); jouer(); } });

  function demo() {
    const P0 = ['Zygomatique', 'Léa B.', 'Mamadou_K', 'JulieDu59', 'Koffi', 'Sarah', 'Max le Malin', 'Nadia', 'Tom', 'Awa', 'Pierre-Yves', 'Inès', 'Yanis', 'Chloé', 'Moussa'];
    const dr = ['🇫🇷', '🇧🇪', '🇨🇮', '🇸🇳', '🇨🇦', '🇨🇭'];
    const noms = Array.from({ length: 180 }, (_, i) => ({ pseudo: P0[i % P0.length] + (i >= P0.length ? ' ' + i : ''), drapeau: dr[i % dr.length] }));
    return { session: 'Session 1', vainqueur: { nom: 'France', drapeau: '🇫🇷', points: 1840 }, malin: { nom: 'Belgique', drapeau: '🇧🇪', niveau: 6.4 },
      top: noms.slice(0, 10).map((n, i) => Object.assign({ rang: i + 1, niveau_atteint: 10 - Math.floor(i / 3), temps_total_ms: 300000 + i * 17000 }, n)), noms };
  }

  (async function () {
    try {
      await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 2500))]);
      construire(await donnees());
      setTimeout(jouer, 600);
    } catch (e) {
      console.error(e);
      $('rouleau').innerHTML = '<div class="bloc"><h2>Données indisponibles</h2><p class="sous">Vérifie ta connexion puis recharge.</p></div>';
    }
  })();
})();
