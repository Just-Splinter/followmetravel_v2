import { Injectable, Optional } from "@nestjs/common";
import { AgencyService } from "../agency/agency";
import { AuditService } from "../audit/audit.service";
import type { Row } from "../collections/documents.service";
import type { Caller } from "../collections/policies";
import { badRequest, notFound } from "../common/errors";
import { conflict } from "../common/mobile-errors";
import { financeOf, reservationTravel } from "../finance/schedule";
import { reservationPayload } from "../push/push.core";
import { PushService } from "../push/push.service";
import { StorageService } from "../storage/storage.service";
import { isOmraData } from "../reservations/omra";
import { parseJSON } from "../reservations/pricing";
import { todayIso } from "../reservations/travel-dates";
import { DossiersService } from "./dossiers.service";
import { participantsOf } from "./dossiers.core";
import { MobileRepo } from "./mobile.repo";
import { applyStep, departureRows, departureTravelers, pilgrimSummary, pilgrimView, stepsOf } from "./ops.core";

const ROOM_KEYS = ["quad", "triple", "double", "single"] as const;
const OPEN = ["pending", "confirmed", "paid"];
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

type Blob = Record<string, any>;

/**
 * Programme Omra, gestion légère depuis l'app (lot 3) : statut, « dernières
 * places », fermeture d'une formule (refusée ensuite à la réservation et au
 * devis), prix de dernière minute confirmés et journalisés (les dossiers déjà
 * réservés gardent leur prix), étapes des pèlerins.
 */
@Injectable()
export class OmraOpsService {
  now = () => Date.now();

  constructor(
    private readonly repo: MobileRepo,
    private readonly audit: AuditService,
    private readonly agency: AgencyService,
    private readonly dossiers: DossiersService,
    @Optional() private readonly push?: PushService,
    @Optional() private readonly storage?: StorageService,
  ) {}

  private async program(id: string): Promise<{ row: Row; blob: Blob }> {
    const row = await this.repo.findRowOrNull("products", id);
    const blob = parseJSON<Blob>(row?.data.data, {});
    if (!row || !isOmraData(blob)) throw notFound("document_not_found", "Programme Omra introuvable.");
    return { row, blob };
  }

  async view(id: string) {
    const { row, blob } = await this.program(id);
    const reservations = (await this.repo.reservationsOfPackage(id)).filter((r) => OPEN.concat("completed").includes(String(r.data.status ?? "pending")));
    const soldBy = (start: string) => departureRows(reservations, start, OPEN.concat("completed")).reduce((s, r) => s + (Number(r.data.totalPax) || 0), 0);
    const formulaOf = (r: Row) => String(parseJSON<{ hotelId?: unknown }[]>(r.data.hotels, [])[0]?.hotelId ?? r.data.category ?? "");
    const tiers = Array.isArray(blob.tiers) ? blob.tiers : [];
    const text = blob.text ?? {};
    return {
      id: row.id,
      title: str(text.fr?.title) || str(text.ar?.title) || String(row.data.title ?? "") || `Omra ${blob.hijriYear ?? blob.year ?? ""}`.trim(),
      hijriYear: str(blob.hijriYear) || null,
      status: row.data.status === "draft" ? "draft" : "published",
      lastSeats: row.data.lastSeats === true,
      departures: (Array.isArray(blob.departures) ? blob.departures : []).filter((d: Blob) => d?.from).map((d: Blob) => ({
        id: String(d.id ?? d.from), from: String(d.from).slice(0, 10), to: d.to ? String(d.to).slice(0, 10) : null, sold: soldBy(String(d.from).slice(0, 10)), capacity: Number(d.capacity) > 0 ? Number(d.capacity) : null,
      })),
      formulas: (Array.isArray(blob.formulas) ? blob.formulas : []).map((f: Blob) => {
        const tier = tiers.find((t: Blob) => t?.id === f.tierId);
        return {
          id: String(f.id),
          tierLabel: tier ? str(tier.fr) || str(tier.ar) || str(tier.en) : "",
          makkah: str(f.makkah?.nameLatin) || str(f.makkah?.name),
          madinah: str(f.madinah?.nameLatin) || str(f.madinah?.name),
          prices: Object.fromEntries(ROOM_KEYS.map((k) => [k, Number(f.prices?.[k]) || 0])),
          sold: reservations.filter((r) => formulaOf(r) === String(f.id)).reduce((s, r) => s + (Number(r.data.totalPax) || 0), 0),
          closed: f.closed === true,
        };
      }),
    };
  }

  /** Admin : `{ status?: published|draft, lastSeats? }`. */
  async patchProgram(id: string, caller: Caller, body: Record<string, unknown>) {
    const { row } = await this.program(id);
    const patch: Record<string, unknown> = {};
    if (body.status !== undefined) {
      if (body.status !== "published" && body.status !== "draft") throw badRequest("status : published ou draft.");
      patch.status = body.status;
    }
    if (body.lastSeats !== undefined) {
      if (typeof body.lastSeats !== "boolean") throw badRequest("lastSeats : booléen.");
      patch.lastSeats = body.lastSeats;
    }
    if (!Object.keys(patch).length) throw badRequest("Rien à modifier.");
    await this.repo.patch("products", id, patch);
    await this.audit.record({ caller, collection: "products", documentId: id, action: "update", changes: Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, [row.data[k] ?? null, v]])), message: "Programme Omra modifié depuis l'application mobile" });
    this.dossiers.invalidate();
    return this.view(id);
  }

  /**
   * Admin : `{ closed?, prices?, confirm }`. Un changement de prix exige
   * `confirm: true`, est journalisé (ancien → nouveau) et ne touche pas les
   * dossiers déjà réservés (leur prix est figé dans la réservation).
   */
  async patchFormula(id: string, formulaId: string, caller: Caller, body: Record<string, unknown>) {
    await this.program(id);
    // Relu sous verrou : l'éditeur Omra ou une autre modification simultanée n'est pas écrasé.
    const { changes } = await this.repo.mutateLocked("products", id, (row) => {
      const blob = parseJSON<Blob>(row.data.data, {});
      const formulas: Blob[] = Array.isArray(blob.formulas) ? blob.formulas : [];
      const f = formulas.find((x) => String(x.id) === formulaId);
      if (!f) throw notFound("formula_not_found", "Formule introuvable.");
      const changes: Record<string, [unknown, unknown]> = {};
      if (body.closed !== undefined) {
        if (typeof body.closed !== "boolean") throw badRequest("closed : booléen.");
        if (!!f.closed !== body.closed) changes.fermée = [!!f.closed, body.closed];
        if (body.closed) f.closed = true;
        else delete f.closed;
      }
      if (body.prices !== undefined) {
        const prices = body.prices as Record<string, unknown>;
        if (!prices || typeof prices !== "object") throw badRequest("prices : objet { quad, triple, double, single } attendu.");
        const next: Record<string, number> = { ...(f.prices ?? {}) };
        for (const [k, v] of Object.entries(prices)) {
          if (!ROOM_KEYS.includes(k as never)) throw badRequest(`Chambre inconnue : ${k}.`);
          const n = Number(v);
          if (!Number.isFinite(n) || n < 0 || n > 1_000_000) throw badRequest(`Prix invalide (${k}).`);
          if (Number(f.prices?.[k]) !== n) changes[`prix ${k}`] = [Number(f.prices?.[k]) || 0, n];
          next[k] = n;
        }
        if (Object.keys(changes).some((k) => k.startsWith("prix")) && body.confirm !== true) {
          throw conflict("confirm_required", "Changement de prix : confirmation requise ({ confirm: true }). Les dossiers déjà réservés gardent leur prix.");
        }
        f.prices = next;
      }
      if (!Object.keys(changes).length) return { patch: null, result: { changes } };
      return { patch: { data: JSON.stringify(blob) }, result: { changes } };
    });
    if (!Object.keys(changes).length) return this.view(id);
    await this.audit.record({
      caller, collection: "products", documentId: id, action: "update", changes,
      message: `Formule Omra ${formulaId} : ${Object.entries(changes).map(([k, [a, b]]) => `${k} ${String(a)} → ${String(b)}`).join(", ")} (dossiers déjà réservés inchangés)`,
    });
    this.dossiers.invalidate();
    return this.view(id);
  }

  /** Pèlerins d'un départ du programme et synthèse des étapes (« 38 visas acceptés sur 41 »). */
  async pilgrims(id: string, from: string) {
    await this.program(id);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw badRequest("Départ : date AAAA-MM-JJ attendue.");
    const agency = await this.agency.get();
    const rows = departureRows(await this.repo.reservationsOfPackage(id), from);
    const balance = new Map(rows.map((r) => [r.id, financeOf(r.data, r.created_at, agency, todayIso())]));
    const pilgrims = departureTravelers(rows).map((t, i, all) => {
      const f = balance.get(t.dossierId)!;
      const first = all.findIndex((x) => x.dossierId === t.dossierId) === i;
      return pilgrimView(t, f.travel?.travelEnd ?? null, agency.passportValidityMonths, first ? f.remaining : 0);
    });
    return { summary: pilgrimSummary(pilgrims), pilgrims };
  }

  /** `{ step, status, at?, fileId?, note? }` — visa refusé : push à l'équipe et dossier signalé. */
  async updateStep(dossierId: string, travelerId: string, caller: Caller, body: Record<string, unknown>) {
    const row = await this.repo.findRowOrNull("reservations", dossierId);
    if (!row) throw notFound("document_not_found", "Dossier introuvable.");
    const pkg = row.data.packageId ? await this.repo.findRowOrNull("products", String(row.data.packageId)) : null;
    if (!pkg || !isOmraData(parseJSON(pkg.data.data, {}))) throw badRequest("Ce dossier n'est pas un dossier Omra.", "not_omra");
    const people = participantsOf(row.data) as Record<string, unknown>[];
    const index = people.findIndex((p, i) => String(p.id ?? i) === travelerId);
    if (index < 0) throw notFound("traveler_not_found", "Pèlerin introuvable.");
    const at = typeof body.at === "string" && /^\d{4}-\d{2}-\d{2}/.test(body.at) ? body.at.slice(0, 25) : new Date(this.now()).toISOString();
    const fileId = typeof body.fileId === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(body.fileId) ? body.fileId : null;
    if (body.fileId !== undefined && body.fileId !== null && !fileId) throw badRequest("fileId invalide.", "file_invalid");
    // Certificat de vaccin, photo, visa : pièce sensible, envoyée dans le bucket privé (purpose vaccine / photo / visa).
    if (fileId && this.storage && (await this.storage.locate(fileId)) !== "private") throw badRequest("Pièce introuvable dans le stockage privé : envoyez-la avec purpose « vaccine », « photo » ou « visa ».", "file_not_private");
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : undefined;
    const before = stepsOf(people[index]);
    const next = applyStep(before, String(body.step ?? ""), String(body.status ?? ""), at, { fileId, note });
    if (!next) throw badRequest("Étape ou statut inconnu (photo, visa, vaccine, briefing).", "step_invalid");
    const updated = people.map((p, i) => (i === index ? { ...p, omra: next } : p));
    const refused = body.step === "visa" && body.status === "refused" && before.visa.status !== "refused";
    const patch: Record<string, unknown> = { participants: typeof row.data.participants === "string" ? JSON.stringify(updated) : updated };
    if (refused) patch.omraAlert = { kind: "visa_refused", travelerId, at, by: caller.id };
    await this.repo.patch("reservations", dossierId, patch);
    const name = String(people[index].fullName ?? `pèlerin ${index + 1}`);
    await this.audit.record({ caller, collection: "reservations", documentId: dossierId, action: "update", changes: { [`omra.${String(body.step)}`]: [before[body.step as keyof typeof before]?.status ?? null, body.status] }, message: `Omra — ${name} : ${String(body.step)} → ${String(body.status)}${note ? ` (${note})` : ""}` });
    if (refused) {
      const travel = reservationTravel(row.data, row.created_at);
      // Une clé par refus (son heure) : un visa redéposé puis refusé à nouveau alerte encore le
      // gérant. Un double envoi du même refus ne passe pas la transition (déjà « refused »).
      void this.push?.notifyStaff("omra_visa_refused", { ...reservationPayload(dossierId, { ...row.data, travelStart: travel?.travelStart }), actorId: caller.id, dedupeKey: `visa-refused:${dossierId}:${travelerId}:${at}` });
    }
    this.dossiers.invalidate();
    return { travelerId, name, steps: next, alert: refused || !!row.data.omraAlert };
  }
}
