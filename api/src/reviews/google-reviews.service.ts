import { Inject, Injectable, Logger } from "@nestjs/common";
import { CONFIG, type Config } from "../config";
import { SecretsService } from "../secrets/secrets.service";

/**
 * Avis Google de l'agence (Places API « New »), pour la page d'accueil.
 *
 * Google renvoie la note, le nombre d'avis et au plus 5 avis (« les plus
 * pertinents »). Le résultat est gardé en mémoire quelques heures : une page
 * vue ne déclenche pas d'appel facturé. Sans clé, ou si Google ne répond pas,
 * la route renvoie `enabled: false` (ou la dernière réponse valable) et le
 * site garde ses témoignages saisis dans le CMS.
 *
 * Clé : Paramètres → Intégrations, sinon GOOGLE_PLACES_API_KEY (SecretsService).
 * Quand la clé effective change, le cache et la dernière réponse sont oubliés.
 */

const PLACES = "https://places.googleapis.com/v1";
const FIELDS = "id,rating,userRatingCount,reviews,googleMapsUri,googleMapsLinks";
const OK_TTL = 12 * 3600_000;
const FAIL_TTL = 15 * 60_000;
/** Seuls les avis rédigés et notés au moins 4/5 sont affichés (la note globale reste celle de Google). */
const MIN_RATING = 4;

export interface GoogleReview {
  id: string;
  author: string;
  authorUrl: string;
  photo: string;
  rating: number;
  text: string;
  lang: string;
  time: string;
  relative: string;
}

export interface GoogleReviews {
  enabled: boolean;
  rating?: number;
  count?: number;
  /** Fiche Google (tous les avis). */
  url?: string;
  /** Formulaire « Laisser un avis ». */
  writeUrl?: string;
  reviews?: GoogleReview[];
  fetchedAt?: string;
}

type Json = Record<string, any>;

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Réponse Place Details → données publiques du site (pure, testée). */
export function normalizePlace(place: Json, now = new Date()): GoogleReviews {
  const id = str(place.id);
  const links = (place.googleMapsLinks || {}) as Json;
  const reviews: GoogleReview[] = (Array.isArray(place.reviews) ? place.reviews : [])
    .map((r: Json): GoogleReview => {
      const text = r.originalText?.text ? r.originalText : r.text || {};
      return {
        id: str(r.name) || `${str(r.authorAttribution?.displayName)}-${str(r.publishTime)}`,
        author: str(r.authorAttribution?.displayName) || "Client Google",
        authorUrl: str(r.authorAttribution?.uri),
        photo: str(r.authorAttribution?.photoUri),
        rating: Number(r.rating) || 0,
        text: str(text.text).trim(),
        lang: str(text.languageCode),
        time: str(r.publishTime),
        relative: str(r.relativePublishTimeDescription),
      };
    })
    .filter((r: GoogleReview) => r.text && r.rating >= MIN_RATING)
    .sort((a: GoogleReview, b: GoogleReview) => b.rating - a.rating || b.time.localeCompare(a.time));

  return {
    enabled: true,
    rating: Number(place.rating) || 0,
    count: Number(place.userRatingCount) || 0,
    url: str(links.reviewsUri) || str(place.googleMapsUri) || (id ? `https://www.google.com/maps/place/?q=place_id:${id}` : ""),
    writeUrl: str(links.writeAReviewUri) || (id ? `https://search.google.com/local/writereview?placeid=${id}` : ""),
    reviews,
    fetchedAt: now.toISOString(),
  };
}

@Injectable()
export class GoogleReviewsService {
  private readonly logger = new Logger(GoogleReviewsService.name);
  private cache: { value: GoogleReviews; until: number } | null = null;
  /** Dernière réponse valable, servie si Google tombe. */
  private lastGood: GoogleReviews | null = null;
  private inflight: Promise<GoogleReviews> | null = null;
  private placeId = "";
  /** Clé avec laquelle le cache a été rempli. */
  private apiKey = "";

  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly secrets: SecretsService,
  ) {
    this.placeId = config.googlePlaces.placeId;
  }

  async get(): Promise<GoogleReviews> {
    const apiKey = await this.secrets.get("GOOGLE_PLACES_API_KEY");
    if (apiKey !== this.apiKey) {
      // Clé modifiée (sur ce pod ou un autre) : rien de ce qui a été obtenu avec l'ancienne ne reste servi.
      this.apiKey = apiKey;
      this.cache = null;
      this.lastGood = null;
      this.inflight = null;
    }
    if (!apiKey) return { enabled: false };
    if (this.cache && this.cache.until > Date.now()) return this.cache.value;
    if (!this.inflight) {
      const inflight = this.refresh(apiKey).finally(() => {
        if (this.inflight === inflight) this.inflight = null;
      });
      this.inflight = inflight;
    }
    return this.inflight;
  }

  private async refresh(apiKey: string): Promise<GoogleReviews> {
    const current = () => this.apiKey === apiKey;
    try {
      const id = await this.resolvePlaceId(apiKey);
      const place = await this.call(apiKey, `${PLACES}/places/${encodeURIComponent(id)}?languageCode=fr&regionCode=MA`, { method: "GET" }, FIELDS);
      const value = normalizePlace(place);
      if (current()) {
        this.lastGood = value;
        this.cache = { value, until: Date.now() + OK_TTL };
      }
      return value;
    } catch (e) {
      this.logger.warn(`Avis Google indisponibles : ${(e as Error).message}`);
      const value = (current() && this.lastGood) || { enabled: false };
      if (current()) this.cache = { value, until: Date.now() + FAIL_TTL };
      return value;
    }
  }

  /**
   * GOOGLE_PLACE_ID s'il est fourni ; sinon recherche texte (GOOGLE_PLACE_QUERY),
   * en retenant le résultat dont la fiche porte GOOGLE_PLACE_CID quand il est fourni.
   */
  private async resolvePlaceId(apiKey: string): Promise<string> {
    if (this.placeId) return this.placeId;
    const { query, cid } = this.config.googlePlaces;
    if (!query) throw new Error("GOOGLE_PLACE_ID ou GOOGLE_PLACE_QUERY requis");
    const res = await this.call(
      apiKey,
      `${PLACES}/places:searchText`,
      { method: "POST", body: JSON.stringify({ textQuery: query, languageCode: "fr", regionCode: "MA" }) },
      "places.id,places.googleMapsUri,places.displayName",
    );
    const places: Json[] = Array.isArray(res.places) ? res.places : [];
    const match = cid ? places.find((p) => str(p.googleMapsUri).includes(`cid=${cid}`)) : places[0];
    if (!match?.id) throw new Error(`fiche introuvable pour « ${query} »${cid ? ` (cid ${cid})` : ""}`);
    this.placeId = String(match.id);
    this.logger.log(`Fiche Google trouvée : ${this.placeId} — à fixer dans GOOGLE_PLACE_ID`);
    return this.placeId;
  }

  private async call(apiKey: string, url: string, init: RequestInit, fieldMask: string): Promise<Json> {
    const res = await fetch(url, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": fieldMask,
      },
      signal: AbortSignal.timeout(8000),
    });
    const body = (await res.json().catch(() => ({}))) as Json;
    if (!res.ok) throw new Error(`Places API ${res.status} ${str(body.error?.status)} ${str(body.error?.message)}`.trim());
    return body;
  }
}
