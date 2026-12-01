// Follow Me Traveller — pays de départ du lot 1 (Turquie, Tunisie, Sénégal, Malaisie,
// proposition de la note de vision du 19/11), créés EN BROUILLON :
//
//   DATABASE_URL=… node dist/cli/seed-traveller.js
//
// Rien n'est publié et aucune règle d'entrée n'est affirmée : statut « unknown »,
// jamais vérifié. L'équipe renseigne le statut, la source officielle et les pièces
// demandées, marque la règle « vérifiée », puis publie depuis le dashboard
// (Follow Me Traveller › Pays & visas). Rejoué, le script ne touche pas aux pays
// déjà présents (ON CONFLICT DO NOTHING) : les saisies de l'équipe sont gardées.
// Photos : Wikimedia Commons, licences libres, crédit obligatoire (hero_credit).
import { Pool } from "pg";

interface Seed {
  code: string;
  slug: string;
  name: { fr: string; en: string; ar: string };
  region: string;
  cities: string[];
  summary: { fr: string; en: string; ar: string };
  heroImage: string;
  heroCredit: string;
}

export const TRAVELLER_SEED: Seed[] = [
  {
    code: "TN",
    slug: "tunisie",
    name: { fr: "Tunisie", en: "Tunisia", ar: "تونس" },
    region: "Afrique du Nord",
    cities: ["Tunis", "Sidi Bou Saïd", "Hammamet", "Djerba"],
    summary: {
      fr: "La médina de Tunis, Carthage, les villages blancs et bleus et les plages de Hammamet, à deux heures de vol.",
      en: "The Tunis medina, Carthage, blue-and-white villages and the beaches of Hammamet, two hours away by plane.",
      ar: "مدينة تونس العتيقة وقرطاج والقرى البيضاء والزرقاء وشواطئ الحمامات، على بعد ساعتين بالطائرة.",
    },
    heroImage: "https://thumb.wikimedia.org/wikipedia/commons/thumb/2/29/Sidi_Bou_Said_Street_scene.JPG/960px-Sidi_Bou_Said_Street_scene.JPG",
    heroCredit: "Sidi Bou Said Street scene · Zinneke · CC BY-SA 3.0 · Wikimedia Commons",
  },
  {
    code: "SN",
    slug: "senegal",
    name: { fr: "Sénégal", en: "Senegal", ar: "السنغال" },
    region: "Afrique de l'Ouest",
    cities: ["Dakar", "Saint-Louis", "Saly", "Gorée"],
    summary: {
      fr: "Dakar et l'île de Gorée, Saint-Louis et son pont, les plages de la Petite-Côte.",
      en: "Dakar and Gorée island, Saint-Louis and its bridge, the beaches of the Petite-Côte.",
      ar: "دكار وجزيرة غوري، وسان لويس وجسرها، وشواطئ الساحل الصغير.",
    },
    heroImage: "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/48/Pont_Faidherbe_connecting_Sor_to_Ndar_in_Saint_Louis.jpg/960px-Pont_Faidherbe_connecting_Sor_to_Ndar_in_Saint_Louis.jpg",
    heroCredit: "Pont Faidherbe connecting Sor to Ndar in Saint Louis · Issathiome · CC BY-SA 4.0 · Wikimedia Commons",
  },
  {
    code: "MY",
    slug: "malaisie",
    name: { fr: "Malaisie", en: "Malaysia", ar: "ماليزيا" },
    region: "Asie du Sud-Est",
    cities: ["Kuala Lumpur", "Langkawi", "Penang"],
    summary: {
      fr: "Kuala Lumpur et ses tours, les plages de Langkawi et la cuisine de rue de Penang.",
      en: "Kuala Lumpur and its towers, the beaches of Langkawi and the street food of Penang.",
      ar: "كوالالمبور وأبراجها، وشواطئ لنكاوي، وأكلات الشارع في بينانغ.",
    },
    heroImage: "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c8/The_Twins_SE_Asia_2019_%2849171985716%29.jpg/960px-The_Twins_SE_Asia_2019_%2849171985716%29.jpg",
    heroCredit: "The Twins SE Asia 2019 · James Kerwin · CC BY 2.0 · Wikimedia Commons",
  },
  {
    code: "TR",
    slug: "turquie",
    name: { fr: "Turquie", en: "Türkiye", ar: "تركيا" },
    region: "Europe et Moyen-Orient",
    cities: ["Istanbul", "Cappadoce", "Antalya"],
    summary: {
      fr: "Istanbul entre deux continents, les montgolfières de Cappadoce et la côte d'Antalya.",
      en: "Istanbul between two continents, the balloons of Cappadocia and the Antalya coast.",
      ar: "إسطنبول بين قارتين، ومناطيد كابادوكيا، وساحل أنطاليا.",
    },
    heroImage: "",
    heroCredit: "",
  },
];

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL manquant");
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    let created = 0;
    for (const c of TRAVELLER_SEED) {
      const res = await pool.query(
        `INSERT INTO traveller_countries (code, slug, name, region, cities, summary, hero_image, hero_credit)
         VALUES ($1, $2, $3::jsonb, $4, $5::jsonb, $6::jsonb, $7, $8) ON CONFLICT (code) DO NOTHING`,
        [c.code, c.slug, JSON.stringify(c.name), c.region, JSON.stringify(c.cities), JSON.stringify(c.summary), c.heroImage, c.heroCredit],
      );
      created += res.rowCount ?? 0;
    }
    console.log(`${created} pays créés en brouillon (${TRAVELLER_SEED.length - created} déjà présents, inchangés).`);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error((e as Error).message);
    process.exit(1);
  });
}
