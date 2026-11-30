/* Essai gratuit : 5 questions, 20 s, 3 vies. Correction dans le navigateur (essai seulement !). */
(function () {
  const D = window.Defi, sb = D.sb, $ = id => document.getElementById(id);
  const DUREE = 20, VIES = 3, CLE = 'defiZygos.essai.v1';

  const PHRASES = [
    'Zéro pointé… mais avec panache. On dira que tu testais le chrono. 😅',
    'Une bonne réponse. Ton cerveau était encore en mode avion, on va dire. ✈️',
    '2 sur 5. Tu chauffes doucement… comme un radiateur en janvier. 🔥',
    '3 sur 5 ! Honnête. Tu peux le raconter à table, personne ne vérifiera. 😏',
    '4 sur 5 ! Le niveau 10 commence à transpirer. 💦',
    'Sans faute ! Bon… c\'était l\'échauffement. La vraie partie t\'attend. 😈'
  ];
  // Répartition estimée tant qu'il y a peu d'essais enregistrés (en % pour 0 à 5 bonnes réponses)
  const ESTIMATION = [3, 7, 15, 27, 30, 18];

  let questions = [], pays = null, i = 0, score = 0, vies = VIES, debut = 0, raf = 0, repondu = false;

  /* ---------- Écran 1 : pays ---------- */
  async function initPays() {
    const liste = await D.chargerPays();
    const box = $('pays');
    liste.forEach(p => {
      const b = D.el('button', { type: 'button', 'aria-pressed': 'false', 'data-code': p.code },
        D.el('span', { class: 'dr', text: p.drapeau }), D.el('span', { text: p.nom }));
      b.addEventListener('click', () => {
        box.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', 'false'));
        b.setAttribute('aria-pressed', 'true');
        pays = p;
        D.stockage.ecrire('defiZygos.pays', p.code);
        $('go').disabled = false;
        $('go').textContent = `C'est parti pour ${p.drapeau} ${p.nom} !`;
      });
      box.append(b);
    });
    const dernier = D.stockage.lire('defiZygos.pays');
    const btn = dernier && box.querySelector(`[data-code="${dernier}"]`);
    if (btn) btn.click();
  }

  async function chargerQuestions() {
    const r = await fetch('data/essai.json', { cache: 'no-cache' });
    const j = await r.json();
    return j.questions;
  }

  /* ---------- Écran 2 : questions ---------- */
  function montrer(id) {
    ['ecran-pays', 'ecran-question', 'ecran-fin'].forEach(e => { $(e).hidden = e !== id; });
    window.scrollTo(0, 0);
  }
  function coeurs(n) {
    const f = document.createDocumentFragment();
    for (let k = 0; k < VIES; k++) f.append(D.el('span', { class: k < n ? '' : 'perdue', text: '❤️' }));
    return f;
  }
  function melanger(t) { const a = t.slice(); for (let k = a.length - 1; k > 0; k--) { const r = Math.floor(Math.random() * (k + 1)); [a[k], a[r]] = [a[r], a[k]]; } return a; }

  function poserQuestion() {
    const q = questions[i];
    repondu = false;
    $('vies').replaceChildren(coeurs(vies));
    $('vies').setAttribute('aria-label', `${vies} vie${vies > 1 ? 's' : ''} restante${vies > 1 ? 's' : ''}`);
    $('numero').textContent = `Question ${i + 1} / ${questions.length}`;
    $('enonce').textContent = q.question;
    $('verdict').hidden = true;
    const box = $('choix'); box.innerHTML = '';
    melanger(q.choix.map((texte, idx) => ({ texte, idx }))).forEach(c => {
      const b = D.el('button', { type: 'button', 'data-idx': c.idx, text: c.texte });
      b.addEventListener('click', () => repondre(c.idx));
      box.append(b);
    });
    debut = performance.now();
    cancelAnimationFrame(raf); raf = requestAnimationFrame(tic);
  }

  function tic(t) {
    if (repondu) return;
    const reste = Math.max(0, DUREE - (t - debut) / 1000);
    $('chrono-barre').style.width = (100 * reste / DUREE) + '%';
    const s = Math.ceil(reste);
    $('secondes').textContent = s;
    $('chrono').setAttribute('aria-valuenow', s);
    const urgent = reste <= 5;
    $('chrono').classList.toggle('urgent', urgent); $('secondes').classList.toggle('urgent', urgent);
    if (reste <= 0) return repondre(null);
    raf = requestAnimationFrame(tic);
  }

  function repondre(idx) {
    if (repondu) return;
    repondu = true; cancelAnimationFrame(raf);
    $('secondes').classList.remove('urgent');
    const q = questions[i];
    const ok = idx === q.bonne;
    if (ok) score++; else vies--;
    $('choix').querySelectorAll('button').forEach(b => {
      const n = +b.dataset.idx; b.disabled = true;
      if (n === q.bonne) b.classList.add('bon');          // essai seulement : on montre la bonne réponse
      else if (n === idx) b.classList.add('mauvais');
      else b.classList.add('attenue');
    });
    $('vies').replaceChildren(coeurs(vies));
    const v = $('verdict');
    v.className = 'verdict ' + (ok ? 'ok' : 'ko');
    $('verdict-titre').textContent = ok ? 'Bien joué ! ✅' : (idx === null ? 'Temps écoulé ! ⏰ −1 vie' : 'Raté ! ❌ −1 vie');
    $('verdict-texte').textContent = q.explication;
    const fini = vies <= 0 || i >= questions.length - 1;
    $('suivant').textContent = vies <= 0 ? 'Plus de vies… voir mon score' : (fini ? 'Voir mon score 🏁' : 'Question suivante →');
    v.hidden = false;
    if (navigator.vibrate && !ok) { try { navigator.vibrate(120); } catch (e) { /* rien */ } }
    setTimeout(() => $('suivant').focus({ preventScroll: true }), 50);
    v.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  $('suivant').addEventListener('click', () => {
    if (vies <= 0 || i >= questions.length - 1) return terminer();
    i++; poserQuestion();
  });

  /* ---------- Écran 3 : fin ---------- */
  async function terminer() {
    montrer('ecran-fin');
    $('score').textContent = score;
    $('vies-fin').replaceChildren(coeurs(vies));
    $('phrase').textContent = PHRASES[score];

    // Un seul score enregistré par appareil : le premier
    const deja = D.stockage.lire(CLE);
    $('deja').hidden = !deja;
    let enregistre = false;
    if (!deja) {
      D.stockage.ecrire(CLE, { score, vies, pays: pays && pays.code, le: new Date().toISOString() });
      if (sb) {
        const { error } = await sb.from('essais').insert({ score, vies_restantes: Math.max(0, vies), pays_code: pays ? pays.code : null });
        if (error) console.warn('Essai non enregistré', error); else enregistre = true;
      }
    }
    $('mieux-pct').textContent = D.pct(await percentile(score, enregistre));
  }

  // « Tu as fait mieux que X % » : part des essais avec un score plus bas (+ la moitié des ex aequo)
  async function percentile(s, inclureSoi) {
    let compte = [0, 0, 0, 0, 0, 0];
    if (sb) {
      const { data, error } = await sb.from('essais_repartition').select('score,nombre');
      if (!error && data) data.forEach(r => { compte[r.score] = r.nombre; });
      if (inclureSoi && compte[s] > 0) compte[s]--;      // on ne se compare pas à soi-même
    }
    const total = compte.reduce((a, b) => a + b, 0);
    // Peu de données : on mélange avec l'estimation (poids de 50 essais fictifs)
    const poids = Math.max(0, 50 - total) / 100;
    const mix = compte.map((c, k) => c + ESTIMATION[k] * poids);
    const tot = mix.reduce((a, b) => a + b, 0);
    let dessous = 0; for (let k = 0; k < s; k++) dessous += mix[k];
    const p = 100 * (dessous + mix[s] / 2) / tot;
    return Math.max(1, Math.min(99, Math.round(p)));
  }

  $('defier').addEventListener('click', () => {
    const url = new URL('essai.html', location.href).href.split('?')[0];
    D.partager({
      titre: 'Le Défi Impossible des Zygos',
      texte: `J'ai fait ${score}/5 à l'essai du Défi Impossible des Zygos ${pays ? pays.drapeau : ''}. Tu fais mieux ? 😏`,
      url
    });
  });

  $('rejouer').addEventListener('click', () => { i = 0; score = 0; vies = VIES; montrer('ecran-question'); poserQuestion(); });

  $('go').addEventListener('click', async () => {
    if (!pays) return;
    $('go').disabled = true;
    try { if (!questions.length) questions = await chargerQuestions(); }
    catch (e) { $('go').disabled = false; $('go').textContent = 'Oups, réessaie'; return; }
    i = 0; score = 0; vies = VIES;
    montrer('ecran-question'); poserQuestion();
    $('go').disabled = false;
  });

  initPays();
})();
