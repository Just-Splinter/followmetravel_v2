import { describe, expect, it } from "vitest";
import {
  DEFAULT_CTA,
  applyPrefill,
  audioFileError,
  durationAdvice,
  durationInfo,
  estimateDuration,
  firstInvalidStep,
  formatBytes,
  formatFit,
  formatSeconds,
  initialVideoState,
  isVideoUrl,
  moveItem,
  musicEntryErrors,
  normalizePrefill,
  normalizeVideo,
  normalizeVideos,
  progressPercent,
  recommendedVideoFormat,
  setVideoLanguage,
  templateForLink,
  textCounter,
  toggleImage,
  validateVideoStep,
  videoFileName,
  videoPayload,
} from "./socialVideo";

const S3 = "https://s3.example/followmetravel/";
const imgs = (n) => Array.from({ length: n }, (_, i) => `${S3}img-${i + 1}`);
const ready = (patch = {}) => ({
  ...initialVideoState({ networks: ["instagram"], media: imgs(3), linkUrl: "https://www.followmetravel.ma/voyages/p1/bali" }),
  texts: { title: "Bali", subtitle: "", price: "À partir de 14 900 DH", dates: "", cta: DEFAULT_CTA.fr },
  ...patch,
});

describe("formats par réseau", () => {
  it("vertical dès qu'Instagram, TikTok ou YouTube est coché ; carré pour Facebook / LinkedIn ; paysage pour X seul", () => {
    expect(recommendedVideoFormat(["facebook", "instagram"])).toBe("vertical");
    expect(recommendedVideoFormat(["tiktok"])).toBe("vertical");
    expect(recommendedVideoFormat(["youtube", "linkedin"])).toBe("vertical");
    expect(recommendedVideoFormat(["facebook"])).toBe("square");
    expect(recommendedVideoFormat(["linkedin", "x"])).toBe("square");
    expect(recommendedVideoFormat(["x"])).toBe("landscape");
    expect(recommendedVideoFormat([])).toBe("vertical");
  });
  it("classe les réseaux cochés : conseillé, acceptable, à éviter", () => {
    expect(formatFit("vertical", ["instagram", "facebook", "linkedin", "tiktok"])).toEqual({ best: ["instagram", "tiktok"], ok: ["facebook"], bad: ["linkedin"] });
    expect(formatFit("landscape", ["tiktok", "youtube"])).toEqual({ best: [], ok: ["youtube"], bad: ["tiktok"] });
    expect(formatFit("square", ["inconnu"])).toEqual({ best: [], ok: [], bad: [] });
  });
});

describe("durées", () => {
  it("estime la durée comme le plan de l'API : ouverture (3 s min.), photos, dates, prix, fin, fondus déduits", () => {
    expect(estimateDuration({ imageCount: 4, durationPerImage: 3, texts: {} })).toBe(13.5);
    expect(estimateDuration({ imageCount: 4, durationPerImage: 3, texts: { price: "14 900 DH", dates: "19 déc." } })).toBe(19);
    expect(estimateDuration({ imageCount: 3, durationPerImage: 2, texts: { price: "x" } })).toBe(11.5);
  });
  it("durée ramenée entre 10 et 45 s par le serveur", () => {
    expect(durationInfo({ imageCount: 10, durationPerImage: 5, texts: { price: "x" } })).toEqual({ raw: 51, total: 45, adjust: "shortened" });
    expect(durationInfo({ imageCount: 2, durationPerImage: 2, texts: {} })).toEqual({ raw: 7.5, total: 10, adjust: "lengthened" });
    expect(durationInfo({ imageCount: 5, durationPerImage: 4, texts: {} }).adjust).toBeNull();
  });
  it("conseille 15 à 30 s pour les Reels et TikTok, explique l'ajustement", () => {
    expect(durationAdvice(20, ["instagram"])).toEqual([]);
    expect(durationAdvice(40, ["instagram", "tiktok"])).toEqual(["Reels et TikTok : 15 à 30 s conseillées (≈ 40 s ici)."]);
    expect(durationAdvice(40, ["facebook"])).toEqual([]);
    expect(durationAdvice({ total: 10, adjust: "lengthened" }, ["facebook"])[0]).toMatch(/allonge/);
    expect(durationAdvice({ total: 45, adjust: "shortened" }, ["facebook"])[0]).toMatch(/raccourcit/);
  });
  it("formats lisibles", () => {
    expect(formatSeconds(24.4)).toBe("24 s");
    expect(formatSeconds(65)).toBe("1 min 05");
    expect(formatBytes(4.24 * 1024 * 1024)).toBe("4,2 Mo");
    expect(formatBytes(850 * 1024)).toBe("850 ko");
    expect(formatBytes(0)).toBe("");
  });
});

describe("modèle, langue, textes", () => {
  it("propose le modèle d'après la page liée", () => {
    expect(templateForLink("https://www.followmetravel.ma/voyages/abc/bali-evasion")).toBe("depart");
    expect(templateForLink("https://www.followmetravel.ma/voyages-organises/indonesie")).toBe("destination");
    expect(templateForLink("https://www.followmetravel.ma/omra")).toBe("omra");
    expect(templateForLink("https://www.followmetravel.ma/contact")).toBe("libre");
    expect(templateForLink("")).toBe("libre");
  });
  it("l'appel à l'action par défaut suit la langue, sauf s'il a été modifié", () => {
    const s = initialVideoState({});
    expect(s.texts.cta).toBe(DEFAULT_CTA.fr);
    expect(setVideoLanguage(s, "ar").texts.cta).toBe(DEFAULT_CTA.ar);
    const custom = { ...s, texts: { ...s.texts, cta: "Appelez-nous" } };
    expect(setVideoLanguage(custom, "ar").texts.cta).toBe("Appelez-nous");
  });
  it("compteurs de caractères", () => {
    expect(textCounter("abc", 60)).toEqual({ count: 3, max: 60, tone: "ok" });
    expect(textCounter("x".repeat(56), 60).tone).toBe("warn");
    expect(textCounter("x".repeat(61), 60).tone).toBe("error");
  });
  it("état initial depuis le post : images sans vidéo, source, format", () => {
    const s = initialVideoState({ networks: ["facebook"], media: [`${S3}a`, `${S3}v.mp4`, `${S3}b`], linkUrl: "" });
    expect(s).toMatchObject({ source: "free", template: "libre", language: "fr", images: [`${S3}a`, `${S3}b`], format: "square", durationPerImage: 3, musicUrl: "" });
  });
});

describe("images : ordre et sélection", () => {
  it("déplace une image (bornes comprises) sans modifier la liste d'origine", () => {
    const list = ["a", "b", "c", "d"];
    expect(moveItem(list, 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveItem(list, 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(moveItem(list, 1, -5)).toEqual(["b", "a", "c", "d"]);
    expect(moveItem(list, 1, 99)).toEqual(["a", "c", "d", "b"]);
    expect(moveItem(list, 7, 0)).toEqual(list);
    expect(list).toEqual(["a", "b", "c", "d"]);
  });
  it("ajoute ou retire une image, 10 au plus, sans doublon", () => {
    expect(toggleImage(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleImage(["a", "b"], "a")).toEqual(["b"]);
    expect(toggleImage(imgs(10), "z")).toHaveLength(10);
  });
  it("reconnaît les vidéos", () => {
    expect(isVideoUrl(`${S3}clip.mp4`)).toBe(true);
    expect(isVideoUrl(`${S3}clip.MP4?v=2`)).toBe(true);
    expect(isVideoUrl(`${S3}abc`)).toBe(false);
    expect(isVideoUrl(`${S3}abc`, { [`${S3}abc`]: "video/mp4" })).toBe(true);
  });
});

describe("validation de l'assistant", () => {
  const opts = { isMediaUrl: (u) => u.startsWith(S3), music: [{ url: `${S3}m.mp3`, title: "Été" }] };
  it("source : modèle, langue, page liée", () => {
    expect(validateVideoStep(ready(), "source", opts)).toEqual([]);
    expect(validateVideoStep(ready({ template: "x", language: "en" }), "source", opts)).toEqual(["Choisissez un modèle.", "Choisissez la langue des textes."]);
    expect(validateVideoStep(ready({ source: "link", linkUrl: "" }), "source", opts)[0]).toMatch(/pas de page liée/);
  });
  it("images : 2 à 10, du stockage public, sans doublon ni vidéo", () => {
    expect(validateVideoStep(ready({ images: imgs(1) }), "images", opts)).toEqual(["Choisissez au moins 2 images."]);
    expect(validateVideoStep(ready({ images: imgs(11) }), "images", opts)).toEqual(["10 images au plus."]);
    expect(validateVideoStep(ready({ images: [`${S3}a`, `${S3}a`] }), "images", opts)).toEqual(["Une image est en double."]);
    expect(validateVideoStep(ready({ images: [`${S3}a`, `${S3}v.mp4`] }), "images", opts)).toEqual(["Une vidéo ne peut pas servir d'image."]);
    expect(validateVideoStep(ready({ images: [`${S3}a`, "https://ailleurs.example/b.jpg"] }), "images", opts)[0]).toMatch(/stockage du site/);
  });
  it("textes : titre obligatoire, longueurs maximales", () => {
    expect(validateVideoStep(ready(), "texts", opts)).toEqual([]);
    const s = ready({ texts: { title: " ", price: "x".repeat(41) }, perImage: { [`${S3}img-2`]: "y".repeat(61) } });
    expect(validateVideoStep(s, "texts", opts)).toEqual(["Écrivez un titre.", "Prix : 40 caractères au plus.", "Texte par image : 60 caractères au plus."]);
    // 1re photo = ouverture (titre) : son texte n'est pas envoyé, donc pas contrôlé.
    expect(validateVideoStep(ready({ perImage: { [`${S3}img-1`]: "y".repeat(61) } }), "texts", opts)).toEqual([]);
  });
  it("réglages : format, durée par image 2 à 5 s, musique de la bibliothèque", () => {
    expect(validateVideoStep(ready(), "settings", opts)).toEqual([]);
    expect(validateVideoStep(ready({ format: "portrait" }), "settings", opts)).toEqual(["Choisissez un format."]);
    expect(validateVideoStep(ready({ durationPerImage: 6 }), "settings", opts)).toEqual(["Durée par image : de 2 à 5 s."]);
    expect(validateVideoStep(ready({ images: imgs(10), durationPerImage: 5 }), "settings", opts)).toEqual([]); // ramenée à 45 s par le serveur
    expect(validateVideoStep(ready({ musicUrl: `${S3}autre.mp3` }), "settings", opts)).toEqual(["Cette musique n'est plus dans la bibliothèque."]);
    expect(validateVideoStep(ready({ musicUrl: `${S3}m.mp3` }), "settings", opts)).toEqual([]);
  });
  it("première étape en erreur", () => {
    expect(firstInvalidStep(ready(), opts)).toBeNull();
    expect(firstInvalidStep(ready({ images: imgs(1), texts: { title: "" } }), opts)).toBe("images");
  });
});

describe("requête POST /v1/social/videos", () => {
  it("corps conforme au contrat, champs vides omis, textes par image dans l'ordre des images", () => {
    const s = ready({ images: [`${S3}b`, `${S3}a`], perImage: { [`${S3}b`]: "ouverture : ignoré", [`${S3}a`]: " Ubud ", [`${S3}x`]: "ignoré" }, musicUrl: `${S3}m.mp3` });
    expect(videoPayload(s, { postId: "p1" })).toEqual({
      postId: "p1",
      format: "vertical",
      engine: "slideshow",
      language: "fr",
      template: "depart",
      images: [`${S3}b`, `${S3}a`],
      texts: { title: "Bali", price: "À partir de 14 900 DH", cta: DEFAULT_CTA.fr, perImage: ["", "Ubud"] },
      durationPerImage: 3,
      musicUrl: `${S3}m.mp3`,
    });
  });
  it("sans post, sans musique ni texte par image", () => {
    const body = videoPayload(ready());
    expect(body).not.toHaveProperty("postId");
    expect(body).not.toHaveProperty("musicUrl");
    expect(body.texts).not.toHaveProperty("perImage");
  });
});

describe("pré-remplissage depuis le catalogue", () => {
  it("ne reprend que les textes renvoyés par l'API (aucun chiffre ajouté)", () => {
    const p = normalizePrefill({ texts: { title: "Bali Évasion", price: "À partir de 14 900 DH", dates: "", subtitle: 12 }, template: "depart", images: [`${S3}h`, { url: `${S3}g` }] });
    expect(p.texts).toEqual({ title: "Bali Évasion", price: "À partir de 14 900 DH" });
    expect(p.template).toBe("depart");
    expect(p.images).toEqual([`${S3}h`, `${S3}g`]);
    expect(normalizePrefill({ title: "Omra", template: "x" })).toMatchObject({ texts: { title: "Omra" }, template: null, images: [] });
    // Forme de l'API : { page: { label }, template, language, texts, images }.
    expect(normalizePrefill({ page: { type: "omra", label: "Omra 2027" }, texts: { title: "عمرة 2027", price: "" } })).toMatchObject({ label: "Omra 2027", texts: { title: "عمرة 2027" } });
    expect(normalizePrefill(null).texts).toEqual({});
  });
  it("remplit les champs vides (ou tout, à la demande) et complète les images manquantes", () => {
    const base = { ...initialVideoState({}), texts: { title: "Mon titre", subtitle: "", price: "", dates: "", cta: DEFAULT_CTA.fr }, images: [`${S3}a`] };
    const p = normalizePrefill({ texts: { title: "Bali", price: "À partir de 14 900 DH", cta: "Réservez vite" }, images: [`${S3}a`, `${S3}b`, "https://ailleurs.example/c"], template: "depart" });
    const soft = applyPrefill(base, p, { isMediaUrl: (u) => u.startsWith(S3) });
    expect(soft.texts).toMatchObject({ title: "Mon titre", price: "À partir de 14 900 DH", cta: "Réservez vite" });
    expect(soft.images).toEqual([`${S3}a`, `${S3}b`]);
    expect(soft.template).toBe("libre");
    const hard = applyPrefill({ ...base, texts: { ...base.texts, dates: "ancienne date" } }, p, { overwrite: true });
    expect(hard.texts).toMatchObject({ title: "Bali", dates: "", price: "À partir de 14 900 DH" });
    expect(hard.template).toBe("depart");
  });
});

describe("rendus", () => {
  it("progression : fraction ou pourcentage, 100 une fois terminé", () => {
    expect(progressPercent(0.42, "rendering")).toBe(42);
    expect(progressPercent(42, "rendering")).toBe(42);
    expect(progressPercent(null, "queued")).toBe(0);
    expect(progressPercent(0.3, "done")).toBe(100);
    expect(progressPercent(250, "rendering")).toBe(100);
  });
  it("normalise un rendu (snake_case ou camelCase, paramètres JSON)", () => {
    const v = normalizeVideo({
      id: "v1", post_id: "p1", status: "done", progress: 1, video_url: `${S3}v1.mp4`, thumbnail_url: `${S3}v1.jpg`, duration_s: 21.4, format: "vertical",
      size_bytes: 4200000, error: null, created_by_name: "Salma", created_at: "2026-11-13T10:00:00Z", finished_at: "2026-11-13T10:01:00Z",
      params: JSON.stringify({ language: "ar", texts: { title: "بالي" } }),
    });
    expect(v).toMatchObject({ id: "v1", postId: "p1", status: "done", progress: 100, videoUrl: `${S3}v1.mp4`, thumbnailUrl: `${S3}v1.jpg`, duration: 21.4, size: 4200000, createdBy: "Salma", title: "بالي", language: "ar" });
    expect(normalizeVideo({ id: "v2", status: "rendering", progress: 0.5, params: { format: "square" } })).toMatchObject({ progress: 50, format: "square", videoUrl: "", duration: null });
  });
  it("liste triée du plus récent au plus ancien", () => {
    const list = normalizeVideos({ videos: [{ id: "a", createdAt: "2026-11-01T00:00:00Z" }, { id: "b", createdAt: "2026-11-10T00:00:00Z" }] });
    expect(list.map((v) => v.id)).toEqual(["b", "a"]);
    expect(normalizeVideos(null)).toEqual([]);
  });
  it("nom de fichier du MP4", () => {
    expect(videoFileName({ title: "Bali — départ du 12 décembre", format: "vertical" })).toBe("bali-depart-du-12-decembre-vertical");
    expect(videoFileName({})).toBe("video");
  });
});

describe("musiques", () => {
  const file = (type, size = 1000, name = "piste.mp3") => ({ type, size, name });
  it("formats et taille du fichier audio", () => {
    expect(audioFileError(file("audio/mpeg"))).toBeNull();
    expect(audioFileError(file("audio/x-m4a", 1000, "a.m4a"))).toBeNull();
    expect(audioFileError(file("", 1000, "a.wav"))).toBeNull();
    expect(audioFileError(file("video/mp4"))).toBe("Formats acceptés : MP3, M4A, AAC ou WAV.");
    expect(audioFileError(file("audio/mpeg", 16 * 1024 * 1024))).toBe("Fichier trop lourd : 15 Mo au plus.");
    expect(audioFileError(null)).toBe("Choisissez un fichier audio.");
  });
  it("fiche d'ajout : titre unique, droits confirmés", () => {
    expect(musicEntryErrors({ file: file("audio/mpeg"), title: "Été", rights: true }, [])).toEqual([]);
    expect(musicEntryErrors({ file: file("audio/mpeg"), title: "été", rights: false }, [{ title: "Été" }])).toEqual([
      "Une piste porte déjà ce titre.",
      "Confirmez que l'agence a les droits d'utilisation de cette musique.",
    ]);
    const full = Array.from({ length: 30 }, (_, i) => ({ title: `P${i}` }));
    expect(musicEntryErrors({ file: file("audio/mpeg"), title: "Nouvelle", rights: true }, full)).toEqual(["Bibliothèque pleine : 30 pistes au plus. Retirez-en une."]);
  });
});
