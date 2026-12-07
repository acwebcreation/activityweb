/* Le Défi Impossible des Zygos — outils partagés par toutes les pages.
   Nécessite config.js (et, si Supabase est branché, le client Supabase via CDN). */
(function () {
  const C = window.DEFI_CONFIG || {};
  const params = new URLSearchParams(location.search);
  const demo = params.has('demo');
  const TZ = 'Europe/Brussels';

  let sb = null;
  if (!demo && C.supabaseUrl && C.supabaseAnonKey && window.supabase) {
    try {
      sb = window.supabase.createClient(C.supabaseUrl, C.supabaseAnonKey, {
        auth: { persistSession: true, detectSessionInUrl: true }
      });
    } catch (e) { console.warn('Supabase indisponible', e); }
  }

  /* ---------- Stockage local (toujours dans un try/catch) ---------- */
  const stockage = {
    lire(cle) { try { const v = localStorage.getItem(cle); return v ? JSON.parse(v) : null; } catch (e) { return null; } },
    ecrire(cle, val) { try { localStorage.setItem(cle, JSON.stringify(val)); return true; } catch (e) { return false; } }
  };

  /* ---------- Dates (toujours raisonnées à l'heure de Bruxelles) ---------- */
  function partsBruxelles(d) {
    const p = {};
    new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d).forEach(x => { p[x.type] = x.value; });
    return p;
  }
  function jourBruxelles(d) { const p = partsBruxelles(d); return `${p.year}-${p.month}-${p.day}`; }
  function ecartJours(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }

  function formatDate(d, opts) {
    return new Intl.DateTimeFormat('fr-FR', Object.assign({ timeZone: TZ }, opts)).format(d);
  }
  // « lundi 14 décembre à 12 h »
  function formatJourHeure(d) {
    const p = partsBruxelles(d);
    const jour = formatDate(d, { weekday: 'long', day: 'numeric', month: 'long' });
    const h = parseInt(p.hour, 10), m = p.minute;
    return `${jour} à ${h} h${m !== '00' ? ' ' + m : ''}`;
  }
  // Heure locale du visiteur si son fuseau n'est pas celui de Bruxelles
  function heureLocaleSiDifferente(d) {
    let tz; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return ''; }
    if (!tz || tz === TZ) return '';
    const loc = new Intl.DateTimeFormat('fr-FR', { hour: 'numeric', minute: '2-digit' }).format(d);
    const bxl = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(d);
    return loc === bxl ? '' : `soit ${loc.replace(':', ' h ')} chez toi`;
  }

  /* ---------- Sessions : en cours, prochaine, à afficher ---------- */
  function normaliserSessions(liste) {
    return liste.map(s => Object.assign({}, s, {
      inscriptions_debut: new Date(s.inscriptions_debut), inscriptions_fin: new Date(s.inscriptions_fin),
      debut: new Date(s.debut), fin: new Date(s.fin)
    })).sort((a, b) => a.debut - b.debut);
  }
  function situation(sessions, now) {
    now = now || new Date();
    const enCours = sessions.find(s => s.debut <= now && now <= s.fin) || null;
    const prochaine = sessions.find(s => s.debut > now) || null;
    const passees = sessions.filter(s => s.fin < now);
    const derniere = passees.length ? passees[passees.length - 1] : null;
    let jour = null;
    if (enCours) jour = Math.min(7, Math.max(1, ecartJours(jourBruxelles(enCours.debut), jourBruxelles(now)) + 1));
    // Session dont on montre la carte et les inscrits :
    // celle en cours, sinon la prochaine dès que ses inscriptions sont ouvertes, sinon la dernière jouée.
    let affichee = enCours;
    if (!affichee && prochaine && prochaine.inscriptions_debut <= now) affichee = prochaine;
    if (!affichee) affichee = derniere || prochaine || sessions[0] || null;
    return { enCours, prochaine, derniere, jour, affichee };
  }

  /* ---------- Lecture des données ---------- */
  async function chargerSessions() {
    if (sb) {
      const { data, error } = await sb.from('sessions').select('*').eq('est_test', false).order('debut');
      if (!error && data && data.length) return normaliserSessions(data);
      if (error) console.warn(error);
    }
    return normaliserSessions(C.sessionsSecours || []);
  }
  async function chargerPays() {
    if (sb) {
      const { data, error } = await sb.from('pays').select('code,nom,drapeau,couleur,ordre').order('ordre');
      if (!error && data && data.length) return data;
    }
    return C.paysSecours || [];
  }

  /* ---------- Partage (Web Share API, puis copie du lien) ---------- */
  function toast(msg) {
    let t = document.querySelector('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('visible');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('visible'), 2600);
  }
  async function copier(texte) {
    try { await navigator.clipboard.writeText(texte); return true; } catch (e) { /* on tente l'ancienne méthode */ }
    try {
      const ta = document.createElement('textarea'); ta.value = texte; ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy'); ta.remove(); return ok;
    } catch (e) { return false; }
  }
  async function partager({ titre, texte, url }) {
    if (navigator.share) {
      try { await navigator.share({ title: titre, text: texte, url }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    if (await copier(`${texte} ${url}`)) toast('Lien copié ! Colle-le dans WhatsApp 😉');
    else window.prompt('Copie ce lien et envoie-le :', url);
  }

  /* ---------- Petits outils ---------- */
  function el(tag, attrs, ...enfants) {
    const n = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else n.setAttribute(k, v);
    }
    enfants.flat().forEach(e => { if (e != null) n.append(e.nodeType ? e : document.createTextNode(String(e))); });
    return n;
  }
  const nombre = n => new Intl.NumberFormat('fr-FR').format(n || 0);
  const pct = (n, dec) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: dec == null ? 0 : dec }).format(n || 0) + ' %';
  function lienSur(url) { try { const u = new URL(url); return u.protocol === 'https:' ? u.href : null; } catch (e) { return null; } }
  function domaine(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; } }


  /* ---------- Parrainage : on retient ?ref=CODE (30 jours) ---------- */
  (function retenirRef() {
    const ref = (params.get('ref') || '').trim().toUpperCase();
    if (/^[A-Z0-9]{6,12}$/.test(ref)) stockage.ecrire('defiZygos.ref', { code: ref, le: Date.now() });
  })();
  function codeParrainage() {
    const r = stockage.lire('defiZygos.ref');
    return r && r.code && Date.now() - (r.le || 0) < 30 * 86400000 ? r.code : '';
  }

  /* ---------- Appel d'une Edge Function (réponse JSON, même en cas d'erreur) ---------- */
  async function appeler(nom, corps) {
    if (!C.supabaseUrl || !C.supabaseAnonKey) return { ok: false, status: 0, data: { erreur: 'Service indisponible.' } };
    let jeton = C.supabaseAnonKey;
    if (sb) { try { const { data } = await sb.auth.getSession(); if (data && data.session) jeton = data.session.access_token; } catch (e) { /* visiteur */ } }
    try {
      const r = await fetch(`${C.supabaseUrl}/functions/v1/${nom}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: C.supabaseAnonKey, Authorization: `Bearer ${jeton}` },
        body: JSON.stringify(corps || {})
      });
      let data = null; try { data = await r.json(); } catch (e) { data = {}; }
      return { ok: r.ok, status: r.status, data };
    } catch (e) {
      return { ok: false, status: 0, data: { erreur: 'Connexion impossible. Vérifie ton réseau et réessaie.' } };
    }
  }

  /* ---------- Règles de validation (identiques au serveur) ---------- */
  const regles = {
    pseudo: /^[\p{L}\p{N} _.'-]{3,20}$/u,
    pseudoInterdit: /(zygo|admin|modérat|moderat|support|staff|officiel)/i,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,
    raccourcisseurs: ['bit.ly', 'bitly.com', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'v.gd', 'buff.ly', 'cutt.ly',
      'rebrand.ly', 'shorturl.at', 'tiny.cc', 'rb.gy', 's.id', 't.ly', 'bl.ink', 'lnkd.in', 'shorte.st', 'adf.ly',
      'bit.do', 'qrco.de', 'tr.im', 'x.co', 'soo.gd', 'clck.ru', 'urlz.fr', 'u.to', 'snip.ly', 'short.gy',
      'shorturl.com', 'surl.li', 'tiny.one', 'gg.gg', 'cli.re', 'lc.cx', 'kutt.it', 'chilp.it', 'ouo.io', 'shrtco.de']
  };
  const nettoyer = t => String(t || '').replace(/[\u0000-\u001F\u007F\u200B-\u200F\u2028-\u202E\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
  const longueur = t => [...t].length;
  function verifierLien(brut) {
    const t = String(brut || '').trim();
    if (!t) return 'Indique le lien de ta vitrine.';
    if (t.length > 300) return 'Ce lien est trop long (300 caractères maximum).';
    let u; try { u = new URL(t); } catch (e) { return 'Ce lien n\'est pas valide. Il doit commencer par https://'; }
    if (u.protocol !== 'https:') return 'Le lien doit commencer par https:// (site sécurisé).';
    if (u.username || u.password || (u.port && u.port !== '443')) return 'Ce lien n\'est pas accepté.';
    const h = u.hostname.toLowerCase().replace(/\.$/, '');
    if (!h.includes('.') || /^[\d.]+$/.test(h) || h.includes(':') || h === 'localhost' || h.endsWith('.local')) return 'Indique l\'adresse d\'un vrai site (ex. https://www.monsite.be).';
    const s = h.replace(/^www\./, '');
    if (regles.raccourcisseurs.some(r => s === r || s.endsWith('.' + r))) return 'Les liens raccourcis (bit.ly, tinyurl…) ne sont pas acceptés : colle l\'adresse complète.';
    return null;
  }
  // Session dans laquelle une inscription faite maintenant sera rangée (même règle que le serveur)
  function sessionInscription(sessions, now) {
    now = now || new Date();
    return sessions.find(s => now < s.inscriptions_fin && now < s.fin) || null;
  }

  window.Defi = { C, sb, demo, TZ, stockage, jourBruxelles, formatDate, formatJourHeure, heureLocaleSiDifferente,
    situation, chargerSessions, chargerPays, partager, copier, toast, el, nombre, pct, lienSur, domaine,
    codeParrainage, appeler, regles, nettoyer, longueur, verifierLien, sessionInscription };
})();
