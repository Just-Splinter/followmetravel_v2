// Langue initiale du site public. Seul un choix explicite (sélecteur de langue)
// est mémorisé, sous LOCALE_CHOICE_KEY ; l'ancienne clé « fmt_locale » était
// écrite à chaque visite (donc « fr » pour tout le monde) et n'est plus lue.
export const LOCALE_CHOICE_KEY = "fmt_locale_choice";
export const LEGACY_LOCALE_KEY = "fmt_locale";

/** ?lang= > choix mémorisé > arabe sur /omra… > français. */
export function initialLocale({ search = "", pathname = "/", choice = null, supported = ["fr", "en", "ar"] } = {}) {
  const ok = (l) => supported.includes(l);
  const fromUrl = new URLSearchParams(search).get("lang");
  if (ok(fromUrl)) return fromUrl;
  if (ok(choice)) return choice;
  if (/^\/omra(\/|$)/.test(pathname)) return "ar";
  return "fr";
}
