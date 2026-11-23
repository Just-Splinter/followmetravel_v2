/**
 * Icônes « Voyage » (Tabler, MIT) : jeu choisi et rangé pour l'agence, avec un
 * libellé français (infobulle, recherche). Les noms sont ceux de Tabler
 * (`tabler:<nom>`). Le dessin de ces icônes est embarqué dans le site
 * (travelIcons.gen.js, généré par `npm run icons:gen`) ; les autres icônes
 * Tabler restent disponibles dans la fenêtre de choix (onglet « Toutes »)
 * et leur dessin est enregistré avec la donnée (`iconData`).
 */
export const TRAVEL_GROUPS = [
  {
    key: "transport",
    label: "Transport",
    icons: [
      ["plane", "Avion"], ["plane-departure", "Départ"], ["plane-arrival", "Arrivée"], ["plane-inflight", "Vol"],
      ["bus", "Bus"], ["car", "Voiture"], ["car-suv", "4x4"], ["train", "Train"], ["ship", "Bateau"],
      ["sailboat", "Voilier"], ["speedboat", "Bateau rapide"], ["helicopter", "Hélicoptère"], ["bike", "Vélo"],
      ["walk", "À pied"], ["steering-wheel", "Chauffeur"], ["road", "Route"], ["route", "Itinéraire"], ["gas-station", "Station"],
    ],
  },
  {
    key: "stay",
    label: "Hébergement",
    icons: [
      ["building", "Hôtel"], ["building-skyscraper", "Tour"], ["bed", "Lit"], ["bed-flat", "Chambre"], ["home", "Maison"],
      ["key", "Clé"], ["door", "Porte"], ["bath", "Bain"], ["air-conditioning", "Climatisation"], ["wifi", "Wi-Fi"],
      ["pool", "Piscine"], ["elevator", "Ascenseur"], ["armchair", "Salon"], ["bell-ringing", "Réception"],
    ],
  },
  {
    key: "food",
    label: "Repas",
    icons: [
      ["tools-kitchen-2", "Repas"], ["tools-kitchen", "Restaurant"], ["coffee", "Café"], ["cup", "Boisson"],
      ["glass-full", "Verre"], ["glass-cocktail", "Cocktail"], ["salad", "Salade"], ["soup", "Soupe"], ["meat", "Viande"],
      ["fish", "Poisson"], ["bread", "Pain"], ["egg-fried", "Petit-déjeuner"], ["ice-cream", "Glace"], ["cake", "Gâteau"],
      ["chef-hat", "Chef"], ["pizza", "Pizza"],
    ],
  },
  {
    key: "visit",
    label: "Visites & sorties",
    icons: [
      ["camera", "Photo"], ["map-pin", "Lieu"], ["map", "Carte"], ["compass", "Boussole"], ["building-arch", "Arche"],
      ["building-castle", "Château"], ["building-monument", "Monument"], ["building-church", "Église"], ["tower", "Tour"],
      ["building-eiffel-tower", "Tour Eiffel"], ["binoculars", "Excursion"], ["ticket", "Billet"], ["music", "Musique"],
      ["masks-theater", "Spectacle"], ["microphone-2", "Concert"], ["confetti", "Fête"], ["air-balloon", "Montgolfière"],
      ["shopping-bag", "Shopping"], ["building-store", "Boutique"], ["palette", "Art"], ["photo", "Paysage"], ["flag", "Guide"],
    ],
  },
  {
    key: "nature",
    label: "Nature & plage",
    icons: [
      ["beach", "Plage"], ["sun", "Soleil"], ["sunset", "Coucher de soleil"], ["umbrella", "Parasol"], ["mountain", "Montagne"],
      ["trees", "Forêt"], ["tree", "Arbre"], ["leaf", "Nature"], ["flower", "Fleur"], ["tent", "Camping"], ["campfire", "Feu de camp"],
      ["snowflake", "Neige"], ["cloud", "Nuage"], ["moon", "Nuit"], ["moon-stars", "Nuit étoilée"], ["paw", "Animaux"], ["horse", "Cheval"],
    ],
  },
  {
    key: "sport",
    label: "Sport & bien-être",
    icons: [
      ["swimming", "Natation"], ["ball-football", "Football"], ["golf", "Golf"], ["run", "Course"], ["yoga", "Yoga"],
      ["massage", "Massage"], ["heartbeat", "Santé"], ["scuba-mask", "Plongée"], ["ski-jumping", "Ski"], ["barbell", "Sport"],
    ],
  },
  {
    key: "omra",
    label: "Omra & religion",
    icons: [
      ["building-mosque", "Mosquée"], ["mosque", "Lieu de prière"], ["moon-stars", "Croissant"], ["book", "Livre"], ["book-2", "Coran"],
      ["pray", "Prière"], ["clock", "Horaire"], ["calendar", "Calendrier"], ["calendar-event", "Date"],
    ],
  },
  {
    key: "docs",
    label: "Documents & paiement",
    icons: [
      ["e-passport", "Passeport"], ["id", "Pièce d'identité"], ["id-badge-2", "Badge"], ["file-text", "Document"],
      ["file-certificate", "Visa"], ["license", "Contrat"], ["credit-card", "Carte bancaire"], ["cash", "Espèces"],
      ["receipt", "Reçu"], ["wallet", "Portefeuille"], ["coin", "Prix"], ["discount", "Réduction"], ["percentage", "Pourcentage"],
    ],
  },
  {
    key: "services",
    label: "Services & assistance",
    icons: [
      ["headset", "Assistance"], ["phone", "Téléphone"], ["message-circle", "Message"], ["brand-whatsapp", "WhatsApp"], ["mail", "E-mail"],
      ["user", "Personne"], ["users", "Groupe"], ["users-group", "Famille"], ["baby-carriage", "Bébé"], ["wheelchair", "Accessibilité"],
      ["shield-check", "Garantie"], ["lifebuoy", "Secours"], ["first-aid-kit", "Santé"], ["info-circle", "Information"],
      ["alert-triangle", "Attention"], ["language", "Langue"], ["world", "Monde"], ["luggage", "Bagage"], ["briefcase", "Valise"],
      ["backpack", "Sac à dos"],
    ],
  },
  {
    key: "marks",
    label: "Repères",
    icons: [
      ["circle-check", "Inclus"], ["check", "Coche"], ["square-check", "Case cochée"], ["x", "Non inclus"], ["circle-x", "Exclu"],
      ["star", "Étoile"], ["heart", "Coup de cœur"], ["gift", "Offert"], ["pin", "Épingle"], ["sparkles", "Nouveau"],
      ["crown", "Premium"], ["award", "Récompense"], ["thumb-up", "Recommandé"], ["bolt", "Rapide"], ["plus", "En plus"],
    ],
  },
];

/** Libellé français d'une icône du jeu Voyage (sinon ""). */
export const TRAVEL_LABELS = Object.fromEntries(TRAVEL_GROUPS.flatMap((g) => g.icons.map(([name, label]) => [name, label])));

/**
 * Emojis saisis avant la fenêtre de choix → icône équivalente. Un emoji absent
 * de cette liste reste affiché tel quel dans le dashboard (rien ne casse).
 */
export const EMOJI_TO_ICON = {
  "🎁": "gift", "✈️": "plane", "✈": "plane", "🛫": "plane-departure", "🛬": "plane-arrival", "🛏️": "bed", "🛏": "bed",
  "🧳": "luggage", "🚗": "car", "🚙": "car-suv", "🚌": "bus", "🚐": "bus", "🚆": "train", "🚢": "ship", "⛵": "sailboat",
  "🚤": "speedboat", "⛰️": "mountain", "⛰": "mountain", "🏔️": "mountain", "🎧": "headset", "✅": "circle-check", "✔️": "check",
  "☑️": "square-check", "❌": "x", "⭐": "star", "🌟": "sparkles", "✨": "sparkles", "📌": "pin", "📍": "map-pin", "📷": "camera",
  "📸": "camera", "🍽️": "tools-kitchen-2", "🍽": "tools-kitchen-2", "🍴": "tools-kitchen", "☕": "coffee", "🍳": "egg-fried",
  "🥘": "soup", "🍲": "soup", "🏨": "building", "🏢": "building", "🏠": "home", "🕌": "building-mosque", "🕋": "building-mosque",
  "🏖️": "beach", "🏝️": "beach", "⛱️": "umbrella", "☀️": "sun", "🌅": "sunset", "🌙": "moon", "🌴": "trees", "🌳": "tree",
  "🎫": "ticket", "🎟️": "ticket", "💳": "credit-card", "💵": "cash", "💰": "coin", "📄": "file-text", "📝": "file-text",
  "🛂": "e-passport", "🗺️": "map", "🧭": "compass", "🏛️": "building-monument", "🏰": "building-castle", "🏊": "swimming",
  "🎉": "confetti", "🛍️": "shopping-bag", "🎭": "masks-theater", "🎵": "music", "🎶": "music", "❤️": "heart", "ℹ️": "info-circle",
  "⚠️": "alert-triangle", "🔑": "key", "📶": "wifi", "📞": "phone", "📱": "phone", "💬": "message-circle", "✉️": "mail",
  "👥": "users", "👨‍👩‍👧": "users-group", "👨‍👩‍👧‍👦": "users-group", "👶": "baby-carriage", "♿": "wheelchair", "🛡️": "shield-check",
  "🏆": "award", "👑": "crown", "👍": "thumb-up", "⚡": "bolt", "🌍": "world", "🌎": "world", "🌐": "world", "🎒": "backpack",
  "💼": "briefcase", "🗓️": "calendar", "📅": "calendar", "⏰": "clock", "🕐": "clock", "🎈": "air-balloon", "🐎": "horse",
  "🏕️": "tent", "⛺": "tent", "🔥": "campfire", "❄️": "snowflake", "🤿": "scuba-mask", "⛳": "golf", "⚽": "ball-football",
  "🧘": "yoga", "💆": "massage", "📖": "book", "🙏": "pray", "🎨": "palette", "🏷️": "discount", "🧾": "receipt",
};

/**
 * Mots français (sans accents, minuscules) → fragments de noms Tabler, pour
 * chercher toutes les icônes en français (les noms Tabler sont en anglais).
 */
export const FR_KEYWORDS = {
  avion: ["plane"], vol: ["plane"], aeroport: ["plane", "building-airport"], depart: ["plane-departure", "door-exit"], arrivee: ["plane-arrival"],
  bus: ["bus"], navette: ["bus"], transfert: ["bus", "car", "transfer"], voiture: ["car"], taxi: ["car", "taxi"], train: ["train"],
  bateau: ["ship", "sailboat", "speedboat"], croisiere: ["ship", "sailboat"], velo: ["bike"], marche: ["walk"], route: ["road", "route"],
  hotel: ["building", "bed", "hotel"], chambre: ["bed", "door"], lit: ["bed"], maison: ["home"], cle: ["key"], bain: ["bath"],
  douche: ["bath"], climatisation: ["air-conditioning"], wifi: ["wifi"], piscine: ["pool", "swimming"], ascenseur: ["elevator"],
  repas: ["tools-kitchen", "salad"], restaurant: ["tools-kitchen"], diner: ["tools-kitchen", "glass"], dejeuner: ["tools-kitchen", "salad"],
  "petit-dejeuner": ["egg-fried", "coffee", "bread"], cafe: ["coffee"], the: ["cup"], boisson: ["cup", "glass"], cocktail: ["glass-cocktail"],
  viande: ["meat"], poisson: ["fish"], pain: ["bread"], gateau: ["cake"], glace: ["ice-cream"], chef: ["chef-hat"],
  photo: ["camera", "photo"], lieu: ["map-pin"], carte: ["map", "credit-card"], visite: ["binoculars", "building-monument", "map-pin"],
  excursion: ["binoculars", "map", "compass"], monument: ["building-monument", "building-arch"], chateau: ["building-castle"],
  musee: ["building-bank", "building-monument"], billet: ["ticket"], spectacle: ["masks-theater"], concert: ["microphone", "music"],
  musique: ["music"], fete: ["confetti", "glass-champagne"], soiree: ["moon", "glass-cocktail", "music"], shopping: ["shopping"],
  boutique: ["building-store", "shopping"], art: ["palette"], guide: ["flag", "user"], plage: ["beach"], mer: ["beach", "ripple", "ship"],
  soleil: ["sun"], parasol: ["umbrella"], montagne: ["mountain"], foret: ["trees"], nature: ["leaf", "trees"], fleur: ["flower"],
  camping: ["tent"], desert: ["sun", "tent"], neige: ["snowflake"], nuit: ["moon"], etoile: ["star"], animal: ["paw"], cheval: ["horse"],
  natation: ["swimming"], plongee: ["scuba-mask"], sport: ["barbell", "ball", "run"], golf: ["golf"], yoga: ["yoga"], massage: ["massage"],
  spa: ["massage", "bath"], sante: ["heartbeat", "first-aid-kit"], mosquee: ["mosque"], omra: ["mosque", "building-mosque"],
  priere: ["pray", "mosque"], coran: ["book"], livre: ["book"], heure: ["clock"], horaire: ["clock"], calendrier: ["calendar"], date: ["calendar"],
  passeport: ["passport"], identite: ["id"], visa: ["file-certificate", "passport"], document: ["file"], contrat: ["license", "file"],
  paiement: ["credit-card", "cash", "wallet"], argent: ["cash", "coin"], prix: ["coin", "tag"], reduction: ["discount", "percentage"],
  promo: ["discount", "percentage"], recu: ["receipt"], assistance: ["headset", "lifebuoy"], telephone: ["phone"], message: ["message"],
  email: ["mail"], personne: ["user"], groupe: ["users"], famille: ["users-group"], enfant: ["baby", "mood-kid"], bebe: ["baby"],
  accessibilite: ["wheelchair"], garantie: ["shield"], securite: ["shield", "lock"], assurance: ["shield", "umbrella"], info: ["info"],
  attention: ["alert"], langue: ["language"], monde: ["world"], bagage: ["luggage", "briefcase"], valise: ["luggage", "briefcase"],
  sac: ["backpack", "shopping-bag"], inclus: ["check"], coche: ["check"], non: ["x"], cadeau: ["gift"], offert: ["gift"], coeur: ["heart"],
  epingle: ["pin"], nouveau: ["sparkles"], premium: ["crown", "diamond"], recompense: ["award", "trophy"], recommande: ["thumb-up"],
  rapide: ["bolt"], plus: ["plus"], drapeau: ["flag"], tour: ["tower"],
};

/** Texte de recherche normalisé : minuscules, sans accents. */
export const foldText = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
