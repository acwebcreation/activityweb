// admin : toutes les actions de la page admin.html.
// Chaque appel vérifie que l'utilisateur connecté (lien magique) figure dans la table « admins ».
// Toute modification est notée dans admin_journal.
import { avantPropos, json, lireJson, supabaseServeur, utilisateurConnecte } from '../_shared/http.ts';
import { nettoyerPseudo, PSEUDO_RE, nettoyerTexte, longueur } from '../_shared/validation.ts';
import { envoyerBienvenue, envoyerPack, envoyerProgramme, envoyerRefusVitrine, lienConnexion, nouvelEnvoi, TypeProgramme } from '../_shared/envois.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

export const MOTIFS: Record<string, string> = {
  interdit: 'Le contenu du site n\'est pas autorisé (jeux d\'argent, contenu pour adultes, arnaque ou contenu illégal).',
  casse: 'Le lien ne fonctionne pas : la page est introuvable ou le site est inaccessible.',
  redirige: 'Le lien est raccourci ou redirige vers un autre site : indique l\'adresse finale complète.',
  vide: 'Le site est vide ou encore en construction.',
};

// deno-lint-ignore no-explicit-any
type Obj = Record<string, any>;
class Refus extends Error { constructor(msg: string, public statut = 400) { super(msg); } }

Deno.serve(async (req) => {
  const pre = avantPropos(req); if (pre) return pre;
  const user = await utilisateurConnecte(req);
  if (!user?.email) return json(req, { erreur: 'Connecte-toi.' }, 401);
  const sb = supabaseServeur();
  const email = user.email.toLowerCase();
  const { data: adm, error: eAdm } = await sb.from('admins').select('email').eq('email', email).maybeSingle();
  if (eAdm || !adm) {
    console.log(JSON.stringify({ evt: 'admin_refuse', email }));
    return json(req, { erreur: 'Accès refusé.' }, 403);
  }

  const f = await lireJson(req);
  if (!f || typeof f.action !== 'string') return json(req, { erreur: 'Requête invalide.' }, 400);
  const journal = (action: string, cible: string | null, details: Obj = {}) =>
    sb.from('admin_journal').insert({ admin: email, action, cible, details });

  try {
    const r = await traiter(f, journal, email);
    return json(req, r);
  } catch (e) {
    if (e instanceof Refus) return json(req, { erreur: e.message }, e.statut);
    console.error('admin', f.action, (e as Error).message);
    return json(req, { erreur: 'Erreur serveur : ' + ((e as Error).message ?? 'inconnue') }, 500);
  }
});

const uuid = (v: unknown) => { if (typeof v !== 'string' || !UUID_RE.test(v)) throw new Refus('Identifiant invalide.'); return v; };
const entier = (v: unknown) => { const n = Number(v); if (!Number.isSafeInteger(n) || n <= 0) throw new Refus('Identifiant invalide.'); return n; };
// deno-lint-ignore no-explicit-any
function verifier(r: { data: unknown; error: { message: string } | null }): any { if (r.error) throw new Error(r.error.message); return r.data; }

// deno-lint-ignore no-explicit-any
async function traiter(f: Obj, journal: (a: string, c: string | null, d?: Obj) => any, admin: string): Promise<Obj> {
  const sb = supabaseServeur();
  switch (f.action) {
    case 'moi':
      return { admin: true };

    /* ---------------- Vitrines ---------------- */
    case 'vitrines': {
      const statut = ['en_attente', 'validee', 'refusee'].includes(f.statut) ? f.statut : 'en_attente';
      const data = verifier(await sb.from('vitrines')
        .select('id, lien, accroche, statut, motif_refus, cree_le, maj_le, modere_le, joueur:joueur_id!inner (id, pseudo, email, ville, session_id, statut_paiement, pays:pays_code (nom, drapeau))')
        .eq('statut', statut).eq('joueur.statut_paiement', 'paye')
        .order('maj_le', { ascending: statut === 'en_attente' }).limit(200));
      const { count } = await sb.from('vitrines').select('id, joueur:joueur_id!inner (statut_paiement)', { count: 'exact', head: true })
        .eq('statut', 'en_attente').eq('joueur.statut_paiement', 'paye');
      return { vitrines: data, en_attente: count ?? 0 };
    }
    case 'vitrine_valider': {
      const id = uuid(f.id);
      const v = verifier(await sb.from('vitrines').update({ statut: 'validee', motif_refus: null, modere_le: new Date().toISOString() })
        .eq('id', id).select('id, joueur_id, lien').single());
      await journal('vitrine_validee', id, { lien: v.lien });
      return { ok: true };
    }
    case 'vitrine_refuser': {
      const id = uuid(f.id);
      let motif = MOTIFS[f.motif as string];
      if (f.motif === 'autre') {
        motif = nettoyerTexte(f.texte);
        if (!motif || longueur(motif) > 300) throw new Refus('Écris le motif (300 caractères maximum).');
      }
      if (!motif) throw new Refus('Choisis un motif.');
      const v = verifier(await sb.from('vitrines').update({ statut: 'refusee', motif_refus: motif, modere_le: new Date().toISOString() })
        .eq('id', id).select('id, joueur_id, lien').single());
      const envoye = await envoyerRefusVitrine(v.joueur_id, motif);
      await journal('vitrine_refusee', id, { lien: v.lien, motif, email_envoye: envoye });
      return { ok: true, email_envoye: envoye };
    }

    /* ---------------- Joueurs ---------------- */
    case 'joueurs': {
      const recherche = typeof f.recherche === 'string' ? f.recherche.slice(0, 80) : '';
      return { joueurs: verifier(await sb.rpc('admin_joueurs', { p_recherche: recherche, p_limite: 100 })) };
    }
    case 'joueur_bienvenue': {
      const id = uuid(f.joueur_id);
      const j = verifier(await sb.from('joueurs').select('id, email, statut_paiement').eq('id', id).single());
      if (j.statut_paiement !== 'paye') throw new Refus('Ce joueur n\'a pas (ou plus) d\'inscription payée.');
      const emailId = await nouvelEnvoi(id, 'bienvenue', j.email);
      const ok = await envoyerBienvenue(id, emailId, await lienConnexion(j.email));
      await journal('bienvenue_renvoyee', id, { ok });
      if (!ok) throw new Refus('L\'envoi a échoué (voir « E-mails en échec »).', 502);
      return { ok: true };
    }
    case 'joueur_pseudo': {
      const id = uuid(f.joueur_id);
      const pseudo = nettoyerPseudo(f.pseudo);
      if (!PSEUDO_RE.test(pseudo)) throw new Refus('3 à 20 caractères : lettres, chiffres, espace, tiret, point, apostrophe.');
      const avant = verifier(await sb.from('joueurs').select('pseudo').eq('id', id).single());
      const r = await sb.from('joueurs').update({ pseudo }).eq('id', id);
      if (r.error) {
        if (/duplicate|unique/i.test(r.error.message)) throw new Refus('Ce pseudo est déjà pris dans cette session.', 409);
        throw new Error(r.error.message);
      }
      await journal('pseudo_modifie', id, { avant: avant.pseudo, apres: pseudo });
      return { ok: true, pseudo };
    }
    case 'joueur_rembourse':
    case 'joueur_reactiver': {
      const id = uuid(f.joueur_id);
      const statut = f.action === 'joueur_rembourse' ? 'rembourse' : 'paye';
      verifier(await sb.from('joueurs').update({ statut_paiement: statut }).eq('id', id).select('id').single());
      await journal(f.action === 'joueur_rembourse' ? 'marque_rembourse' : 'reactive', id);
      return { ok: true, statut };
    }
    case 'joueur_generique': {
      const id = uuid(f.joueur_id);
      const au = f.au_generique === true;
      verifier(await sb.from('joueurs').update({ au_generique: au }).eq('id', id).select('id').single());
      await journal(au ? 'generique_affiche' : 'generique_masque', id);
      return { ok: true, au_generique: au };
    }

    /* ---------------- E-mails en échec ---------------- */
    case 'emails_echec': {
      const bloque = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      const data = verifier(await sb.from('emails_envois')
        .select('id, type, destinataire, statut, erreur, tentatives, cree_le, maj_le, joueur:joueur_id (id, pseudo, session_id)')
        .or(`statut.eq.erreur,and(statut.eq.en_attente,cree_le.lt.${bloque})`)
        .order('cree_le', { ascending: false }).limit(100));
      return { emails: data };
    }
    case 'email_renvoyer': {
      const id = entier(f.id);
      const e = verifier(await sb.from('emails_envois').select('id, type, joueur_id, destinataire').eq('id', id).single());
      if (!e.joueur_id) throw new Refus('E-mail sans joueur associé.');
      let ok = false;
      if (e.type === 'bienvenue') ok = await envoyerBienvenue(e.joueur_id, id, await lienConnexion(e.destinataire));
      else if (e.type === 'vitrine_refusee') {
        const v = verifier(await sb.from('vitrines').select('motif_refus').eq('joueur_id', e.joueur_id).single());
        ok = await envoyerRefusVitrine(e.joueur_id, v.motif_refus || 'Ta vitrine doit être corrigée.', id);
      } else if (e.type === 'pack') ok = (await envoyerPack(e.joueur_id, id)).ok;
      else if (['cest_parti', 'relance', 'resultats'].includes(e.type)) ok = (await envoyerProgramme(e.type as TypeProgramme, e.joueur_id, id)).ok;
      else throw new Refus('Type d\'e-mail inconnu.');
      await journal('email_renvoye', String(id), { type: e.type, ok });
      if (!ok) throw new Refus('Nouvel échec de l\'envoi. Vérifie la clé Brevo et l\'adresse.', 502);
      return { ok: true };
    }

    /* ---------------- Statistiques ---------------- */
    case 'stats': {
      const session = f.session_id ? entier(f.session_id) : null;
      return { stats: verifier(await sb.rpc('admin_stats', { p_session: session })) };
    }

    /* ---------------- Sessions ---------------- */
    case 'sessions':
      return { sessions: verifier(await sb.rpc('admin_sessions')) };
    case 'session_enregistrer': {
      const id = entier(f.id);
      if (id > 99) throw new Refus('Numéro de session invalide.');
      for (const k of ['inscriptions_debut', 'inscriptions_fin', 'debut', 'fin']) if (!DATE_RE.test(String(f[k] ?? ''))) throw new Refus('Date invalide : ' + k);
      const txt = (v: unknown, max: number) => { const t = nettoyerTexte(v); if (longueur(t) > max) throw new Refus('Texte trop long.'); return t || null; };
      const r = verifier(await sb.rpc('admin_enregistrer_session', {
        p_id: id, p_nom: txt(f.nom, 40), p_inscriptions_debut: f.inscriptions_debut, p_inscriptions_fin: f.inscriptions_fin,
        p_debut: f.debut, p_fin: f.fin, p_pack_path: txt(f.pack_path, 200), p_pack_nom: txt(f.pack_nom, 40),
        p_pack_description: txt(f.pack_description, 300), p_pack_annonce: txt(f.pack_annonce, 160),
      })) as Obj;
      if (r?.erreur) throw new Refus(r.erreur);
      await journal('session_enregistree', String(id), { ...f, action: undefined });
      return { ok: true };
    }
    case 'session_envoyer_pack': {
      // Par lots de 25 (la page rappelle tant qu'il en reste) : pack envoyé à ceux qui ne l'ont pas encore reçu
      const id = entier(f.session_id);
      const lot = verifier(await sb.from('joueurs').select('id').eq('session_id', id).eq('statut_paiement', 'paye')
        .is('pack_envoye_le', null).order('paye_le').limit(25));
      let envoyes = 0; const erreurs: string[] = [];
      for (const j of lot) {
        const r = await envoyerPack(j.id);
        if (r.ok) envoyes++;
        else { erreurs.push(r.erreur ?? 'erreur'); if (/pas encore déposé/.test(r.erreur ?? '')) break; }
      }
      const { count } = await sb.from('joueurs').select('id', { count: 'exact', head: true })
        .eq('session_id', id).eq('statut_paiement', 'paye').is('pack_envoye_le', null);
      await journal('pack_envoye', String(id), { envoyes, erreurs: erreurs.length });
      return { envoyes, erreurs, restants: count ?? 0, bloque: erreurs.length > 0 && envoyes === 0 };
    }

    /* ---------------- Parties ---------------- */
    case 'parties': {
      const id = entier(f.session_id);
      return { parties: verifier(await sb.rpc('admin_parties', { p_session: id })) };
    }
    case 'partie_autoriser': {
      // Panne avérée (prévu par le règlement) : l'ancienne partie est archivée, jamais supprimée
      const id = uuid(f.joueur_id);
      const motif = nettoyerTexte(f.motif);
      if (!motif || longueur(motif) > 300) throw new Refus('Indique le motif (panne constatée, 300 caractères maximum).');
      const r = verifier(await sb.rpc('admin_autoriser_partie', { p_joueur: id, p_motif: motif }));
      await journal('nouvelle_partie_autorisee', id, { motif, ...r });
      return { ok: true, ...r };
    }
    case 'stats_partie': {
      const id = entier(f.session_id);
      return { stats: verifier(await sb.rpc('admin_stats_partie', { p_session: id })) };
    }
    case 'partie_test': {
      const r = verifier(await sb.rpc('admin_partie_test', { p_email: admin, p_pays: 'BE' }));
      await journal('partie_test', r.joueur_id);
      return { ok: true, joueur_id: r.joueur_id };
    }
    case 'test_inscrire': {
      // Inscrit le compte admin (gratuitement) à la session de test et lui envoie l'e-mail de bienvenue
      const joueurId = verifier(await sb.rpc('admin_joueur_test', { p_email: admin, p_pays: 'BE' })) as string;
      const emailId = await nouvelEnvoi(joueurId, 'bienvenue', admin);
      const ok = await envoyerBienvenue(joueurId, emailId, await lienConnexion(admin));
      await journal('test_inscrit', joueurId, { bienvenue: ok });
      return { ok: true, joueur_id: joueurId, bienvenue: ok };
    }
    case 'test_reinitialiser': {
      const r = verifier(await sb.rpc('admin_reinitialiser_test'));
      await journal('test_reinitialise', '99', r);
      return { ok: true, ...r };
    }
    case 'taches_lancer': {
      // Lance tout de suite la tâche programmée (sans attendre le prochain quart d'heure)
      const { data: conf } = await sb.from('taches_config').select('cle').eq('id', 1).single();
      const rep = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/taches`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-taches-cle': conf!.cle }, body: '{}',
      });
      const bilan = await rep.json().catch(() => ({ erreur: 'Réponse illisible' }));
      await journal('taches_lancees', null, { statut: rep.status });
      return { ok: rep.ok, bilan };
    }
    case 'taches_etat': {
      const { data } = await sb.from('taches_config').select('derniere_execution, dernier_bilan').eq('id', 1).single();
      return { taches: data };
    }
    case 'generique_csv': {
      const id = entier(f.session_id);
      const lignes = verifier(await sb.from('generique_pseudos').select('pseudo, pays_code, paye_le').eq('session_id', id).order('paye_le'));
      const champ = (v: string) => /[",;\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
      const csv = ['pseudo;pays'].concat(lignes.map((l: Obj) => `${champ(l.pseudo)};${l.pays_code}`)).join('\r\n');
      await journal('generique_exporte', String(id), { lignes: lignes.length });
      return { csv, lignes: lignes.length };
    }

    case 'journal':
      return { journal: verifier(await sb.from('admin_journal').select('*').order('le', { ascending: false }).limit(50)) };

    default:
      throw new Refus('Action inconnue.');
  }
}
