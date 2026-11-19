// Textes des photos d'hôtel du site (cartes d'hôtel, galerie) en FR / EN / AR.
import { useLocale } from "./i18n";

const TEXT = {
  fr: {
    open: "Voir les photos de {name} ({n})",
    open_one: "Agrandir la photo de {name}",
    count: "{n} photos",
    dialog: "Photos de {name}",
    photo_of: "Photo {i} sur {n}",
    prev: "Photo précédente",
    next: "Photo suivante",
    close: "Fermer la galerie",
    none: "Photos de l'hôtel à venir",
    room: "Chambre {room}",
  },
  en: {
    open: "See the photos of {name} ({n})",
    open_one: "Enlarge the photo of {name}",
    count: "{n} photos",
    dialog: "Photos of {name}",
    photo_of: "Photo {i} of {n}",
    prev: "Previous photo",
    next: "Next photo",
    close: "Close the gallery",
    none: "Hotel photos coming soon",
    room: "{room} room",
  },
  ar: {
    open: "عرض صور {name} ({n})",
    open_one: "تكبير صورة {name}",
    count: "{n} صور",
    dialog: "صور {name}",
    photo_of: "الصورة {i} من {n}",
    prev: "الصورة السابقة",
    next: "الصورة التالية",
    close: "إغلاق المعرض",
    none: "صور الفندق قريبًا",
    room: "غرفة {room}",
  },
};

const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined ? m : String(vars[k])));

/** `t(key, vars)` pour les textes des photos d'hôtel, dans la langue du site. */
export function useHotelMediaText() {
  const { locale, isRTL } = useLocale();
  const table = TEXT[locale] || TEXT.fr;
  return { t: (key, vars = {}) => fill(table[key] ?? TEXT.fr[key] ?? key, vars), isRTL };
}
