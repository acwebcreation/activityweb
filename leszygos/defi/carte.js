/* Carte de la Guerre des pays : 1 000 cases réparties au prorata des points.
   Composant partagé par l'accueil, le classement et le mode Short.
   Usage : const carte = Defi.creerCarte(canvas, { bulle, colonnes });
           carte.afficher(lignes)                 → avec petite animation des cases qui changent
           carte.dessinerImmediat(lignes, opts)   → dessin direct (animations image par image) */
(function () {
  const D = window.Defi;
  const TOTAL = 1000;

  // Courbe de Gilbert (Hilbert généralisée aux rectangles) : en suivant cet ordre,
  // chaque bloc continu de cases forme une zone compacte → frontières bien nettes.
  function gilbert(w, h) {
    const pts = [];
    function gen(x, y, ax, ay, bx, by) {
      const W = Math.abs(ax + ay), H = Math.abs(bx + by);
      const dax = Math.sign(ax), day = Math.sign(ay), dbx = Math.sign(bx), dby = Math.sign(by);
      if (H === 1) { for (let i = 0; i < W; i++) { pts.push([x, y]); x += dax; y += day; } return; }
      if (W === 1) { for (let i = 0; i < H; i++) { pts.push([x, y]); x += dbx; y += dby; } return; }
      let ax2 = Math.floor(ax / 2), ay2 = Math.floor(ay / 2), bx2 = Math.floor(bx / 2), by2 = Math.floor(by / 2);
      const W2 = Math.abs(ax2 + ay2), H2 = Math.abs(bx2 + by2);
      if (2 * W > 3 * H) {
        if ((W2 % 2) && (W > 2)) { ax2 += dax; ay2 += day; }
        gen(x, y, ax2, ay2, bx, by);
        gen(x + ax2, y + ay2, ax - ax2, ay - ay2, bx, by);
      } else {
        if ((H2 % 2) && (H > 2)) { bx2 += dbx; by2 += dby; }
        gen(x, y, bx2, by2, ax2, ay2);
        gen(x + bx2, y + by2, ax, ay, bx - bx2, by - by2);
        gen(x + (ax - dax) + (bx2 - dbx), y + (ay - day) + (by2 - dby), -bx2, -by2, -(ax - ax2), -(ay - ay2));
      }
    }
    if (w >= h) gen(0, 0, w, 0, 0, h); else gen(0, 0, 0, h, w, 0);
    return pts;
  }

  // Répartition des 1 000 cases au plus fort reste (le total fait toujours 1 000).
  // ordre (facultatif) : liste de codes pays qui fixe l'ordre des territoires (utile pour les animations).
  function repartir(lignes, ordre) {
    const actifs = lignes.filter(l => l.points > 0);
    const somme = actifs.reduce((s, l) => s + l.points, 0);
    if (!somme) return [];
    const parts = actifs.map(l => { const exact = TOTAL * l.points / somme; return { l, n: Math.floor(exact), reste: exact % 1 }; });
    let manque = TOTAL - parts.reduce((s, p) => s + p.n, 0);
    [...parts].sort((a, b) => b.reste - a.reste).forEach(p => { if (manque > 0) { p.n++; manque--; } });
    const rang = c => { const i = ordre ? ordre.indexOf(c) : -1; return i < 0 ? 999 : i; };
    return parts.filter(p => p.n > 0).sort(ordre
      ? (a, b) => rang(a.l.code) - rang(b.l.code) || a.l.code.localeCompare(b.l.code)
      // Le plus gros pays d'abord ; à égalité, ordre stable par code
      : (a, b) => b.l.points - a.l.points || a.l.code.localeCompare(b.l.code));
  }

  function creerCarte(canvas, opts) {
    opts = opts || {};
    const ctx = canvas.getContext('2d');
    const colonnes = opts.colonnes || (large => large ? [40, 25] : [25, 40]);
    let grille = null, proprio = [], ancien = [], lignes = [], animDebut = 0, eclat = null;

    function preparer() {
      const largeur = canvas.parentElement.clientWidth;
      if (largeur < 60) return false;   // carte masquée (onglet fermé) : on redessinera plus tard
      const [cols, rows] = colonnes(largeur >= 600, largeur);
      if (!grille || grille.cols !== cols || grille.rows !== rows) grille = { cols, rows, ordre: gilbert(cols, rows) };
      const dispo = largeur - (opts.marge == null ? 16 : opts.marge);
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      grille.cell = dispo / cols; grille.gap = grille.cell > 10 ? 2 : 1;
      canvas.width = Math.round(dispo * dpr); canvas.height = Math.round(grille.cell * rows * dpr);
      canvas.style.height = (grille.cell * rows) + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return true;
    }
    function proprios(ls, ordre) {
      const out = [];
      repartir(ls, ordre).forEach(p => { for (let i = 0; i < p.n; i++) out.push(p.l.code); });
      while (out.length < TOTAL) out.push(null);
      return out;
    }
    const couleurDe = code => { const p = lignes.find(g => g.code === code); return p && p.couleur ? p.couleur : '#262626'; };
    function arrondi(x, y, w, h, r) { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); ctx.fill(); }

    function peindre(k) {
      const { cell, gap, ordre, cols, rows } = grille;
      ctx.clearRect(0, 0, cols * cell, rows * cell);
      const r = Math.min(3, cell * 0.22);
      for (let i = 0; i < ordre.length; i++) {
        const [x, y] = ordre[i];
        const code = proprio[i];
        const change = code !== ancien[i] && k < 1;
        ctx.globalAlpha = change ? 0.35 + 0.65 * k : 1;
        ctx.fillStyle = code ? couleurDe(code) : (opts.fond || '#1f1f1f');
        arrondi(x * cell + gap / 2, y * cell + gap / 2, cell - gap, cell - gap, r);
        if (change && k < 0.5) { ctx.globalAlpha = 0.6 * (1 - k * 2); ctx.fillStyle = '#ffffff'; arrondi(x * cell + gap / 2, y * cell + gap / 2, cell - gap, cell - gap, r); }
        if (eclat && code === eclat.code && eclat.a > 0) { ctx.globalAlpha = eclat.a; ctx.fillStyle = '#ffffff'; arrondi(x * cell + gap / 2, y * cell + gap / 2, cell - gap, cell - gap, r); }
      }
      ctx.globalAlpha = 1;
      drapeaux();
    }
    // Un drapeau au cœur de chaque territoire assez grand : l'identité ne repose pas que sur la couleur
    function drapeaux() {
      const { cell, ordre } = grille;
      const zones = {};
      proprio.forEach((code, i) => { if (!code || !ordre[i]) return; (zones[code] = zones[code] || []).push(ordre[i]); });
      Object.entries(zones).forEach(([code, cases]) => {
        if (cases.length < 12) return;
        const cx = cases.reduce((s, c) => s + c[0], 0) / cases.length, cy = cases.reduce((s, c) => s + c[1], 0) / cases.length;
        let best = cases[0], dmin = Infinity;
        cases.forEach(c => { const d = (c[0] - cx) ** 2 + (c[1] - cy) ** 2; if (d < dmin) { dmin = d; best = c; } });
        const p = lignes.find(g => g.code === code); if (!p || !p.drapeau) return;
        const taille = Math.max(14, Math.min(cell * 2.6, (opts.tailleDrapeau || 34) * Math.sqrt(cases.length / 250) + 12));
        ctx.font = `${taille}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 6;
        ctx.fillText(p.drapeau, (best[0] + 0.5) * cell, (best[1] + 0.5) * cell);
        ctx.shadowBlur = 0;
      });
    }
    function boucle(t) {
      if (!grille || !grille.pret) return;
      const k = Math.min(1, (t - animDebut) / 700);
      peindre(k);
      if (k < 1) requestAnimationFrame(boucle);
    }

    function afficher(ls) {
      lignes = ls || [];
      ancien = proprio.length ? proprio : new Array(TOTAL).fill(null);
      proprio = proprios(lignes);
      eclat = null;
      if (grille) grille.pret = false;
      if (preparer()) grille.pret = true;
      animDebut = performance.now();
      requestAnimationFrame(boucle);
      return proprio.some(Boolean);
    }
    function dessinerImmediat(ls, o) {
      o = o || {};
      lignes = ls || [];
      proprio = proprios(lignes, o.ordre);
      ancien = proprio;
      eclat = o.eclat || null;
      if (!grille || !grille.pret || o.redimensionner) { if (preparer()) grille.pret = true; }
      if (grille && grille.pret) peindre(1);
    }

    // Toucher une case → bulle avec le pays
    function caseSous(ev) {
      if (!grille) return -1;
      const rect = canvas.getBoundingClientRect();
      const ech = rect.width / (grille.cell * grille.cols);
      const x = Math.floor((ev.clientX - rect.left) / (grille.cell * ech)), y = Math.floor((ev.clientY - rect.top) / (grille.cell * ech));
      return grille.ordre.findIndex(c => c[0] === x && c[1] === y);
    }
    if (opts.bulle) {
      const b = opts.bulle, wrapEl = opts.wrap || canvas.parentElement;
      const montrer = ev => {
        const i = caseSous(ev);
        const code = i >= 0 ? proprio[i] : null;
        const p = code && lignes.find(g => g.code === code);
        if (!p) { b.hidden = true; return; }
        const wrap = wrapEl.getBoundingClientRect();
        b.textContent = `${p.drapeau} ${p.nom} · ${D.nombre(p.points)} pts · ${D.pct(p.part_pct, 1)}`;
        b.hidden = false;
        b.style.left = Math.max(90, Math.min(wrap.width - 90, ev.clientX - wrap.left)) + 'px';
        b.style.top = (ev.clientY - wrap.top) + 'px';
        clearTimeout(montrer._t); montrer._t = setTimeout(() => { b.hidden = true; }, 2500);
      };
      canvas.addEventListener('pointerdown', montrer);
      canvas.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') montrer(e); });
      canvas.addEventListener('pointerleave', () => { b.hidden = true; });
    }
    if (opts.redimensionnement !== false) {
      let t; window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => { if (grille && preparer()) { grille.pret = true; peindre(1); } }, 150); });
    }
    return { afficher, dessinerImmediat, preparer };
  }

  D.creerCarte = creerCarte;
  D.repartirCarte = repartir;
})();
