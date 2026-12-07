/* Carte de résultat à partager, dessinée dans le navigateur (canvas).
   Formats : story 1080×1920 (WhatsApp, Instagram, Facebook) et carré 1080×1080.
   Defi.carteResultat.dessiner(canvas, donnees, 'story' | 'carre')  → Promise
   Defi.carteResultat.fichier(donnees, format)                        → Promise<File>
   Defi.carteResultat.partager(donnees, { lien })                     → Promise<'partage'|'annule'|'impossible'>
   donnees : { pseudo, niveau, badge, drapeau, pays_nom, mieux_que_pct } */
(function () {
  const D = window.Defi;
  const NOIR = '#111111', ORANGE = '#FF7A1A', BLEU = '#2D9CFF', BLANC = '#FFFFFF', GRIS = '#B8B8B8';
  const BADGES = {
    bronze: { nom: 'BADGE BRONZE', c: '#D08A4E' }, argent: { nom: 'BADGE ARGENT', c: '#CFD6DE' },
    or: { nom: 'BADGE OR', c: '#FFD400' }, legende: { nom: 'BADGE LÉGENDE', c: ORANGE }, aucun: { nom: 'COURAGEUX', c: '#8A8A8A' }
  };
  const POLICE = "'Baloo 2', 'Poppins', 'Arial Rounded MT Bold', Arial, sans-serif";

  let mascotte; // Promise<HTMLImageElement|null>
  function chargerMascotte() {
    if (!mascotte) mascotte = new Promise(ok => {
      const img = new Image();
      img.onload = () => ok(img); img.onerror = () => ok(null);
      img.src = '/leszygos/mascotte.png';
    });
    return mascotte;
  }
  async function polices() {
    try { await Promise.race([Promise.all([document.fonts.load(`800 100px 'Baloo 2'`), document.fonts.load(`700 40px 'Poppins'`)]),
                              new Promise(r => setTimeout(r, 2500))]); } catch (e) { /* police de secours */ }
  }

  const texteMieux = d => d.mieux_que_pct == null
    ? 'Je fais partie des premiers à relever le défi. Et toi\u00a0?'
    : `Je fais mieux que ${d.mieux_que_pct} % des joueurs. Et toi\u00a0?`;

  function ajuster(ctx, texte, poids, taille, maxL) {
    let s = taille;
    do { ctx.font = `${poids} ${s}px ${POLICE}`; s -= 2; } while (ctx.measureText(texte).width > maxL && s > 20);
    return s + 2;
  }
  function lignes(ctx, texte, maxL) {
    const mots = texte.split(' '), out = []; let l = '';
    for (const m of mots) { const t = l ? l + ' ' + m : m; if (ctx.measureText(t).width > maxL && l) { out.push(l); l = m; } else l = t; }
    if (l) out.push(l); return out;
  }
  function pilule(ctx, x, y, w, h, couleur) {
    const r = h / 2; ctx.fillStyle = couleur; ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); ctx.fill();
  }

  async function dessiner(cv, d, format) {
    const story = format !== 'carre';
    const W = 1080, H = story ? 1920 : 1080;
    cv.width = W; cv.height = H;
    await polices();
    const img = await chargerMascotte();
    const ctx = cv.getContext('2d');
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    // Fond + halo orange discret
    ctx.fillStyle = NOIR; ctx.fillRect(0, 0, W, H);
    const g = ctx.createRadialGradient(W / 2, H * (story ? 0.55 : 0.5), 50, W / 2, H * (story ? 0.55 : 0.5), W * 0.8);
    g.addColorStop(0, 'rgba(255,122,26,0.22)'); g.addColorStop(1, 'rgba(255,122,26,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = ORANGE; ctx.lineWidth = 10; ctx.strokeRect(30, 30, W - 60, H - 60);

    const Y = story
      ? { titre1: 210, titre2: 300, img: 360, imgH: 330, pseudo: 820, label: 930, niveau: 1150, badge: 1210, pays: 1400, mieux: 1520, url: 1820 }
      : { titre1: 140, titre2: 205, img: null, imgH: 0, pseudo: 302, label: 370, niveau: 522, badge: 556, pays: 712, mieux: 792, url: 1000 };

    // Titre
    ctx.fillStyle = BLANC; ajuster(ctx, 'LE DÉFI IMPOSSIBLE', 800, story ? 104 : 72, story ? W - 140 : W - 220);
    ctx.fillText('LE DÉFI IMPOSSIBLE', W / 2, Y.titre1);
    ctx.fillStyle = ORANGE; ajuster(ctx, 'DES ZYGOS', 800, story ? 92 : 62, W - 220);
    ctx.fillText('DES ZYGOS', W / 2, Y.titre2);

    // Mascotte (story) ou petite mascotte dans le coin (carré), sinon logo texte
    if (img && story) {
      const h = Y.imgH, w = img.width * (h / img.height);
      ctx.drawImage(img, (W - w) / 2, Y.img, w, h);
    } else if (img) {
      const h = 110, w = img.width * (h / img.height);
      ctx.drawImage(img, 60, H - 60 - h - 38, w, h);
    } else if (story) {
      ctx.fillStyle = BLEU; ctx.font = `800 70px ${POLICE}`; ctx.fillText('LES ZYGOS', W / 2, Y.img + Y.imgH / 2 + 25);
    }

    // Pseudo
    ctx.fillStyle = BLANC; ajuster(ctx, d.pseudo, 800, story ? 96 : 80, W - 160);
    ctx.fillText(d.pseudo, W / 2, Y.pseudo);

    // NIVEAU 7/10
    ctx.fillStyle = GRIS; ctx.font = `800 ${story ? 56 : 46}px ${POLICE}`;
    ctx.fillText('NIVEAU', W / 2, Y.label);
    ctx.fillStyle = ORANGE; ctx.font = `800 ${story ? 250 : 190}px ${POLICE}`;
    ctx.fillText(`${d.niveau}/10`, W / 2, Y.niveau);

    // Badge
    const b = BADGES[d.badge] || BADGES.aucun;
    ctx.font = `800 ${story ? 50 : 42}px ${POLICE}`;
    const bw = ctx.measureText(b.nom).width + 90, bh = story ? 86 : 72;
    pilule(ctx, (W - bw) / 2, Y.badge, bw, bh, b.c);
    ctx.fillStyle = NOIR; ctx.fillText(b.nom, W / 2, Y.badge + bh * 0.68);

    // Pays
    ctx.fillStyle = BLANC; const tp = `${d.drapeau || ''} ${d.pays_nom || ''}`.trim();
    ajuster(ctx, tp, 700, story ? 70 : 56, W - 160); ctx.fillText(tp, W / 2, Y.pays);

    // « Je fais mieux que X % des joueurs. Et toi ? »
    ctx.fillStyle = BLANC; ctx.font = `700 ${story ? 58 : 44}px ${POLICE}`;
    lignes(ctx, texteMieux(d), W - 180).forEach((l, i) => ctx.fillText(l, W / 2, Y.mieux + i * (story ? 72 : 54)));

    // Adresse du site
    ctx.fillStyle = BLEU; ctx.font = `800 ${story ? 50 : 40}px ${POLICE}`;
    ctx.fillText('activityweb.be/leszygos/defi', W / 2, Y.url);
  }

  async function fichier(d, format) {
    const cv = document.createElement('canvas');
    await dessiner(cv, d, format);
    const blob = await new Promise(ok => cv.toBlob(ok, 'image/png'));
    return new File([blob], `defi-zygos-niveau-${d.niveau}-${format === 'carre' ? 'carre' : 'story'}.png`, { type: 'image/png' });
  }

  function texte(d) {
    const pct = d.mieux_que_pct == null ? '' : ` Seulement ${Math.max(0, 100 - d.mieux_que_pct)} % font mieux.`;
    return `J'ai atteint le niveau ${d.niveau}/10 au Défi Impossible des Zygos 😳${pct} Tu crois que tu peux me battre ?`;
  }

  // Partage natif avec l'image (téléphones), sinon on renvoie « impossible » (la page propose téléchargement + copie du lien)
  async function partager(d, { lien, format }) {
    try {
      const f = await fichier(d, format || 'story');
      const donnees = { files: [f], title: 'Le Défi Impossible des Zygos', text: `${texte(d)} ${lien}` };
      if (navigator.canShare && navigator.canShare(donnees)) {
        await navigator.share(donnees);
        return 'partage';
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return 'annule';
      console.warn('partage image', e);
    }
    return 'impossible';
  }

  async function telecharger(d, format) {
    const f = await fichier(d, format);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f); a.download = f.name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  D.carteResultat = { dessiner, fichier, partager, telecharger, texte, BADGES };
})();
