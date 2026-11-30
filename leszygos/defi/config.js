/* =====================================================================
   RÉGLAGES DU DÉFI IMPOSSIBLE — le seul fichier à modifier à la main.
   ---------------------------------------------------------------------
   1) Colle ici l'adresse et la clé « anon public » de ton projet Supabase
      (Supabase > Project Settings > API).
      ⚠️ JAMAIS la clé « service_role » : elle ne doit apparaître nulle part
      dans le site.
   2) Tant que ces deux champs sont vides, le site fonctionne quand même
      avec les dates ci-dessous (sans compteurs ni carte en direct).
   Astuce test : ajoute ?demo=1 à l'adresse d'une page pour voir la carte
   et les classements remplis avec de fausses données.
   ===================================================================== */
window.DEFI_CONFIG = {
  supabaseUrl: "",       // ex. "https://abcdefghijkl.supabase.co"
  supabaseAnonKey: "",   // ex. "eyJhbGciOi..." (clé anon public)

  youtube: "https://www.youtube.com/@LesZygos",
  siteUrl: "https://www.activityweb.be/leszygos/defi/",

  // Lien « Marques et créateurs : contactez-nous » (mailto:… ou page de contact).
  // Vide = le texte s'affiche sans lien.
  contactMarques: "",

  // Utilisées seulement si Supabase n'est pas encore branché.
  // Heures de Bruxelles écrites avec leur décalage (+01:00 en hiver).
  sessionsSecours: [
    { id: 1, nom: "Session 1",
      inscriptions_debut: "2026-12-05T00:00:00+01:00", inscriptions_fin: "2026-12-20T23:59:59+01:00",
      debut: "2026-12-14T12:00:00+01:00", fin: "2026-12-20T23:59:59+01:00" },
    { id: 2, nom: "Session 2",
      inscriptions_debut: "2026-12-21T00:00:00+01:00", inscriptions_fin: "2027-01-03T23:59:59+01:00",
      debut: "2026-12-28T12:00:00+01:00", fin: "2027-01-03T23:59:59+01:00" }
  ],
  paysSecours: [
    { code: "FR", nom: "France",         drapeau: "🇫🇷", couleur: "#3B82F6" },
    { code: "BE", nom: "Belgique",       drapeau: "🇧🇪", couleur: "#FFD400" },
    { code: "CI", nom: "Côte d'Ivoire",  drapeau: "🇨🇮", couleur: "#FF7A1A" },
    { code: "SN", nom: "Sénégal",        drapeau: "🇸🇳", couleur: "#16A34A" },
    { code: "CH", nom: "Suisse",         drapeau: "🇨🇭", couleur: "#E63946" },
    { code: "CA", nom: "Canada",         drapeau: "🇨🇦", couleur: "#D946EF" },
    { code: "MA", nom: "Maroc",          drapeau: "🇲🇦", couleur: "#0D9488" },
    { code: "CM", nom: "Cameroun",       drapeau: "🇨🇲", couleur: "#8B5CF6" },
    { code: "LU", nom: "Luxembourg",     drapeau: "🇱🇺", couleur: "#7DD3FC" },
    { code: "TN", nom: "Tunisie",        drapeau: "🇹🇳", couleur: "#FB7185" },
    { code: "DZ", nom: "Algérie",        drapeau: "🇩🇿", couleur: "#A3E635" },
    { code: "CD", nom: "RD Congo",       drapeau: "🇨🇩", couleur: "#B45309" },
    { code: "XX", nom: "Autre pays",     drapeau: "🌍", couleur: "#A3A3A3" }
  ]
};
