// Photos de la fiche hôtel du catalogue (collection `hotels`), lues pour les
// cartes du parcours de réservation (GET stay-options). Elles appartiennent à
// l'hôtel et sont partagées par tous les voyages qui l'utilisent :
//   gallery:   [{ url, alt? }]  ordonnée, la première = couverture
//   image:     ancien champ (couverture), seul présent sur les fiches d'avant la galerie
//   roomMedia: { single|double|twin|triple|quad: { photos: [{ url, alt? }], description } }
// Même lecture tolérante que src/services/hotelMedia.js du site.

import type { CanonicalRoom } from "../reservations/pricing";

export interface HotelPhoto {
  url: string;
  alt: string;
}

export interface RoomMedia {
  photo: string | null;
  description: string | null;
}

export interface HotelMedia {
  /** Couverture (première photo de la galerie), null sans photo. */
  photo: string | null;
  /** Galerie complète, couverture comprise. */
  photos: HotelPhoto[];
  rooms: Partial<Record<CanonicalRoom, RoomMedia>>;
}

const CANONICAL: CanonicalRoom[] = ["single", "double", "twin", "triple", "quad"];
export const MAX_PUBLIC_PHOTOS = 30;

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
/** Adresse d'image affichable telle quelle : http(s) ou chemin du site (jamais javascript:, data:…). */
const safeUrl = (v: unknown) => {
  const s = text(v, 1000);
  return /^https?:\/\/[^\s"'<>]+$/i.test(s) || /^\/[^/\s"'<>][^\s"'<>]*$/.test(s) ? s : "";
};

function parse(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function photoList(raw: unknown, max: number): HotelPhoto[] {
  const list = parse(raw);
  if (!Array.isArray(list)) return [];
  const out: HotelPhoto[] = [];
  for (const item of list) {
    const url = safeUrl(typeof item === "string" ? item : (item as { url?: unknown })?.url);
    if (!url || out.some((p) => p.url === url)) continue;
    out.push({ url, alt: text((item as { alt?: unknown })?.alt, 160) });
    if (out.length >= max) break;
  }
  return out;
}

/** Photos publiques d'une fiche hôtel (données brutes du document). */
export function hotelMediaOf(data: { gallery?: unknown; image?: unknown; roomMedia?: unknown } | null | undefined): HotelMedia {
  let photos = photoList(data?.gallery, MAX_PUBLIC_PHOTOS);
  const legacy = safeUrl(data?.image);
  if (!photos.length && legacy) photos = [{ url: legacy, alt: "" }];
  const rawRooms = parse(data?.roomMedia);
  const src = rawRooms && typeof rawRooms === "object" && !Array.isArray(rawRooms) ? (rawRooms as Record<string, { photos?: unknown; description?: unknown }>) : {};
  const rooms: HotelMedia["rooms"] = {};
  for (const k of CANONICAL) {
    const photo = photoList(src[k]?.photos, 1)[0]?.url ?? null;
    const description = text(src[k]?.description, 160) || null;
    if (photo || description) rooms[k] = { photo, description };
  }
  return { photo: photos[0]?.url ?? null, photos, rooms };
}
