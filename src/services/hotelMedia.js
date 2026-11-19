// Photos d'un hôtel du catalogue (collection `hotels`) : elles appartiennent à
// l'hôtel, pas au voyage — tous les voyages qui utilisent cet hôtel les
// partagent. Champs de la fiche hôtel :
//
//   gallery:   [{ url, alt? }]                ordonnée, la première = couverture
//   image:     url de la couverture           (ancien champ, gardé synchronisé :
//                                             tout ce qui lit `image` continue de marcher)
//   roomMedia: { single|double|twin|triple|quad: { photos: [{ url, alt? }], description } }
//
// `rooms` (types de chambre et prix par défaut, [{type, price}]) existait déjà
// sur la fiche : les photos de chambre vivent donc à part, dans `roomMedia`,
// rangées par type canonique (canonicalRoomType de roomTypes.js, miroir de l'API).
// Fonctions pures, testées dans hotelMedia.test.js.
import { CANONICAL_KEYS } from "./roomTypes";

/** Envoi : mêmes types et taille que l'API (storage.controller.ts) ; types qui ont des copies WebP. */
export const UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];
export const UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
export const MAX_GALLERY = 30;
export const MAX_ROOM_PHOTOS = 8;
export const MAX_ALT = 160;
export const MAX_DESCRIPTION = 160;

const str = (v) => (typeof v === "string" ? v.trim() : "");

function parse(raw, fallback) {
  if (raw === null || raw === undefined || raw === "") return fallback;
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw) ?? fallback;
  } catch {
    return fallback;
  }
}

/** Liste de photos tolérante (chaînes, objets, JSON) → [{ url, alt }] sans doublon ni vide. */
export function photoList(raw, max = MAX_GALLERY) {
  const list = parse(raw, []);
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const url = str(typeof item === "string" ? item : item?.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({ url, alt: str(item?.alt).slice(0, MAX_ALT) });
    if (out.length >= max) break;
  }
  return out;
}

/** Galerie de la fiche ; une fiche d'avant la galerie n'a que `image` : elle devient la seule photo. */
export function hotelGallery(doc) {
  const gallery = photoList(doc?.gallery);
  if (gallery.length) return gallery;
  const image = str(doc?.image);
  return image ? [{ url: image, alt: "" }] : [];
}

/** Couverture de l'hôtel (première photo de la galerie), "" sans photo. */
export const hotelCover = (doc) => hotelGallery(doc)[0]?.url || "";

/** Photos et description de chaque type canonique (types absents : liste vide, description ""). */
export function hotelRoomMedia(doc) {
  const raw = parse(doc?.roomMedia, {});
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return Object.fromEntries(
    CANONICAL_KEYS.map((k) => [k, { photos: photoList(src[k]?.photos, MAX_ROOM_PHOTOS), description: str(src[k]?.description).slice(0, MAX_DESCRIPTION) }])
  );
}

/** Nombre total de photos (hôtel + chambres) d'une fiche. */
export function photoCount(doc) {
  return hotelGallery(doc).length + Object.values(hotelRoomMedia(doc)).reduce((s, r) => s + r.photos.length, 0);
}

const cleanPhotos = (list, max) => photoList(list, max).map(({ url, alt }) => (alt ? { url, alt } : { url }));

/**
 * Champs à écrire sur la fiche hôtel : galerie propre, `image` = couverture
 * (compatibilité), types de chambre sans photo ni description retirés.
 */
export function mediaPatch(gallery, roomMedia) {
  const g = cleanPhotos(gallery, MAX_GALLERY);
  const rooms = {};
  for (const k of CANONICAL_KEYS) {
    const photos = cleanPhotos(roomMedia?.[k]?.photos, MAX_ROOM_PHOTOS);
    const description = str(roomMedia?.[k]?.description).slice(0, MAX_DESCRIPTION);
    if (photos.length || description) rooms[k] = { photos, description };
  }
  return { gallery: g, image: g[0]?.url || "", roomMedia: rooms };
}

/** Déplace l'élément `from` à la position `to` (copie). */
export function moveItem(list, from, to) {
  if (from === to || from < 0 || from >= list.length || to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** Photo `i` en couverture (première), l'ordre des autres inchangé. */
export const makeCover = (list, i) => moveItem(list, i, 0);

/** Fichier refusé avant l'envoi : message en français, ou null s'il est accepté. */
export function uploadProblem(file) {
  if (!file) return "Aucun fichier.";
  if (!UPLOAD_TYPES.includes(String(file.type).toLowerCase())) return `« ${file.name} » : format non accepté (JPEG, PNG, WebP ou AVIF).`;
  if (file.size > UPLOAD_MAX_BYTES) return `« ${file.name} » : fichier trop lourd (20 Mo au plus).`;
  return null;
}

/** Fiche du catalogue créée à partir d'une ligne d'hôtel de formule (nom, ville, étoiles). */
export function catalogEntryFromRow(row) {
  return {
    name: str(row?.name),
    city: str(row?.city),
    address: "",
    stars: Math.min(5, Math.max(0, Math.round(Number(row?.stars) || 0))),
    image: "",
    rooms: "[]",
  };
}

const fold = (s) => str(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Hôtels du catalogue proposés pour relier une ligne : même nom d'abord, puis même ville. */
export function linkCandidates(hotels, row, query = "") {
  const q = fold(query);
  const name = fold(row?.name);
  const city = fold(row?.city);
  const score = (h) => (fold(h.name) === name ? 0 : name && fold(h.name).includes(name) ? 1 : city && fold(h.city) === city ? 2 : 3);
  return (hotels || [])
    .filter((h) => !q || fold(h.name).includes(q) || fold(h.city).includes(q))
    .map((h) => ({ h, s: score(h) }))
    .sort((a, b) => a.s - b.s || String(a.h.name).localeCompare(String(b.h.name)))
    .map(({ h }) => h);
}
