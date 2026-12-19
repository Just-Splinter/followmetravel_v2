// Pièces exigées par voyageur (docs/parcours-reservation.md §5) : liste fixée
// par voyage, sinon celle de l'agence ; Omra : passeport, photo, vaccin.
// Chaque pièce déposée devient la pièce jointe `<type>:<voyageur>` du dossier.

export const REQUIRED_KINDS = ["passport", "cin", "passport_or_cin", "photo", "vaccine", "other"] as const;
export type RequiredKind = (typeof REQUIRED_KINDS)[number];
/** Pièces « autre » par voyage (attestation de travail, relevé bancaire…), chacune son emplacement. */
export const MAX_OTHER_DOCUMENTS = 5;
/**
 * Types de fichier qu'un client dépose (passport_or_cin se satisfait d'un passeport ou d'une CIN).
 * Pièces « autre » : la 1re dépose sous « other » (dossiers d'avant), les suivantes sous « other2 »…
 */
export const UPLOAD_KINDS = ["passport", "cin", "photo", "vaccine", "other", "other2", "other3", "other4", "other5"] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];

export interface RequiredDocument {
  kind: RequiredKind;
  /** Libellé affiché (obligatoire pour « autre »). */
  label?: string;
  /** Emplacement de dépôt des pièces « autre » au-delà de la première (« other2 »…), d'après leur rang. */
  slot?: UploadKind;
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
    if (!REQUIRED_KINDS.includes(kind)) continue;
    const label = String(obj.label ?? "").trim().slice(0, 80);
    if (kind === "other") {
      // Plusieurs pièces « autre », une par libellé, chacune déposée à son emplacement (rang).
      const others = out.filter((d) => d.kind === "other");
      if (!label || others.length >= MAX_OTHER_DOCUMENTS || others.some((d) => d.label!.toLowerCase() === label.toLowerCase())) continue;
      out.push(others.length ? { kind, label, slot: `other${others.length + 1}` as UploadKind } : { kind, label });
      continue;
    }
    if (out.some((d) => d.kind === kind)) continue;
    out.push(label ? { kind, label } : { kind });
  }
  return out.length ? out : null;
}

export const documentLabel = (d: RequiredDocument) => d.label || LABELS[d.kind];

/** Types de fichier acceptés pour une pièce exigée. */
export function uploadKindsFor(d: RequiredDocument): UploadKind[] {
  return d.kind === "passport_or_cin" ? ["passport", "cin"] : [d.slot ?? (d.kind as UploadKind)];
}

export interface TravelerDocument {
  kind: RequiredKind;
  /** Emplacement d'une pièce « autre » au-delà de la première (dépôt sous `<slot>:<voyageur>`). */
  slot?: UploadKind;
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
    return { kind: d.kind, ...(d.slot ? { slot: d.slot } : {}), label: documentLabel(d), received: !!hit, key: hit?.key ?? null, at: hit?.at ?? null };
  });
}
