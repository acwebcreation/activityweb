/* Mode Short : la carte passe de l'instantané choisi (hier par défaut) à la carte du jour, en ~15 s.
   Paramètres : ?depuis=hier|debut|AAAA-MM-JJ  ?duree=15  ?titre=Texte  ?guides=1 (zones de sécurité)  ?demo=1 */
(function () {
  const D = window.Defi, sb = D.sb, $ = id => document.getElementById(id), el = D.el;
  const P = new URLSearchParams(location.search);
  const DUREE = Math.min(60, Math.max(5, Number(P.get('duree')) || 15)) * 1000;
  const DEPUIS = (P.get('depuis') || 'hier').toLowerCase();
  if (P.get('guides') === '1') document.body.classList.add('guides');
  if (P.get('titre')) { $('titre').textContent = P.get('titre').slice(0, 60); }

  /* ---------------- Mise à l'échelle 9:16 ---------------- */
  function ajuster() {
    const s = Math.min(innerWidth / 1080, innerHeight / 1920);
    $('scene').style.transform = `translate(-50%,-50%) scale(${s})`;
  }
  addEventListener('resize', ajuster); ajuster();

  const carte = D.creerCarte($('carte'), { colonnes: () => [40, 25], marge: 24, tailleDrapeau: 46, redimensionnement: false });
  const fmtPts = n => new Intl.NumberFormat('fr-FR').format(Math.round(n));
  const fmtPct = n => new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n) + ' %';
  const lisse = k => k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;   // ease-in-out
  let A = null, B = null, ordre = [], vedette = null, suffixe = '', anim = 0;

  /* ---------------- « Jour X » ou « J-X avant le départ » ---------------- */
  function libelleJour(sit, s) {
    const now = new Date();
    if (sit.enCours && sit.enCours.id === s.id) return `Jour ${sit.jour}`;
    if (now < s.debut) {
      const j = Math.round((Date.parse(D.jourBruxelles(s.debut)) - Date.parse(D.jourBruxelles(now))) / 86400000);
      return j <= 0 ? 'Départ aujourd\'hui à 12 h' : j === 1 ? 'Départ demain à 12 h' : `J-${j} avant le départ`;
    }
    return 'Résultats finaux';
  }

  /* ---------------- Données ---------------- */
  function veille(jour) { const d = new Date(jour + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); }
  function etatDepuis(instantanes, aujourdhui) {
    // Renvoie { jour, lignes:{code:{points,part_pct,inscrits}} } ou null (= carte vide)
    const parJour = {};
    instantanes.forEach(x => { (parJour[x.jour] = parJour[x.jour] || {})[x.pays_code] = x; });
    const jours = Object.keys(parJour).sort();
    let cible = null;
    if (DEPUIS === 'debut') return { jour: null, lignes: {} };
    if (/^\d{4}-\d{2}-\d{2}$/.test(DEPUIS)) cible = jours.filter(j => j <= DEPUIS).pop();
    else { const hier = veille(aujourdhui); cible = jours.filter(j => j <= hier).pop(); }
    return cible ? { jour: cible, lignes: parJour[cible] } : { jour: null, lignes: {} };
  }
  function libelleSuffixe(jourDepart) {
    if (DEPUIS === 'debut' || !jourDepart) return 'depuis le début';
    if (DEPUIS === 'hier') return 'en 24 h';
    return 'depuis le ' + new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(jourDepart + 'T12:00:00Z'));
  }

  async function charger() {
    const sessions = await D.chargerSessions();
    const sit = D.situation(sessions, new Date());
    const s = sit.affichee;
    if (!s) throw new Error('Aucune session');
    $('jour').textContent = libelleJour(sit, s);
    const auj = D.jourBruxelles(new Date());
    let guerre, inst;
    if (D.demo) ({ guerre, inst } = demo(s.id, auj));
    else {
      const [g, i] = await Promise.all([
        sb.from('guerre_pays').select('code, nom, drapeau, couleur, points, part_pct, inscrits').eq('session_id', s.id),
        sb.from('carte_instantanes').select('jour, pays_code, points, part_pct, inscrits').eq('session_id', s.id).lt('jour', auj).order('jour')]);
      if (g.error) throw g.error;
      guerre = g.data || []; inst = i.data || [];
    }
    const dep = etatDepuis(inst, auj);
    suffixe = libelleSuffixe(dep.jour);
    B = guerre.map(l => Object.assign({}, l));
    A = guerre.map(l => { const x = dep.lignes[l.code]; return Object.assign({}, l, { points: x ? x.points : 0, part_pct: x ? Number(x.part_pct) : 0, inscrits: x ? x.inscrits : 0 }); });
    ordre = [...B].sort((a, b) => b.points - a.points || a.code.localeCompare(b.code)).map(l => l.code);
    // Le pays qui a le plus progressé (en part du territoire)
    vedette = null;
    B.forEach(b => { const a = A.find(x => x.code === b.code); const d = Number(b.part_pct) - Number(a.part_pct); if (d > 0.05 && (!vedette || d > vedette.delta)) vedette = { code: b.code, delta: d, l: b }; });
    // Top 5 du jour (lignes fixes, valeurs animées)
    const top = $('top5'); top.innerHTML = '';
    ordre.filter(c => B.find(l => l.code === c).points > 0).slice(0, 5).forEach((c, i) => {
      const l = B.find(x => x.code === c);
      top.append(el('li', { 'data-code': c }, el('span', { class: 'rg', text: i + 1 }), el('span', { class: 'dr', text: l.drapeau }),
        el('span', { class: 'nom', text: l.nom }), el('span', { class: 'val' }, el('b', { text: '0' }), el('small', { text: '0 %' }))));
    });
    $('vide').hidden = B.some(l => l.points > 0);
  }

  /* ---------------- Image par image ---------------- */
  function etatA(k, eclatA) {
    const lignes = B.map(b => { const a = A.find(x => x.code === b.code); return Object.assign({}, b, {
      points: a.points + (b.points - a.points) * k, part_pct: Number(a.part_pct) + (Number(b.part_pct) - Number(a.part_pct)) * k,
      inscrits: a.inscrits + (b.inscrits - a.inscrits) * k }); });
    carte.dessinerImmediat(lignes, { ordre, eclat: vedette && eclatA ? { code: vedette.code, a: eclatA } : null });
    $('top5').querySelectorAll('li').forEach(li => {
      const l = lignes.find(x => x.code === li.dataset.code);
      li.querySelector('b').textContent = fmtPts(l.points) + ' pts';
      li.querySelector('small').textContent = fmtPct(l.part_pct);
      li.classList.toggle('eclat', !!(vedette && eclatA > 0.2 && vedette.code === li.dataset.code));
    });
    $('compteur').textContent = fmtPts(lignes.reduce((s, l) => s + l.inscrits, 0));
  }

  function jouer() {
    cancelAnimationFrame(anim);
    document.body.classList.add('anime');
    $('rejouer').hidden = true;
    $('bandeau').classList.remove('visible');
    $('scene').classList.remove('go');
    etatA(0, 0);
    // Timeline : entrée (8 %), transformation (10 → 70 %), mise en avant du meilleur progrès (72 → 100 %)
    requestAnimationFrame(() => setTimeout(() => $('scene').classList.add('go'), 50));
    const t0 = performance.now();
    const tic = t => {
      const p = Math.min(1, (t - t0) / DUREE);
      const k = lisse(Math.min(1, Math.max(0, (p - 0.10) / 0.60)));
      let eclatA = 0;
      if (p >= 0.72 && vedette) {
        if (!$('bandeau').classList.contains('visible')) {
          $('bandeau').textContent = `${vedette.l.drapeau} ${vedette.l.nom} +${fmtPct(vedette.delta)} ${suffixe}`;
          $('bandeau').classList.add('visible');
        }
        eclatA = p < 0.98 ? 0.5 * (0.5 + 0.5 * Math.sin((t - t0) / 1000 * Math.PI * 4)) : 0;
      }
      etatA(k, eclatA);
      if (p < 1) anim = requestAnimationFrame(tic);
      else { document.body.classList.remove('anime'); $('rejouer').hidden = false; }
    };
    anim = requestAnimationFrame(tic);
  }
  $('rejouer').addEventListener('click', jouer);
  addEventListener('keydown', e => { if (e.key === 'r' || e.key === 'R' || e.key === ' ') { e.preventDefault(); jouer(); } });

  /* ---------------- Démo (?demo=1) : hier → aujourd'hui ---------------- */
  function demo(sessionId, auj) {
    const P0 = [['FR', '🇫🇷', 'France', '#3B82F6', 520, 610], ['BE', '🇧🇪', 'Belgique', '#FFD400', 300, 470], ['CI', '🇨🇮', 'Côte d\'Ivoire', '#FF7A1A', 280, 330],
      ['SN', '🇸🇳', 'Sénégal', '#16A34A', 150, 190], ['CA', '🇨🇦', 'Canada', '#D946EF', 60, 80], ['CH', '🇨🇭', 'Suisse', '#E63946', 40, 70], ['CM', '🇨🇲', 'Cameroun', '#8B5CF6', 30, 50], ['MA', '🇲🇦', 'Maroc', '#0D9488', 20, 20]];
    const sA = P0.reduce((s, x) => s + x[4], 0), sB = P0.reduce((s, x) => s + x[5], 0);
    const guerre = P0.map(([code, drapeau, nom, couleur, , b]) => ({ code, drapeau, nom, couleur, points: b, part_pct: +(100 * b / sB).toFixed(2), inscrits: Math.round(b / 11) }));
    const inst = P0.map(([code, , , , a]) => ({ jour: veille(auj), pays_code: code, points: a, part_pct: +(100 * a / sA).toFixed(2), inscrits: Math.round(a / 11) }));
    return { guerre, inst };
  }

  /* ---------------- Démarrage ---------------- */
  (async function () {
    try {
      await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 2500))]);
      await charger();
      setTimeout(jouer, 400);
    } catch (e) {
      console.error(e);
      $('vide').hidden = false; $('vide').textContent = 'Données indisponibles : vérifie ta connexion puis recharge.';
    }
  })();
})();
