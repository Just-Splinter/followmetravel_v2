// Pièces exigées par voyageur (docs/parcours-reservation.md §5) : liste fixée
// par voyage, sinon celle de l'agence ; Omra : passeport, photo, vaccin.
// Chaque pièce déposée devient la pièce jointe `<type>:<voyageur>` du dossier.

export const REQUIRED_KINDS = ["passport", "cin", "passport_or_cin", "photo", "vaccine", "other"] as const;
export type RequiredKind = (typeof REQUIRED_KINDS)[number];
/** Types de fichier qu'un client dépose (passport_or_cin se satisfait d'un passeport ou d'une CIN). */
export const UPLOAD_KINDS = ["passport", "cin", "photo", "vaccine", "other"] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];

export interface RequiredDocument {
  kind: RequiredKind;
  /** Libellé affiché (obligatoire pour « autre »). */
  label?: string;
}

export const DEFAULT_REQUIRED_DOCUMENTS: RequiredDocument[] = [{ kind: "passport" }];
export const OMRA_REQUIRED_DOCUMENTS: RequiredDocument[] = [
  { kind: "passport" },
  { kind: "photo" },
  { kind: "vaccine", label: "Certificat de vaccination contre la méningite" },
];

const LABELS: Record<RequiredKind, string> = {
  passport: "Passeport",
  cin: "CIN",
  passport_or_cin: "Passeport ou CIN",
  photo: "Photo d'identité",
  vaccine: "Certificat de vaccination",
  other: "Autre pièce",
};

export const isUploadKind = (v: unknown): v is UploadKind => UPLOAD_KINDS.includes(v as UploadKind);

/** `["passport", { kind: "other", label: "…" }]` → liste propre ; null si absente ou vide. */
export function parseRequiredDocuments(raw: unknown): RequiredDocument[] | null {
  let list: unknown = raw;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(list)) return null;
  const out: RequiredDocument[] = [];
  for (const item of list) {
    const obj = (typeof item === "object" && item !== null ? item : { kind: item }) as Record<string, unknown>;
    const kind = String(obj.kind ?? "") as RequiredKind;
    if (!REQUIRED_KINDS.includes(kind) || out.some((d) => d.kind === kind)) continue;
    const label = String(obj.label ?? "").trim().slice(0, 80);
    if (kind === "other" && !label) continue;
    out.push(label ? { kind, label } : { kind });
  }
  return out.length ? out : null;
}

export const documentLabel = (d: RequiredDocument) => d.label || LABELS[d.kind];

/** Types de fichier acceptés pour une pièce exigée. */
export function uploadKindsFor(d: RequiredDocument): UploadKind[] {
  return d.kind === "passport_or_cin" ? ["passport", "cin"] : [d.kind];
}

export interface TravelerDocument {
  kind: RequiredKind;
  label: string;
  received: boolean;
  /** Pièce jointe qui satisfait l'exigence (`passport:t1`…). */
  key: string | null;
  at: string | null;
}

/** Pièces d'un voyageur : exigées, déposées (dernier dépôt), manquantes. */
export function travelerDocuments(required: RequiredDocument[], travelerId: string, attachments: { key: string; at?: string }[]): TravelerDocument[] {
  return required.map((d) => {
    const keys = uploadKindsFor(d).map((k) => `${k}:${travelerId}`);
    const hit = [...attachments].reverse().find((a) => keys.includes(a.key));
    return { kind: d.kind, label: documentLabel(d), received: !!hit, key: hit?.key ?? null, at: hit?.at ?? null };
  });
}
