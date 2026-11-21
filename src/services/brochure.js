// Brochure source d'un voyage ou d'une Omra : le PDF (ou le flyer) importé,
// gardé dans le bucket privé de l'API (purpose « brochure ») et décrit sur la
// fiche `products` (attribut `brochure`, JSON). Si l'équipe coche « peut être
// envoyée aux clients », c'est ce fichier qui part sur WhatsApp quand un
// client demande le programme ; sinon le client reçoit le programme PDF
// généré par l'API (une brochure de fournisseur porte son logo, ses prix nets).
import { request } from "./api";
import storage from "./storage";

export const BROCHURE_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";
const TYPES = BROCHURE_ACCEPT.split(",");
/** Plafond d'une pièce jointe WhatsApp (photo) ; l'API refuse au-delà de 20 Mo. */
export const MAX_BROCHURE_BYTES = 16 * 1024 * 1024;

/** Fiche brochure valide, ou null (JSON abîmé, type inconnu). */
export function parseBrochure(raw) {
  let b = raw;
  if (typeof raw === "string") {
    try {
      b = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!b || typeof b !== "object" || Array.isArray(b)) return null;
  const fileId = String(b.fileId ?? "");
  const mimeType = String(b.mimeType ?? "").toLowerCase();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(fileId) || !TYPES.includes(mimeType)) return null;
  return { fileId, name: String(b.name ?? ""), mimeType, size: Number(b.size) || 0, shareable: b.shareable === true, uploadedAt: b.uploadedAt ?? null };
}

/** Fichier accepté comme brochure ? Message d'erreur sinon. */
export function brochureFileError(file) {
  if (!file) return "Aucun fichier.";
  if (!TYPES.includes(String(file.type).toLowerCase())) return "Brochure : PDF, JPEG, PNG ou WebP.";
  if (file.size > MAX_BROCHURE_BYTES) return "Brochure trop lourde pour WhatsApp (16 Mo au plus).";
  return null;
}

/**
 * Brouillon de brochure tenu par un formulaire, résolu à l'enregistrement :
 *  { existing: fiche | null, file: File | null, shareable: bool, removed: bool }
 */
export const brochureDraft = (existing = null, file = null) => {
  const e = parseBrochure(existing);
  return { existing: e, file, shareable: e?.shareable ?? false, removed: false };
};

/**
 * Valeur de l'attribut `brochure` à enregistrer : nouvelle fiche (fichier
 * envoyé au bucket privé), "" (retirée), ou undefined (rien n'a changé).
 */
export async function resolveBrochure(draft, upload = (f) => storage.upload(f, { purpose: "brochure" })) {
  if (!draft) return undefined;
  if (draft.file) {
    const err = brochureFileError(draft.file);
    if (err) throw new Error(err);
    const up = await upload(draft.file);
    return JSON.stringify({
      fileId: up.$id || up.id, name: draft.file.name, mimeType: String(draft.file.type).toLowerCase(), size: draft.file.size,
      shareable: !!draft.shareable, uploadedAt: new Date().toISOString(),
    });
  }
  if (draft.removed && draft.existing) return "";
  if (draft.existing && draft.existing.shareable !== !!draft.shareable) return JSON.stringify({ ...draft.existing, shareable: !!draft.shareable });
  return undefined;
}

/** Lien signé (10 minutes) pour ouvrir la brochure depuis le dashboard. */
export async function brochureLink(fileId) {
  const r = await request("GET", `/v1/files/${encodeURIComponent(fileId)}/url`);
  return r.url;
}
