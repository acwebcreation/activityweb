/* Page merci : attend la confirmation du paiement (webhook Stripe) puis affiche le pack et le parrainage. */
(function () {
  const D = window.Defi, $ = id => document.getElementById(id);
  const id = new URLSearchParams(location.search).get('session_id') || '';
  const INTERVALLE = 2000, DUREE_MAX = 30000;
  let donnees = null;

  function montrer(sec) { ['attente', 'lent', 'invalide', 'ok'].forEach(s => { $(s).hidden = s !== sec; }); }

  if (!/^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(id)) { montrer('invalide'); return; }

  async function attendre() {
    montrer('attente');
    const debut = Date.now();
    while (Date.now() - debut < DUREE_MAX) {
      const r = await D.appeler('get-order', { session_id: id });
      if (r.ok && r.data && r.data.statut === 'confirme') return afficher(r.data);
      if (r.status === 400) return montrer('invalide');
      await new Promise(res => setTimeout(res, INTERVALLE));
    }
    montrer('lent');
  }

  function afficher(d) {
    donnees = d;
    montrer('ok');
    try { localStorage.removeItem('defiZygos.brouillon'); } catch (e) { /* rien */ }
    $('pseudo').textContent = d.pseudo;
    $('doublon').hidden = !d.doublon;
    const pack = $('pack');
    const nomPack = d.pack_nom || 'Pack Fêtes';
    if (d.lien_pack) { pack.href = d.lien_pack; pack.textContent = `🎁 Télécharger mon ${nomPack}`; }
    else if (d.pack_annonce) { pack.hidden = true; $('pack-note').textContent = `📅 ${d.pack_annonce} Tu le recevras par e-mail dès sa sortie.`; }
    else { pack.href = 'compte.html'; pack.textContent = `🎁 Récupérer mon ${nomPack} dans mon espace`; }
    if (nomPack !== 'Pack Fêtes' && d.lien_pack) $('pack-note').textContent = 'Ce lien est valable 7 jours, ensuite retrouve-le dans ton espace.';
    const debut = d.session && d.session.debut ? new Date(d.session.debut) : null;
    $('session').textContent = d.session ? `Tu joues la ${d.session.nom.toLowerCase()} : départ le ${debut ? D.formatJourHeure(debut) : d.session.depart_texte} (heure de Bruxelles)` : '';
    $('drapeau').textContent = d.pays.drapeau || '🚩';
    $('points-titre').textContent = d.doublon ? `${d.pays.nom}, merci pour ta fidélité !` : `${d.pays.nom} vient de gagner 10 points !`;
    $('points-detail').textContent = d.pays.points != null
      ? `Total actuel : ${D.nombre(d.pays.points)} points${d.pays.rang ? ` · ${d.pays.rang === 1 ? '1er' : d.pays.rang + 'e'} dans la Guerre des pays` : ''}.`
      : 'Regarde ton pays avancer sur la carte de l\'accueil.';
    const ref = $('ref'); ref.textContent = d.lien_parrainage; ref.href = d.lien_parrainage;
    confettis();
  }

  $('inviter').addEventListener('click', () => {
    if (!donnees) return;
    D.partager({
      titre: 'Le Défi Impossible des Zygos',
      texte: `Je viens de m'inscrire au Défi Impossible des Zygos ${donnees.pays.drapeau || ''} 10 niveaux, 3 vies, peu de gens iront au bout. Tu viens défendre ton pays ?`,
      url: donnees.lien_parrainage
    });
  });
  $('ref').addEventListener('click', async (e) => {
    e.preventDefault();
    if (donnees && await D.copier(donnees.lien_parrainage)) D.toast('Lien copié !');
  });
  $('reessayer').addEventListener('click', attendre);

  function confettis() {
    const box = D.el('div', { class: 'confetti', 'aria-hidden': 'true' });
    const couleurs = ['#FF7A1A', '#2D9CFF', '#FFD400', '#16A34A', '#E63946', '#ffffff'];
    for (let i = 0; i < 60; i++) {
      box.append(D.el('i', { style: `left:${Math.random() * 100}%;background:${couleurs[i % couleurs.length]};animation-delay:${Math.random() * 0.8}s;animation-duration:${2 + Math.random() * 1.6}s` }));
    }
    document.body.append(box);
    setTimeout(() => box.remove(), 4500);
  }

  attendre();
})();
