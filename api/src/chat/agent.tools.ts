import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { cancellationLines, AgencyService, type Agency } from "../agency/agency";
import { DocumentsService, type Row } from "../collections/documents.service";
import { HIDDEN_STATUSES, PUBLIC_PACKAGE_STATUSES, todayUtc } from "../collections/policies";
import { uniqueId } from "../common/ids";
import { packagePath } from "../common/slug";
import { CONFIG, type Config } from "../config";
import { FinanceService, isPackageRow } from "../finance/finance.service";
import { financeOf, reservationTravel } from "../finance/schedule";
import { PdfService } from "../pdf/pdf.service";
import { PushService } from "../push/push.service";
import { ProgrammeFiles } from "../whatsapp/programme-files";
import { categoryHasPricedRooms, categoryRoomTypes, closedFormulesOf, computeServerPrice, groupPrice, normLabel, packageExtras, parseJSON, parsePrice, withMandatoryExtras, type Departure, type PackageData } from "../reservations/pricing";
import { hasTariffs, isSellable, soldPackage, tariffPeriodFor } from "../reservations/tariffs";
import { formuleMode, tripNightsOf } from "../reservations/formules";
import { OMRA_ROOM_KEYS, isOmraData, type OmraData, type OmraRoomKey } from "../reservations/omra";
import { daysBetween, travelPeriod, todayIso } from "../reservations/travel-dates";
import { hotelMediaOf } from "../booking/hotel-media";
import { OMRA_CHILD_MAX_AGE, chosenSupplements, departuresOf, omraFormulas, omraPlacesNeeded, omraQuote, packageForDeparture, tripCards, wholeRoomType, type HotelCard, type OmraPlace, type Pkg, type StayOption } from "../booking/stay";
import { MOOD_ANY, bookingUrl, cleanText, normalizePhone, type Channel, type ConciergeSettings, type ToolName } from "./chat.core";
import { ChatStore, type ContactRow, type ConversationRow } from "./chat.store";
import {
  TRAVELERS, ages as cleanAges, bandFor, briefSufficient, featuredEntries, isMonth, nextSlot, offerCard, words as briefWords,
  type Brief, type CatalogEntry, type OfferCard, type Travelers,
} from "./concierge";

/**
 * Outils de l'agent conversationnel. Chacun réutilise le code existant (prix
 * serveur, disponibilités, fiche agence) : c'est la SEULE source des prix,
 * dates et liens que l'agent peut citer (le validateur rejette le reste).
 * Les résultats sont des données renvoyées au modèle, jamais des
 * instructions. Aucun outil ne crée d'état payé, ne confirme un paiement ni
 * n'annule un dossier.
 */

type Json = Record<string, any>;

export interface ToolContext {
  channel: Channel;
  conversation: ConversationRow | null;
  contact: ContactRow | null;
  /** Simulation (dashboard) : aucun effet de bord (pas de prospect créé, pas de rappel). */
  dryRun: boolean;
  /** Concierge du site : brief de la conversation (mis à jour sur place par update_brief) et réglages. */
  brief?: Brief;
  concierge?: ConciergeSettings;
}

export interface ToolEffect {
  handoff?: { reason: string; summary: string };
  leadClientId?: string;
  bookingLink?: string;
  omraQuoted?: boolean;
  /** WhatsApp : programme à joindre à la réponse (un par tour). */
  programme?: { packageId: string; title: string };
  pax?: number;
  packageId?: string;
  callbackAt?: string;
}

export interface ToolResult {
  data: Json;
  effect?: ToolEffect;
}

const fn = (name: ToolName, description: string, properties: Json, required: string[] = []) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } },
});

/** Définitions envoyées au modèle (format OpenAI tools). */
export const TOOL_DEFS: Record<ToolName, Json> = {
  search_catalog: fn("search_catalog", "Cherche des voyages publiés du catalogue (hors Omra). Renvoie id, titre, pays, durée, accroche, image, mode (séjour / circuit), tarif enfant, prix « à partir de » et prochains départs.", {
    query: { type: "string", description: "Destination, pays, type de voyage (ex. « Turquie », « Bali », « circuit »)." },
    month: { type: "integer", description: "Mois de départ souhaité (1-12), facultatif." },
    budget_max: { type: "number", description: "Budget maximum par personne en DH, facultatif." },
  }),
  get_package: fn("get_package", "Détail d'un voyage : formules, hôtels, départs (avec leur index), suppléments, lien de la fiche.", { package_id: { type: "string" } }, ["package_id"]),
  get_availability: fn("get_availability", "Places restantes et suppléments par départ d'un voyage.", { package_id: { type: "string" } }, ["package_id"]),
  quote_price: fn("quote_price", "Calcule le prix exact (serveur) d'un voyage pour un nombre de voyageurs. SEULE source de prix autorisée. Avec des enfants, passer TOUJOURS leurs âges (children_ages) : le serveur choisit les chambres selon les règles enfants de l'agence.", {
    package_id: { type: "string" },
    adults: { type: "integer", description: "Nombre d'adultes (18 ans et plus) ; les enfants vont dans children_ages. Sans enfant : nombre de voyageurs. Omra : préférer men et women." },
    men: { type: "integer", description: "Omra : nombre d'hommes adultes (places partagées entre pèlerins du même sexe)." },
    women: { type: "integer", description: "Omra : nombre de femmes adultes." },
    children_ages: { type: "array", items: { type: "integer" }, description: "Âge de chaque enfant (0-17). Voyages : chambres et prix enfants calculés par le serveur (ne pas mettre de colonne enfant dans rooms)." },
    departure_index: { type: "integer", description: "Index du départ (get_package)." },
    formula: { type: "string", description: "Libellé de la formule (catégorie d'hôtels) ou id de formule Omra." },
    rooms: {
      type: "array",
      description: "Chambres souhaitées. Voyages : type Single|Double|Twin|Triple|Quadruple (nombre de chambres) ou nom de colonne renvoyé par get_package ; avec children_ages, seulement une préférence (le serveur garde une composition permise, sinon la moins chère). Omra : type de place souhaité pour le groupe, quad|triple|double|single (facultatif ; les enfants passent par children_ages).",
      items: { type: "object", properties: { type: { type: "string" }, qty: { type: "integer" } }, required: ["type", "qty"] },
    },
  }, ["package_id", "adults"]),
  omra_programs: fn("omra_programs", "Programmes Omra publiés : départs, hôtels Makkah/Madinah, prix par personne selon la chambre.", {}),
  faq_search: fn("faq_search", "Questions fréquentes validées par l'agence et informations pratiques (coordonnées, RIB, conditions d'annulation, acompte, passeports).", {
    query: { type: "string" },
  }, ["query"]),
  create_lead: fn("create_lead", "Enregistre la demande du client pour qu'un conseiller le recontacte (nom, téléphone, projet).", {
    name: { type: "string" }, phone: { type: "string" }, email: { type: "string" },
    destination: { type: "string" }, period: { type: "string" }, travelers: { type: "string" }, budget: { type: "string" }, message: { type: "string" },
  }),
  send_booking_link: fn("send_booking_link", "Lien de réservation pré-rempli d'un voyage (le client finalise lui-même sur le site).", {
    package_id: { type: "string" }, adults: { type: "integer" }, departure_index: { type: "integer" },
    date: { type: "string", description: "Date de départ AAAA-MM-JJ renvoyée par un outil (facultatif)." },
    children_ages: { type: "array", items: { type: "integer" }, description: "Âge de chaque enfant (0-17), facultatif." },
  }, ["package_id"]),
  get_my_bookings: fn("get_my_bookings", "Dossiers du client (seulement si son numéro correspond au dossier).", {}),
  get_balance: fn("get_balance", "Reste à payer et prochaine échéance d'un dossier du client.", { ref: { type: "string", description: "Référence du dossier (FMT-…)." } }, ["ref"]),
  schedule_callback: fn("schedule_callback", "Programme un rappel téléphonique par un conseiller.", {
    when: { type: "string", description: "Moment souhaité, en clair (ex. « demain matin »)." }, note: { type: "string" },
  }),
  handoff_to_human: fn("handoff_to_human", "Passe la main à un conseiller humain, avec un résumé.", {
    reason: { type: "string", description: "Pourquoi (ex. « demande de remise », « réclamation », « Omra », « dossier »)." },
    summary: { type: "string", description: "Résumé de la demande pour le conseiller." },
  }, ["reason", "summary"]),
  update_brief: fn("update_brief", "Enregistre ce que le client a dit de son projet (chat du site) : envie, destination, mois, voyageurs, âges des enfants, budget par personne. Seulement ce qu'il a dit.", {
    mood: { type: "string", description: "Clé d'une envie proposée (voir le prompt), facultatif." },
    destination: { type: "string", description: "Destination ou pays cité par le client." },
    month: { type: "string", description: "Mois de départ « AAAA-MM », ou « flex » si le client est flexible." },
    travelers: { type: "string", enum: [...TRAVELERS] },
    adults: { type: "integer" },
    children_ages: { type: "array", items: { type: "integer" }, description: "Âge de chaque enfant (0-17)." },
    budget_max: { type: "number", description: "Budget maximum par personne en DH cité par le client." },
  }),
  send_programme: fn("send_programme", "WhatsApp : joint à ta réponse le programme d'un voyage ou d'une Omra (brochure ou PDF du programme), quand le client le demande. Ne passe qu'un package_id renvoyé par un outil.", {
    package_id: { type: "string", description: "Identifiant du voyage ou du programme Omra." },
  }, ["package_id"]),
  show_offers: fn("show_offers", "Affiche au client (chat du site) des cartes de voyages construites par le serveur : photo, prix « à partir de », départs, liens. Ne passe que des package_id renvoyés par un outil pendant CE tour.", {
    package_ids: { type: "array", items: { type: "string" }, description: "1 à 4 identifiants de voyages." },
    reason: { type: "string", description: "Raison courte (ex. « août + enfants + budget »)." },
  }, ["package_ids"]),
};

/** Outil de fin de tour : la réponse consolidée, son intention et sa langue. */
export const REPLY_TOOL = {
  type: "function",
  function: {
    name: "reply",
    description: "Réponse finale au client (une seule par tour). Toujours appeler cet outil pour répondre.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "Message au client, dans sa langue." },
        intent: { type: "string", enum: ["info", "package", "pricing", "booking", "omra", "after_sales", "complaint", "other"] },
        lang: { type: "string", enum: ["fr", "ar", "darija", "en"] },
      },
      required: ["text", "intent", "lang"],
      additionalProperties: false,
    },
  },
};

const MAX_RESULT_CHARS = 6_000;
const CATALOG_TTL_MS = 30_000;

const blobOf = (row: Row): PackageData & Json => parseJSON<PackageData & Json>(row.data.data, {});

/** Règles enfants de l'agence, en clair pour le modèle (réglages Console › Agence). */
const childRules = (a: Agency) =>
  [
    `Moins de ${a.infantMaxAge} ans : bébé, sans lit, ${a.infantPrice > 0 ? `${a.infantPrice} DH` : "gratuit"}.`,
    a.childBedFromAge > 0
      ? `À partir de ${a.childBedFromAge} ans : un lit d'appoint dans la chambre des parents (Double + lit enfant), au tarif enfant de son âge (sinon au prix par personne de la chambre) ; plus jeune, il dort avec ses parents au tarif enfant.`
      : "Les enfants partagent la chambre de leurs parents au tarif de la colonne enfant de leur âge.",
    a.childBedFromAge > 0 ? `Plus jeune que ${a.childBedFromAge} ans et sans tarif enfant dans la formule : gratuit, dans le lit des parents.` : "",
    a.familySuiteOnRequest ? "Dès deux enfants, une chambre familiale est proposée sur devis (prix envoyé par un conseiller)." : "",
    "Jamais un enfant seul dans une chambre.",
    `Lit bébé : ${({ provided: "fourni", on_request: "sur demande, sans supplément", none: "non proposé" } as const)[a.cotPolicy]}${a.familySuiteOnRequest ? " ; suite familiale sur demande (chiffrée par un conseiller)" : ""}.`,
  ].filter(Boolean).join(" ");

type Formula = NonNullable<PackageData["hotelCategories"]>[number];
/**
 * Prix par personne d'un hôtel, par chambre : nom affiché de la colonne (« DBL / pers. » → Double,
 * tranche enfant telle quelle), valeur de cols[colIdx]. Un nom vu deux fois garde la 1re colonne.
 */
function roomPrices(category: Formula, hotel: { cols?: unknown[] } | { cols?: unknown[] }[]): Record<string, number> {
  const out: Record<string, number> = {};
  const stages = Array.isArray(hotel) ? hotel : [hotel];
  for (const t of categoryRoomTypes(category)) {
    // Circuit (toutes les étapes) : prix de la formule, une fois — jamais la somme des étapes.
    const price = groupPrice(stages, t.colIdx);
    if (price > 0 && !(t.display in out)) out[t.display] = price;
  }
  return out;
}
const visible = (row: Row, today: string) =>
  PUBLIC_PACKAGE_STATUSES.includes(String(row.data.status)) &&
  String(row.data.publishAt ?? "").slice(0, 10) <= today &&
  (!row.data.unpublishAt || String(row.data.unpublishAt).slice(0, 10) > today);
const words = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^a-z0-9؀-ۿ]+/).filter((w) => w.length > 1);
const int = (v: unknown, min: number, max: number) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null;
};
/** Image de carte : http(s) ou chemin du site, jamais javascript:/data:. */
const cardImage = (v: unknown) => {
  const t = typeof v === "string" ? v.trim().slice(0, 1000) : "";
  return /^https?:\/\/[^\s"'<>]+$/i.test(t) || /^\/[^/\s"'<>][^\s"'<>]*$/.test(t) ? t : null;
};
/** Mois 1-12 cité → prochain « AAAA-MM » (ce mois-ci compris). */
const monthFromNumber = (m: number, today: string) => {
  const y = Number(today.slice(0, 4));
  const cur = Number(today.slice(5, 7));
  return `${m >= cur ? y : y + 1}-${String(m).padStart(2, "0")}`;
};

@Injectable()
export class AgentTools {
  private readonly logger = new Logger(AgentTools.name);
  private catalogCache: { at: number; rows: Row[]; entries: CatalogEntry[] } | null = null;

  constructor(
    private readonly docs: DocumentsService,
    private readonly finance: FinanceService,
    private readonly agency: AgencyService,
    private readonly store: ChatStore,
    @Inject(CONFIG) private readonly config: Config,
    @Optional() private readonly push?: PushService,
  ) {}

  site() {
    return this.config.seo?.siteUrl || "https://www.asfari.ma";
  }

  /** Exécute un outil ; une erreur devient un résultat { error } (le modèle peut s'en servir pour s'excuser ou passer la main). */
  async run(name: string, rawArgs: string, ctx: ToolContext): Promise<ToolResult> {
    let args: Json = {};
    try {
      args = rawArgs ? JSON.parse(rawArgs) : {};
      if (!args || typeof args !== "object" || Array.isArray(args)) args = {};
    } catch {
      return { data: { error: "arguments JSON invalides" } };
    }
    try {
      switch (name as ToolName) {
        case "search_catalog": return { data: await this.searchCatalog(args) };
        case "get_package": return await this.getPackage(args);
        case "get_availability": return { data: await this.availability(args) };
        case "quote_price": return await this.quote(args, ctx);
        case "omra_programs": return { data: await this.omraPrograms(), effect: { omraQuoted: true } };
        case "faq_search": return { data: await this.faq(args) };
        case "create_lead": return await this.createLead(args, ctx);
        case "send_booking_link": return await this.bookingLink(args, ctx);
        case "get_my_bookings": return { data: await this.myBookings(ctx) };
        case "get_balance": return { data: await this.balance(args, ctx) };
        case "schedule_callback": return await this.callback(args, ctx);
        case "update_brief": return await this.updateBrief(args, ctx);
        case "send_programme": return await this.programme(args, ctx);
        // show_offers est traité par la boucle de l'agent (identifiants vérifiés contre les résultats du tour).
        case "show_offers": return { data: { error: "outil réservé au chat du site" } };
        case "handoff_to_human": {
          const reason = cleanText(args.reason, 200) || "demande du client";
          const summary = cleanText(args.summary, 1500);
          return { data: { ok: true, note: "Un conseiller prend le relais." }, effect: { handoff: { reason, summary } } };
        }
        default: return { data: { error: `outil inconnu : ${name}` } };
      }
    } catch (e) {
      this.logger.warn(`outil ${name} en échec : ${(e as Error).message}`);
      return { data: { error: "données indisponibles pour le moment" } };
    }
  }

  /** Résultat sérialisé pour le modèle : données balisées, bornées. */
  static serialize(result: ToolResult): string {
    const text = JSON.stringify({ data: result.data });
    return text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}…(tronqué)` : text;
  }

  /** Programme joint à la réponse WhatsApp : le voyage doit être publié (ou un programme Omra visible). */
  private async programme(args: Json, ctx: ToolContext): Promise<ToolResult> {
    if (ctx.channel !== "whatsapp") return { data: { error: "outil réservé à WhatsApp" } };
    const id = cleanText(args.package_id, 60);
    const row = id ? await this.docs.findRow("products", id).catch(() => null) : null;
    const today = todayUtc();
    const omra = !!row && isOmraData(blobOf(row));
    // Omra : programmes non brouillons (comme omra_programs) ; voyages : publiés et dans leur fenêtre de publication.
    const ok = !!row && (omra ? !HIDDEN_STATUSES.includes(String(row.data.status ?? "")) : isPackageRow(row) && visible(row, today));
    if (!row || !ok) return { data: { error: "voyage introuvable : utilise un package_id renvoyé par search_catalog, get_package ou omra_programs" } };
    const title = ProgrammeFiles.titleOf(row.data);
    return {
      data: { ok: true, title, note: "Le programme partira en fichier avec ta réponse. Annonce-le en une phrase, sans lien." },
      effect: { programme: { packageId: row.id, title }, packageId: row.id },
    };
  }

  /* ── Catalogue ────────────────────────────────────────────────────── */

  private async publishedPackages(): Promise<Row[]> {
    const today = todayUtc();
    const rows = await this.docs.allRows("products", `data->>'status' = ANY($2::text[])`, [PUBLIC_PACKAGE_STATUSES]);
    // Hors singletons (réglages, Omra : outil omra_programs).
    return rows.filter((r) => isPackageRow(r) && visible(r, today) && !isOmraData(blobOf(r)));
  }

  private nextDepartures(blob: PackageData, n = 3) {
    const now = new Date();
    return (blob.departureDates || [])
      .map((d, index) => ({
        index, from: d.from, to: d.to, start: travelPeriod(d.from, d.to, now)?.travelStart ?? null, closed: !!d.closed,
        // Période tarifaire : formules non proposées sur ce départ (ne pas les citer, ni les chiffrer).
        ...(closedFormulesOf(d).length ? { formulas_not_offered: closedFormulesOf(d) } : {}),
        // Tarifs par période : nom de la période du départ ; sans période, pas en vente.
        ...(hasTariffs(blob) ? { price_period: tariffPeriodFor(blob, d.from)?.name ?? null } : {}),
        sellable: isSellable(blob, d),
      }))
      .filter((d) => d.start && d.sellable)
      .sort((a, b) => String(a.start).localeCompare(String(b.start)))
      .slice(0, n);
  }

  private fromPrice(row: Row, blob: PackageData & Json) {
    const base = Number(row.data.basePrice) || parsePrice(blob.basePrice);
    return base > 0 ? base : null;
  }

  /* ── Concierge : catalogue lu une fois (cache court), cartes ───────── */

  /** Voyages publiés (hors Omra) et leur vue « carte » : photo (heroBg, sinon couverture de la fiche hôtel), départs ouverts. */
  async catalog(): Promise<{ rows: Row[]; entries: CatalogEntry[] }> {
    if (this.catalogCache && Date.now() - this.catalogCache.at < CATALOG_TTL_MS) return this.catalogCache;
    const rows = await this.publishedPackages();
    const blobs = new Map(rows.map((r) => [r.id, blobOf(r)]));
    // Couvertures des fiches hôtel, pour les voyages sans photo de couverture.
    const wanted = new Set<string>();
    for (const blob of blobs.values()) {
      if (cardImage(blob.heroBg)) continue;
      for (const c of blob.hotelCategories || []) for (const h of c.hotels || []) if ((h as Json).hotelId) wanted.add(String((h as Json).hotelId));
    }
    const hotelIds = [...wanted].slice(0, 200);
    const covers = new Map<string, string>();
    if (hotelIds.length) {
      for (const h of await this.docs.allRows("hotels", "id = ANY($2::text[])", [hotelIds]).catch(() => [] as Row[])) {
        const photo = hotelMediaOf(h.data as never).photo;
        if (photo) covers.set(h.id, photo);
      }
    }
    const entries = rows.map((r) => this.entryOf(r, blobs.get(r.id)!, covers));
    this.catalogCache = { at: Date.now(), rows, entries };
    return this.catalogCache;
  }

  private entryOf(row: Row, blob: PackageData & Json, covers: Map<string, string>): CatalogEntry {
    const cats = blob.hotelCategories || [];
    const hotels = cats.flatMap((c) => c.hotels || []);
    const modes = new Set(cats.map((c) => formuleMode(c, tripNightsOf(blob))));
    const departures = this.nextDepartures(blob, 60).map((d) => String(d.start));
    const first = (blob.departureDates || [])[0];
    const period = first ? travelPeriod(first.from, first.to, new Date()) : null;
    const days = period ? daysBetween(period.travelStart, period.travelEnd) + 1 : 0;
    const title = String(row.data.title ?? "");
    const country = String(row.data.country ?? blob.country ?? "");
    const tagline = cleanText(blob.tagline || blob.subtitleItalic || "", 160) || null;
    const stars = hotels.map((h) => Number(h.stars) || 0).filter((n) => n > 0);
    return {
      id: row.id,
      title,
      country,
      duration: String(blob.durationLabel ?? "").trim() || (days > 1 ? `${days} jours` : ""),
      tagline,
      image: cardImage(blob.heroBg) ?? hotels.map((h) => covers.get(String((h as Json).hotelId ?? ""))).find(Boolean) ?? null,
      fromPrice: this.fromPrice(row, blob),
      departures,
      featured: !!row.data.featured,
      childRate: hotels.some((h) => parsePrice(h.cols?.[3]) > 0),
      mode: modes.size === 0 ? null : modes.size > 1 ? "mixte" : [...modes][0],
      maxStars: stars.length ? Math.max(...stars) : null,
      words: briefWords([title, country, blob.country, blob.destination, blob.subtitle, tagline, Array.isArray((row.data as Json).tags) ? (row.data as Json).tags.join(" ") : (row.data as Json).tags].filter(Boolean).join(" ")),
    };
  }

  async catalogEntries(): Promise<CatalogEntry[]> {
    return (await this.catalog()).entries;
  }

  /**
   * Cartes des voyages choisis (identifiants seulement) : tout vient de la
   * base. Un identifiant inconnu, non publié ou Omra est ignoré.
   */
  async offerCards(ids: string[], o: { brief?: Brief | null; conversationId?: string | null } = {}): Promise<OfferCard[]> {
    const byId = new Map((await this.catalogEntries()).map((e) => [e.id, e]));
    return [...new Set(ids)].map((id) => byId.get(id)).filter((e): e is CatalogEntry => !!e).slice(0, 4).map((e) => offerCard(e, o));
  }

  /** Sélection d'accueil du Concierge : « À la une » avec départ ouvert, complétés par les prochains départs. */
  async featuredCards(): Promise<OfferCard[]> {
    return featuredEntries(await this.catalogEntries(), 3).map((e) => offerCard(e));
  }

  /** Voyage consulté par le visiteur (contexte de page) : publié, vérifié en base. */
  async verifiedPackage(id: unknown): Promise<{ id: string; title: string; omra: boolean } | null> {
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(id)) return null;
    try {
      const row = await this.packageRow(id);
      const blob = blobOf(row);
      const omra = isOmraData(blob);
      const text = omra ? (((blob as Json).text?.fr || {}) as Json) : {};
      return { id: row.id, title: cleanText(String(text.title || row.data.title || ""), 120), omra };
    } catch {
      return null;
    }
  }

  /** Brief du client (chat du site) : seulement ce qu'il a dit ; jamais un nombre renvoyé au modèle. */
  async updateBrief(args: Json, ctx: ToolContext): Promise<ToolResult> {
    if (ctx.channel !== "web" || !ctx.brief) return { data: { error: "outil réservé au chat du site" } };
    const b = ctx.brief;
    const saved: string[] = [];
    const set = <K extends keyof Brief>(key: K, value: Brief[K], name: string) => {
      b[key] = value;
      saved.push(name);
    };
    const moods = new Set([MOOD_ANY, ...(ctx.concierge?.inspirations ?? []).map((i) => i.value)]);
    const mood = String(args.mood ?? "").trim().toLowerCase();
    if (mood && moods.has(mood)) set("mood", mood, "mood");
    const dest = cleanText(args.destination, 80);
    if (dest) set("destination", dest, "destination");
    const m = typeof args.month === "number" ? int(args.month, 1, 12) : null;
    const month = m ? monthFromNumber(m, todayIso()) : String(args.month ?? "").trim().toLowerCase();
    if (isMonth(month)) set("month", month, "month");
    const kids = cleanAges(args.children_ages);
    if (TRAVELERS.includes(args.travelers)) set("travelers", args.travelers as Travelers, "travelers");
    else if (kids.length && !b.travelers) b.travelers = "family";
    const adults = int(args.adults, 1, 60);
    if (adults) set("adults", adults, "adults");
    else if (b.adults === null && b.travelers) b.adults = b.travelers === "solo" ? 1 : b.travelers === "group" ? null : 2;
    if (kids.length) set("childrenAges", kids, "children_ages");
    const max = Number(args.budget_max);
    if (args.budget_max !== undefined && Number.isFinite(max) && max >= 100 && max <= 10_000_000) {
      b.budgetMax = Math.round(max);
      b.budget = ctx.concierge ? bandFor(b.budgetMax, ctx.concierge.budgetBands)?.value ?? null : null;
      saved.push("budget");
    }
    b.updatedAt = new Date().toISOString();
    if (!ctx.dryRun && ctx.conversation && saved.length) await this.store.updateConversation(ctx.conversation.id, { brief: b });
    return { data: { ok: true, saved, sufficient: briefSufficient(b), next_question: nextSlot(b) } };
  }

  async searchCatalog(args: Json) {
    const q = words(String(args.query ?? ""));
    const month = int(args.month, 1, 12);
    const budget = Number(args.budget_max) > 0 ? Number(args.budget_max) : null;
    const out = [];
    const { rows, entries } = await this.catalog();
    const byId = new Map(entries.map((e) => [e.id, e]));
    for (const row of rows) {
      const blob = blobOf(row);
      const hay = words([row.data.title, row.data.country, blob.country, blob.destination, blob.destinationAccent, blob.durationLabel, blob.subtitle, (row.data as Json).tags].join(" "));
      const score = q.length ? q.filter((w) => hay.some((h) => h.startsWith(w) || w.startsWith(h))).length : 1;
      if (q.length && !score) continue;
      const price = this.fromPrice(row, blob);
      if (budget && price && price > budget) continue;
      const departures = this.nextDepartures(blob, 5);
      if (month && !departures.some((d) => Number(String(d.start).slice(5, 7)) === month)) continue;
      out.push({
        score,
        package_id: row.id,
        title: String(row.data.title ?? ""),
        country: String(row.data.country ?? blob.country ?? ""),
        duration: String(blob.durationLabel ?? ""),
        tagline: byId.get(row.id)?.tagline ?? null,
        image: byId.get(row.id)?.image ?? null,
        mode: byId.get(row.id)?.mode ?? null,
        child_rate: !!byId.get(row.id)?.childRate,
        featured: !!row.data.featured,
        from_price_dh: price,
        next_departures: departures.slice(0, 3).map((d) => ({ index: d.index, start: d.start })),
        url: `${this.site()}${packagePath(row.id, String(row.data.title ?? ""))}`,
      });
    }
    out.sort((a, b) => b.score - a.score);
    return { results: out.slice(0, 6).map(({ score: _s, ...r }) => r), count: out.length };
  }

  private async packageRow(id: unknown): Promise<Row> {
    const row = await this.docs.findRow("products", String(id ?? ""));
    const today = todayUtc();
    if (!isPackageRow(row) || !visible(row, today)) {
      if (!(isOmraData(blobOf(row)) && row.data.status !== "draft")) throw new Error("voyage non publié");
    }
    return row;
  }

  async getPackage(args: Json): Promise<ToolResult> {
    const row = await this.packageRow(args.package_id);
    const blob = blobOf(row);
    if (isOmraData(blob)) return { data: { note: "Programme Omra : utiliser omra_programs." }, effect: { omraQuoted: true } };
    // Tarifs par période : formules, hôtels et prix tels que vendus au prochain départ en vente.
    const next = this.nextDepartures(blob, 1)[0];
    const nextSold = hasTariffs(blob) && next ? soldPackage(blob, (blob.departureDates || [])[next.index]) : null;
    const shown = nextSold?.pkg ?? blob;
    const formulas = (shown.hotelCategories || []).filter((c) => (c.hotels || []).length).map((c) => {
      const circuit = formuleMode(c, tripNightsOf(blob)) === "circuit";
      return {
        label: c.label,
        mode: formuleMode(c, tripNightsOf(blob)),
        board: c.board,
        // Circuit : un seul prix pour tout le circuit (les étapes ne s'additionnent pas).
        ...(circuit ? { circuit_price_per_person_dh: roomPrices(c, c.hotels || []) } : {}),
        hotels: (c.hotels || []).slice(0, 8).map((h) => ({
          name: h.name, city: h.city, stars: h.stars, nights: h.nights,
          // Prix sous le nom réel de chaque colonne (« DBL / pers. » → Double), jamais une position fixe.
          ...(circuit ? {} : { price_per_person_dh: roomPrices(c, h) }),
        })),
      };
    });
    return {
      data: {
        package_id: row.id,
        title: row.data.title,
        country: row.data.country ?? blob.country,
        duration: blob.durationLabel,
        from_price_dh: this.fromPrice(row, blob),
        formulas,
        ...(hasTariffs(blob) ? { prices_note: nextSold ? `Prix de la période « ${nextSold.period?.name ?? ""} » (prochain départ en vente). Les prix et les formules changent selon la période du départ : toujours utiliser quote pour un prix.` : "Aucun départ en vente pour le moment (pas de période tarifaire)." } : {}),
        departures: this.nextDepartures(blob, 10),
        // Activités et frais des sections (visa…) ; `mandatory` : ajouté d'office pour chaque voyageur.
        supplements: packageExtras(blob).map((e) => ({ key: e.key, label: e.label, kind: e.kind, mandatory: e.mandatory, price_per_person_dh: e.pricePerPax })),
        url: `${this.site()}${packagePath(row.id, String(row.data.title ?? ""))}`,
      },
      effect: { packageId: row.id },
    };
  }

  async availability(args: Json) {
    await this.packageRow(args.package_id);
    const a = await this.finance.availability(String(args.package_id));
    return {
      package_id: a.packageId,
      departures: a.departures.map((d, index) => ({ index, start: d.start, end: d.end, remaining: d.remaining, closed: d.closed, guaranteed: d.guaranteed, supplement_per_person_dh: d.supplement })),
    };
  }

  /** Prix serveur (computeServerPrice / omraServerPrice) : jamais un prix calculé par le modèle. */
  async quote(args: Json, ctx?: ToolContext): Promise<ToolResult> {
    const row = await this.packageRow(args.package_id);
    const blob = blobOf(row);
    const adults = int(args.adults, 1, 60) ?? 1;
    const rooms: { type: string; qty: number }[] = (Array.isArray(args.rooms) ? args.rooms : [])
      .slice(0, 10)
      .map((r: Json) => ({ type: String(r?.type ?? ""), qty: int(r?.qty, 0, 30) ?? 0 }))
      .filter((r: { qty: number }) => r.qty > 0);

    // Enfants : âges passés à l'outil, sinon ceux du brief du chat du site (comme send_booking_link).
    const kids = cleanAges(args.children_ages);
    const ages = kids.length ? kids : ctx?.channel === "web" ? ctx.brief?.childrenAges ?? [] : [];
    if (isOmraData(blob)) return this.pilgrimQuote(row, blob as Pkg, args, adults, ages, rooms);

    const categories = blob.hotelCategories || [];
    const category = categories.find((c) => c.label === args.formula) ?? categories[0];
    const di = int(args.departure_index, 0, 200);
    const departure = di !== null ? (blob.departureDates || [])[di] : (blob.departureDates || []).find((d) => isSellable(blob, d));
    if (ages.length) return this.familyQuote(row, blob, departure, adults, ages, args, rooms);
    const priced = categories.some((c) => categoryHasPricedRooms(c));
    let hotels: Json[] = [];
    let usedRooms = rooms;
    if (priced && category) {
      if (!usedRooms.length) usedRooms = adults === 1 ? [{ type: "Single", qty: 1 }] : [{ type: "Double", qty: Math.floor(adults / 2) }, ...(adults % 2 ? [{ type: "Single", qty: 1 }] : [])];
      const list = category.hotels || [];
      hotels = formuleMode(category, tripNightsOf(blob)) === "circuit" ? list.map((h) => ({ hotelId: (h as Json).hotelId, name: h.name, rooms: usedRooms })) : list.slice(0, 1).map((h) => ({ hotelId: (h as Json).hotelId, name: h.name, rooms: usedRooms }));
    }
    const body = { totalPax: adults, category: category?.label, hotels, dateFrom: departure?.from, dateTo: departure?.to, supplements: [] as unknown[] };
    const first = computeServerPrice(blob, body);
    // Frais et activités obligatoires (visa…) compris pour tous les voyageurs, comme à la réservation.
    const p = first.verified ? computeServerPrice(blob, { ...body, supplements: withMandatoryExtras(blob, [], first.pax || adults) }) : first;
    if (!p.verified || p.total === null) return { data: { error: `prix non calculable (${p.reason})` } };
    const pax = p.pax || adults;
    return {
      data: {
        package_id: row.id,
        title: row.data.title,
        formula: category?.label ?? null,
        departure: departure ? { from: departure.from, to: departure.to, start: travelPeriod(departure.from, departure.to, new Date())?.travelStart ?? null } : null,
        travelers: pax,
        rooms: priced ? usedRooms : null,
        departure_supplement_per_person_dh: p.departureSupplement ?? 0,
        hotel_season_supplement_dh: (p.hotelSupplements ?? []).reduce((s, h) => s + h.amount, 0),
        mandatory_fees: (p.supplements ?? []).map((x) => ({ label: x.label, per_person_dh: x.pricePerPax, travelers: x.qty, total_dh: x.price })),
        departure_label: p.departureLabel || null,
        total_dh: p.total,
        per_person_dh: pax ? Math.round(p.total / pax) : null,
        verified: true,
        note: "Prix calculé par le système de l'agence ; places et tarifs à confirmer à la réservation.",
      },
      effect: { pax, packageId: row.id },
    };
  }

  /**
   * Devis d'un groupe avec enfants : les chambres et les prix du parcours de réservation du site
   * (stay.ts, réglages enfants de l'agence : bébé, lit à partir de `childBedFromAge` ans, lit
   * d'appoint de Triple au tarif enfant), jamais une composition de chambres choisie par le
   * modèle. Les chambres demandées (`rooms`) ne sont qu'une préférence parmi les compositions
   * permises ; sinon la moins chère. Frais obligatoires pour tous les voyageurs, comme le site.
   */
  private async familyQuote(row: Row, blob: PackageData & Json, departure: Departure | undefined, adults: number, ages: number[], args: Json, wanted: { type: string; qty: number }[]): Promise<ToolResult> {
    if (!departure) return { data: { error: "aucun départ en vente pour ce voyage" } };
    const pkg = blob as Pkg;
    const dep = departuresOf(pkg, todayIso()).find((d) => d.from === String(departure.from ?? "") && d.toRaw === String(departure.to ?? departure.from ?? ""));
    if (!dep || dep.withoutTariff) return { data: { error: "prix non calculable (départ sans tarif : aucune période ne le couvre)" } };
    if (dep.closed) return { data: { error: "départ fermé à la réservation" } };
    const agency = await this.agency.get();
    const cards = tripCards({
      pkg: packageForDeparture(pkg, dep), departure: dep, adults, ages,
      infantMaxAge: agency.infantMaxAge, infantPrice: agency.infantPrice, childBedFromAge: agency.childBedFromAge, held: new Map(), familyRoom: agency.familySuiteOnRequest,
    });
    // Dès deux enfants : chambre familiale sur devis proposée sur le site (prix par un conseiller).
    const familyRoom = cards.some((c) => c.familyRoom);
    const inFormula = cards.filter((c) => args.formula && normLabel(c.formula) === normLabel(args.formula));
    const candidates = (inFormula.length ? inFormula : cards).flatMap((card) => card.options.map((option) => ({ card, option })));
    if (!candidates.length) {
      return { data: { error: `aucune composition de chambres à prix fixe ne loge ce groupe selon les règles de l'agence${familyRoom ? " : proposer la chambre familiale sur devis (lien de réservation) ou un conseiller" : " : proposer un conseiller"}`, family_room_on_request: familyRoom, children_rules: childRules(agency) } };
    }
    const travelers = adults + ages.length;
    const fees = chosenSupplements(pkg, [], travelers);
    const feeLines = "error" in fees ? [] : fees;
    const feesTotal = feeLines.reduce((s, l) => s + l.price, 0);
    const sameRooms = (o: StayOption) =>
      wanted.length > 0 && wanted.length === o.rooms.length &&
      wanted.every((w) => o.rooms.some((r) => r.qty === w.qty && [r.label, r.type].some((x) => normLabel(x) === normLabel(w.type))));
    const sorted = [...candidates].sort((a, b) => a.option.total - b.option.total);
    const chosen = sorted.find((c) => sameRooms(c.option)) ?? sorted[0];
    const roomsOf = (o: StayOption) => o.rooms.map((r) => ({ type: r.label, qty: r.qty, ...(r.childBeds ? { child_extra_beds: r.childBeds } : {}) }));
    const hotelOf = (c: HotelCard) => (c.mode === "circuit" || c.hotelId === "package" ? null : c.name);
    const { card, option } = chosen;
    const total = option.total + feesTotal;
    return {
      data: {
        package_id: row.id,
        title: row.data.title,
        formula: card.formula || null,
        hotel: hotelOf(card),
        departure: { from: departure.from, to: departure.to, start: dep.date },
        adults,
        children_ages: ages,
        infants: ages.filter((a) => a < agency.infantMaxAge).length,
        travelers,
        rooms: card.hotelId === "package" ? null : roomsOf(option),
        requested_rooms_allowed: wanted.length ? sameRooms(option) : null,
        departure_supplement_per_person_dh: option.departureSupplement,
        mandatory_fees: feeLines.map((x) => ({ label: x.label, per_person_dh: x.pricePerPax, travelers: x.qty, total_dh: x.price })),
        departure_label: dep.label || null,
        total_dh: total,
        other_options: sorted.filter((c) => c !== chosen).slice(0, 3).map((c) => ({ formula: c.card.formula || null, hotel: hotelOf(c.card), rooms: roomsOf(c.option), total_dh: c.option.total + feesTotal })),
        children_rules: childRules(agency),
        family_room_on_request: familyRoom,
        verified: true,
        note: "Prix calculé par le système de l'agence avec les règles enfants ; places et tarifs à confirmer à la réservation.",
      },
      effect: { pax: travelers, packageId: row.id },
    };
  }

  /**
   * Devis Omra : places calculées comme la réservation du site (omraQuote, stay.ts) — enfant au
   * tarif enfant jusqu'à 11 ans s'il y en a un, sinon sur une place ; bébé au tarif de l'agence —
   * pour chaque formule ouverte et chaque type de place qu'elle propose (tout le groupe sur le même
   * type). Le type demandé par le modèle est gardé s'il existe, sinon le moins cher. Jamais une
   * composition de places choisie par le modèle.
   */
  private async pilgrimQuote(row: Row, pkg: Pkg, args: Json, adults: number, ages: number[], wanted: { type: string }[]): Promise<ToolResult> {
    const effect = { omraQuoted: true };
    const today = todayIso();
    const deps = departuresOf(pkg, today);
    const di = int(args.departure_index, 0, 50);
    const dep = di !== null ? deps[di] : deps.find((d) => !d.closed && d.date >= today);
    if (!dep) return { data: { error: "aucun départ Omra ouvert" }, effect };
    if (dep.closed || dep.date < today) return { data: { error: "départ fermé ou passé : prendre un autre départ (omra_programs)" }, effect };
    const formulas = omraFormulas(pkg, dep);
    const formulaId = args.formula === undefined || args.formula === null || args.formula === "" ? null : String(args.formula);
    const asked = formulaId ? formulas.filter((f) => f.formulaId === formulaId) : formulas;
    if (!asked.length) return { data: { error: "formule inconnue ou fermée : voir omra_programs" }, effect };
    const [menArg, womenArg] = [int(args.men, 0, 60), int(args.women, 0, 60)];
    const [men, women] = menArg !== null || womenArg !== null ? [menArg ?? 0, womenArg ?? 0] : [adults, 0];
    if (men + women < 1) return { data: { error: "au moins un pèlerin adulte" }, effect };
    const agency = await this.agency.get();
    const need = omraPlacesNeeded(pkg, men, women, ages, agency.infantMaxAge);
    const quotes = asked.flatMap((f) =>
      OMRA_ROOM_KEYS.filter((k) => f.prices[k] > 0).flatMap((type) => {
        // Places de même sexe ; les enfants qui ont une place (sans tarif enfant, ou plus de 11 ans) sont comptés avec les hommes (même prix).
        const places = ([{ type, gender: "m", count: need.beds - women }, { type, gender: "f", count: women }] as OmraPlace[]).filter((p) => p.count > 0);
        const q = omraQuote(pkg, dep, { formulaId: f.formulaId, men, women, ages, places, wholeRoom: false }, { maxAge: agency.infantMaxAge, price: agency.infantPrice });
        return q.ok ? [{ formula: f, type, total: q.total }] : [];
      }),
    ).sort((a, b) => a.total - b.total);
    if (!quotes.length) return { data: { error: "prix non calculable pour ce groupe : proposer un conseiller" }, effect };
    const wantedType = wanted.map((r) => r.type.trim().toLowerCase()).find((t): t is OmraRoomKey => (OMRA_ROOM_KEYS as string[]).includes(t));
    const chosen = quotes.find((q) => q.type === wantedType) ?? quotes[0];
    const childPrice = Number(pkg.childPrice) || 0;
    return {
      data: {
        package_id: row.id,
        title: row.data.title,
        formula: chosen.formula.formula,
        formula_id: chosen.formula.formulaId,
        departure: { start: dep.date, end: dep.to },
        men,
        women,
        children_ages: ages,
        children_at_child_price: need.children,
        children_on_a_place: need.beds - men - women,
        infants: need.infants,
        place_type: chosen.type,
        requested_place_type_allowed: wantedType ? chosen.type === wantedType : null,
        price_per_place_dh: chosen.formula.prices[chosen.type],
        child_price_dh: childPrice || null,
        infant_price_dh: agency.infantPrice,
        total_dh: chosen.total,
        whole_room_for_family_possible: !!wholeRoomType(chosen.formula.prices, need.beds),
        other_options: quotes.filter((q) => q !== chosen).slice(0, 5).map((q) => ({ formula: q.formula.formula, formula_id: q.formula.formulaId, place_type: q.type, total_dh: q.total })),
        children_rules: [
          `Moins de ${agency.infantMaxAge} ans : bébé, sans place, ${agency.infantPrice > 0 ? `${agency.infantPrice} DH` : "gratuit"}.`,
          childPrice
            ? `Jusqu'à ${OMRA_CHILD_MAX_AGE} ans : tarif enfant ${childPrice} DH, sans place ; au-delà, une place au prix adulte.`
            : "Pas de tarif enfant sur ce programme : chaque enfant (hors bébé) occupe une place au prix adulte.",
          "Places partagées entre pèlerins du même sexe ; une famille peut demander une chambre entière si elle la remplit exactement.",
        ].join(" "),
        verified: true,
        note: "Prix Omra indicatif, à confirmer par un conseiller.",
      },
      effect: { ...effect, pax: need.beds + need.children + need.infants },
    };
  }

  async omraPrograms() {
    const rows = await this.docs.allRows("products", `coalesce(data->>'data', '') LIKE '%"kind":"omra"%'`);
    const programs = [];
    for (const row of rows) {
      if (row.data.status === "draft") continue;
      const d = blobOf(row) as OmraData & Json;
      if (!isOmraData(d)) continue;
      const text = (d.text?.fr || d.text?.ar || {}) as Json;
      programs.push({
        package_id: row.id,
        title: String(text.title || row.data.title || "Omra"),
        departures: (d.v === 2 ? d.departures : d.dates || [])?.slice(0, 12).map((x: Json, index: number) => ({ index, from: x.from, to: x.to })),
        formulas: (d.formulas || []).slice(0, 12).map((f: Json) => ({
          id: f.id,
          makkah: f.makkah?.nameLatin || f.makkah?.name,
          madinah: f.madinah?.nameLatin || f.madinah?.name,
          // Distance saisie dans l'éditeur Omra (texte libre, ex. « 300 m du Haram »).
          makkah_distance: cleanText(f.makkah?.distance, 80) || null,
          madinah_distance: cleanText(f.madinah?.distance, 80) || null,
          price_per_person_dh: f.prices,
        })),
        child_price_dh: Number(d.childPrice) || null,
        includes: Array.isArray(text.includes) ? text.includes.slice(0, 12) : [],
      });
    }
    return { programs: programs.slice(0, 6), note: "Pour l'Omra, un conseiller confirme toujours le prix et les places." };
  }

  async faq(args: Json) {
    const q = words(String(args.query ?? ""));
    const all = await this.store.knowledge(true);
    const scored = all
      .map((k) => ({ k, score: q.filter((w) => words(`${k.topic} ${k.question} ${k.answer_fr} ${(k.tags as string[] | null)?.join(" ") ?? ""}`).some((h) => h.startsWith(w))).length }))
      .filter((x) => x.score > 0 || !q.length)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map(({ k }) => ({ topic: k.topic, question: k.question, answer_fr: k.answer_fr, answer_ar: k.answer_ar, answer_darija: k.answer_darija }));
    return { faq: scored, agency: this.agencyInfo(await this.agency.get()) };
  }

  private agencyInfo(a: Agency) {
    const site = a.website ? (a.website.startsWith("http") ? a.website : `https://${a.website}`) : this.site();
    return {
      name: a.tradeName,
      phones: a.phones,
      whatsapp: a.whatsapp,
      email: a.email,
      address: [a.address, a.city].filter(Boolean).join(", "),
      website: site,
      client_space_url: PdfService.clientSpaceUrl(a),
      bank: a.rib ? `${a.bankName ? `${a.bankName} — ` : ""}RIB ${a.rib}` : null,
      deposit_percent: a.depositPercent,
      balance_days_before_departure: a.balanceDaysBeforeDeparture,
      passport_validity_months_after_return: a.passportValidityMonths,
      cancellation_policy: cancellationLines(a.cancellationPolicy),
      passports: "Les informations de passeport se saisissent uniquement dans l'espace client, jamais dans la conversation.",
    };
  }

  /* ── Actions ──────────────────────────────────────────────────────── */

  async createLead(args: Json, ctx: ToolContext): Promise<ToolResult> {
    const clip = (v: unknown, n: number) => cleanText(v, n);
    const phone = normalizePhone(args.phone) ?? ctx.contact?.phone_e164 ?? null;
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(args.email ?? "")) ? String(args.email).trim().toLowerCase().slice(0, 200) : ctx.contact?.email ?? "";
    const name = clip(args.name, 120) || ctx.contact?.profile_name || "";
    if (!phone && !email) return { data: { error: "il faut un numéro de téléphone ou un email pour être recontacté" } };
    if (ctx.dryRun) return { data: { ok: true, simulated: true } };
    const b = ctx.brief;
    const fromBrief = {
      destination: b?.destination ?? null,
      period: b?.month ?? null,
      travelers: b ? [b.adults ? `${b.adults} adulte(s)` : "", b.childrenAges.length ? `enfants ${b.childrenAges.join(", ")} ans` : ""].filter(Boolean).join(", ") || b.travelers : null,
      budget: b?.budgetMax ? `${b.budgetMax} DH / pers. au plus` : (ctx.concierge?.budgetBands.find((x) => x.value === b?.budget)?.label ?? null),
    };
    const details = [["Destination", args.destination || fromBrief.destination], ["Période", args.period || fromBrief.period], ["Voyageurs", args.travelers || fromBrief.travelers], ["Budget", args.budget || fromBrief.budget]]
      .map(([l, v]) => [l, clip(v, 120)])
      .filter(([, v]) => v)
      .map(([l, v]) => `${l} : ${v}`)
      .join(" · ");
    const source = ctx.channel === "web" ? "chat" : "whatsapp";
    const note = `[${source} — ${todayIso()}] ${[details, clip(args.message, 1000)].filter(Boolean).join("\n")}`.trim();
    let id = ctx.conversation?.lead_client_id ?? null;
    const existing = id
      ? null
      : (await this.store.query<{ id: string; data: Json }>(
          `SELECT id, data FROM documents WHERE collection = 'clients' AND ((data->>'phone' <> '' AND data->>'phone' = $1) OR (data->>'email' <> '' AND lower(data->>'email') = $2)) LIMIT 1`,
          [phone ?? "", email],
        )).rows[0];
    if (existing) id = existing.id;
    if (id) {
      const row = await this.docs.findRow("clients", id).catch(() => null);
      if (row) await this.docs.patch("clients", id, { notes: [String(row.data.notes ?? ""), note].filter(Boolean).join("\n").slice(-4000) });
    } else {
      id = uniqueId();
      await this.docs.insert("clients", id, { name, email, phone: phone ?? "", notes: note, source, newsletter: false });
      void this.push?.notifyStaff("lead_new", { leadKind: "quote", destination: clip(args.destination, 60), travelers: clip(args.travelers, 20), clientId: id, dedupeKey: `lead:${source}:${id}` });
    }
    if (ctx.contact) {
      const patch: Json = { client_id: id };
      if (name && !ctx.contact.profile_name) patch.profile_name = name;
      if (phone && !ctx.contact.phone_e164) patch.phone_e164 = phone;
      if (email && !ctx.contact.email) patch.email = email;
      await this.store.updateContact(ctx.contact.id, patch);
    }
    return { data: { ok: true, note: "Demande enregistrée : un conseiller recontacte le client." }, effect: { leadClientId: id } };
  }

  async bookingLink(args: Json, ctx: ToolContext): Promise<ToolResult> {
    const row = await this.packageRow(args.package_id);
    if (isOmraData(blobOf(row))) {
      const url = `${this.site()}/omra/reserver/${encodeURIComponent(row.id)}?conv=${encodeURIComponent(ctx.conversation?.id ?? "")}&utm_source=${ctx.channel === "web" ? "chat" : "whatsapp"}&utm_medium=assistant&utm_campaign=conversation`;
      return { data: { url, note: "Lien de réservation Omra : la demande est confirmée par un conseiller." }, effect: { bookingLink: url, omraQuoted: true } };
    }
    // Date ISO : celle demandée si c'est un départ ouvert du voyage, sinon celle du rang de départ.
    const blob = blobOf(row);
    const di = int(args.departure_index, 0, 200);
    const open = this.nextDepartures(blob, 60);
    const wanted = typeof args.date === "string" && open.some((d) => d.start === args.date) ? args.date : null;
    const date = wanted ?? (di !== null ? open.find((d) => d.index === di)?.start ?? null : null);
    const brief = ctx.channel === "web" ? ctx.brief : undefined;
    const kids = cleanAges(args.children_ages);
    const url = bookingUrl(this.site(), {
      packageId: row.id,
      channel: ctx.channel,
      conversationId: ctx.conversation?.id ?? "simulation",
      adults: int(args.adults, 1, 50) ?? brief?.adults ?? null,
      departureIndex: di,
      date,
      ages: kids.length ? kids : brief?.childrenAges ?? null,
    });
    return { data: { url, note: "Le client choisit ses options et envoie sa demande sur le site ; aucun paiement n'est demandé dans la conversation." }, effect: { bookingLink: url, packageId: row.id } };
  }

  /** Dossiers du contact : son compte, ou son numéro sur le dossier (voyageur principal). */
  private async ownReservations(ctx: ToolContext): Promise<Row[]> {
    const c = ctx.contact;
    if (!c || (!c.phone_e164 && !c.user_id)) return [];
    const rows = await this.docs.allRows("reservations", `(data->>'userId' = $2 OR data->>'participants' LIKE $3)`, [c.user_id ?? "-", c.phone_e164 ? `%${c.phone_e164.slice(-9)}%` : "-none-"]);
    return rows.filter((r) => {
      if (c.user_id && r.data.userId === c.user_id) return true;
      if (!c.phone_e164) return false;
      const participants = parseJSON<{ phone?: string }[]>(r.data.participants, []);
      return Array.isArray(participants) && participants.some((p) => normalizePhone(p?.phone) === c.phone_e164);
    });
  }

  async myBookings(ctx: ToolContext) {
    const rows = await this.ownReservations(ctx);
    if (!rows.length) return { bookings: [], note: "Aucun dossier ne correspond au numéro de ce contact : orienter vers l'espace client ou un conseiller." };
    return {
      bookings: rows.slice(-5).map((r) => {
        const t = reservationTravel(r.data, r.created_at);
        return { ref: r.data.ref, package: r.data.packageTitle, status: r.data.status, travel_start: t?.travelStart ?? null, travel_end: t?.travelEnd ?? null, travelers: r.data.totalPax };
      }),
    };
  }

  async balance(args: Json, ctx: ToolContext) {
    const ref = String(args.ref ?? "").trim().toUpperCase();
    const row = (await this.ownReservations(ctx)).find((r) => String(r.data.ref ?? "").toUpperCase() === ref);
    if (!row) return { error: "dossier introuvable pour ce contact" };
    const f = financeOf(row.data, row.created_at, await this.agency.get(), todayIso());
    return {
      ref: row.data.ref,
      total_dh: f.total,
      paid_dh: f.paid,
      remaining_dh: f.remaining,
      next_installment: f.next ? { label: f.next.label, due_date: f.next.dueDate, remaining_dh: f.next.remaining } : null,
      note: "Montants du dossier ; un paiement n'est confirmé que par l'équipe.",
    };
  }

  async callback(args: Json, ctx: ToolContext): Promise<ToolResult> {
    const when = cleanText(args.when, 120);
    const note = cleanText(args.note, 500);
    if (ctx.dryRun || !ctx.conversation) return { data: { ok: true, simulated: ctx.dryRun } };
    await this.store.insertMessage({
      conversation_id: ctx.conversation.id, channel: ctx.channel, direction: "note", origin: "system", status: "sent",
      body: `Rappel demandé${when ? ` : ${when}` : ""}${note ? ` — ${note}` : ""}`,
    });
    const at = new Date().toISOString();
    return { data: { ok: true, note: "Rappel enregistré : un conseiller rappellera le client." }, effect: { callbackAt: at } };
  }
}
