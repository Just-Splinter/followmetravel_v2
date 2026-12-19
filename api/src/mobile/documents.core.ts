import { parseJSON } from "../reservations/pricing";
import { parseRequiredDocuments, travelerDocuments, uploadKindsFor } from "../booking/required-documents";
import { participantsOf } from "./dossiers.core";

/**
 * Documents d'un dossier en trois familles (SPECS M5, U-DOC-01) :
 *   agency  générés par l'API (fiche, facture, CGV, programme, échéancier, contrat) ;
 *   client  fournis par le client (passeports, reçus de virement / chèque) ;
 *   trip    voyage (billets, vouchers d'hôtel, visas Omra).
 * Statut : expected (attendu) | received (reçu / disponible) | sent (envoyé au client).
 */

export type DocFamily = "agency" | "client" | "trip";
export type DocStatus = "expected" | "received" | "sent";

export interface DocItem {
  key: string;
  family: DocFamily;
  label: string;
  status: DocStatus;
  fileId?: string;
  /** Type de PDF généré : GET /v1/reservations/:id/documents/:type */
  type?: string;
  at?: string;
}

export interface Attachment {
  key: string;
  fileId: string;
  at: string;
  by?: string | null;
}

export const ATTACH_KEY = /^(passport|cin|vaccine|visa|receipt|ticket|tickets|voucher|insurance|photo|other)(:[A-Za-z0-9_-]{1,40})?$/;

/** Fiche, facture et CGV : le « pack » envoyé par POST /v1/reservations/:id/send-documents. */
const PACK = new Set(["reservation", "facture", "cgv"]);

export function attachmentsOf(data: Record<string, unknown>): Attachment[] {
  const list = parseJSON<Attachment[]>(data.attachments, []);
  return Array.isArray(list) ? list.filter((a) => a && typeof a.key === "string" && typeof a.fileId === "string") : [];
}

export function documentList(data: Record<string, unknown>, o: { isOmra?: boolean } = {}): DocItem[] {
  const status = String(data.status ?? "pending");
  const sentAt = typeof data.documentsSentAt === "string" ? data.documentsSentAt : null;
  const attachments = attachmentsOf(data);
  const attached = (key: string) => [...attachments].reverse().find((a) => a.key === key);
  const confirmed = ["confirmed", "paid", "completed"].includes(status);
  const out: DocItem[] = [];

  const agency: [string, string, boolean][] = [
    ["reservation", "Fiche de réservation", true],
    ["facture", data.invoiceNumber ? `Facture ${String(data.invoiceNumber)}` : "Facture (proforma)", true],
    ["cgv", "Conditions de vente", true],
    ["programme", "Programme du voyage", true],
    ["echeancier", "Échéancier de paiement", status !== "cancelled"],
    ["contrat", "Contrat de vente", confirmed],
  ];
  for (const [key, label, shown] of agency) {
    if (!shown) continue;
    const sent = PACK.has(key) && !!sentAt;
    out.push({ key, family: "agency", label, status: sent ? "sent" : "expected", type: key, ...(sent ? { at: sentAt! } : {}) });
  }

  // Parcours de réservation : pièces exigées par le voyage (passeport, CIN, photo, vaccin…).
  const required = parseRequiredDocuments(data.requiredDocuments);
  participantsOf(data).forEach((p, i) => {
    const who = p.fullName || `voyageur ${i + 1}`;
    if (required) {
      for (const doc of travelerDocuments(required, String(p.id ?? i), attachments)) {
        const file = doc.key ? attached(doc.key) : undefined;
        out.push({ key: doc.key ?? `${uploadKindsFor({ kind: doc.kind, slot: doc.slot })[0]}:${p.id ?? i}`, family: "client", label: `${doc.label} — ${who}`, status: file ? "received" : "expected", ...(file ? { fileId: file.fileId, at: file.at } : {}) });
      }
    } else {
      const key = `passport:${p.id ?? i}`;
      const file = attached(key);
      const complete = !!String(p.passportNumber ?? "").trim() && !!String(p.passportExpiry ?? "").trim();
      out.push({ key, family: "client", label: `Passeport — ${who}`, status: complete || file ? "received" : "expected", ...(file ? { fileId: file.fileId, at: file.at } : {}) });
    }
    if (o.isOmra) {
      const visa = attached(`visa:${p.id ?? i}`);
      out.push({ key: `visa:${p.id ?? i}`, family: "trip", label: `Visa Omra — ${p.fullName || `pèlerin ${i + 1}`}`, status: visa ? "received" : "expected", ...(visa ? { fileId: visa.fileId, at: visa.at } : {}) });
    }
  });

  for (const p of parseJSON<Record<string, unknown>[]>(data.payments, [])) {
    if (!p || !["transfer", "check", "cheque"].includes(String(p.method))) continue;
    const id = String(p.id ?? p.$id ?? "");
    if (!id) continue;
    const file = (typeof p.receiptFileId === "string" && p.receiptFileId) || attached(`receipt:${id}`)?.fileId;
    out.push({ key: `receipt:${id}`, family: "client", label: `Reçu de ${p.method === "transfer" ? "virement" : "chèque"} du ${String(p.date ?? "").slice(0, 10).split("-").reverse().join("/")}`, status: file ? "received" : "expected", ...(file ? { fileId: file } : {}) });
  }

  if (confirmed) {
    const tickets = attached("tickets") ?? attached("ticket");
    out.push({ key: "tickets", family: "trip", label: "Billets d'avion", status: tickets ? "received" : "expected", ...(tickets ? { fileId: tickets.fileId, at: tickets.at } : {}) });
  }
  const hotels = parseJSON<{ name?: string }[]>(data.hotels, []);
  if (Array.isArray(hotels)) {
    hotels.forEach((h, i) => {
      const ready = ["paid", "completed"].includes(status);
      out.push({ key: `voucher:${i}`, family: "trip", label: `Voucher — ${h?.name || `hôtel ${i + 1}`}`, status: ready ? "received" : "expected", type: "voucher" });
    });
  }

  // Pièces jointes libres (assurance, autre…) sans document attendu correspondant.
  for (const a of attachments) {
    if (out.some((d) => d.key === a.key || (a.key === "ticket" && d.key === "tickets"))) continue;
    const family: DocFamily = /^(passport|cin|vaccine|receipt|photo)/.test(a.key) ? "client" : /^(visa|ticket|voucher|insurance)/.test(a.key) ? "trip" : "client";
    out.push({ key: a.key, family, label: a.key.startsWith("insurance") ? "Assurance" : "Document joint", status: "received", fileId: a.fileId, at: a.at });
  }
  return out;
}

export function documentCounts(list: DocItem[]) {
  return { expected: list.length, received: list.filter((d) => d.status !== "expected").length };
}
