import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import ExcelJS from "exceljs";
import { AgencyService } from "../agency/agency";
import { AuditService } from "../audit/audit.service";
import { normalizePhone } from "../chat/chat.core";
import { ChatStore, type ContactRow } from "../chat/chat.store";
import { toDocument, type Row } from "../collections/documents.service";
import type { Caller } from "../collections/policies";
import { badRequest, notFound } from "../common/errors";
import { uniqueId } from "../common/ids";
import { CONFIG, type Config } from "../config";
import { isPackageRow } from "../finance/finance.service";
import { MailerService } from "../mail/mailer.service";
import { Layout } from "../pdf/layout";
import { PushService } from "../push/push.service";
import { isOmraData } from "../reservations/omra";
import { parseJSON, type Departure } from "../reservations/pricing";
import { addDays, nextOccurrence, travelPeriod } from "../reservations/travel-dates";
import { GoogleReviewsService } from "../reviews/google-reviews.service";
import { WhatsappService } from "../whatsapp/whatsapp.service";
import { DossiersService } from "./dossiers.service";
import { MobileRepo } from "./mobile.repo";
import { currentStay, departureRows, departureTravelers, normalizeFlights, normalizeStays, parseRooming, tripDay, unassigned, type CatalogueHotel, type DepartureTraveler, type Rooming, type Stay } from "./ops.core";
import { isoDay, OpsRepo } from "./ops.repo";
import { DeparturesService } from "./overview.service";
import { departureForStart } from "./today";

export const INCIDENT_KINDS = ["flight_delay", "baggage", "health", "hotel", "other"] as const;
const INCIDENT_STATUS = ["open", "handled", "closed"] as const;
const ROOM_FROM_LABEL: Record<string, string> = { Triple: "triple", Double: "double", Single: "single", "Chambre quadruple": "quad", "Chambre triple": "triple", "Chambre double": "double", "Chambre individuelle": "single" };

interface DepartureCtx {
  pkg: Row;
  blob: Record<string, any>;
  title: string;
  start: string;
  end: string;
  dep: (Departure & { stays?: Stay[]; flights?: unknown[] }) | Record<string, any> | null;
  rows: Row[];
  travelers: DepartureTraveler[];
}

/**
 * Voyage (lot 3) : groupe sur place (jour, séjour en cours, accompagnateur,
 * chambres, appels), voyages en cours, incidents, message groupé WhatsApp
 * (consentement « suivi » obligatoire, modèle UTILITY validé), retour (avis,
 * proposition du prochain voyage), liste des chambres et ses exports.
 * Aucun envoi réel dans les tests : WhatsApp passe par la file d'envoi (wa_outbox).
 */
@Injectable()
export class TripsService {
  private readonly logger = new Logger(TripsService.name);
  now = () => Date.now();

  constructor(
    private readonly repo: MobileRepo,
    private readonly ops: OpsRepo,
    private readonly agency: AgencyService,
    private readonly audit: AuditService,
    private readonly dossiers: DossiersService,
    @Inject(CONFIG) private readonly config: Config,
    @Optional() private readonly push?: PushService,
    @Optional() private readonly chat?: ChatStore,
    @Optional() private readonly whatsapp?: WhatsappService,
    @Optional() private readonly mailer?: MailerService,
    @Optional() private readonly reviews?: GoogleReviewsService,
  ) {}

  private today() {
    return new Date(this.now()).toISOString().slice(0, 10);
  }

  /** Départ d'un voyage ou d'un programme Omra : package, dates, dossiers actifs, voyageurs. */
  async departure(packageId: string, from: string): Promise<DepartureCtx> {
    const start = DeparturesService.startOf(from, new Date(this.now()));
    if (!start) throw badRequest("Date de départ invalide (AAAA-MM-JJ attendu).");
    const pkg = await this.repo.findRowOrNull("products", packageId);
    if (!pkg || !isPackageRow(pkg) && !isOmraData(parseJSON(pkg.data.data, {}))) throw notFound("document_not_found", "Voyage introuvable.");
    const blob = parseJSON<Record<string, any>>(pkg.data.data, {});
    const dep = isOmraData(blob)
      ? (Array.isArray(blob.departures) ? blob.departures : []).find((d: Record<string, unknown>) => String(d?.from ?? "").slice(0, 10) === start) ?? null
      : departureForStart(blob, start);
    const rows = departureRows(await this.repo.reservationsOfPackage(packageId), start);
    const fromDep = dep ? (isOmraData(blob) ? (dep.to ? String(dep.to).slice(0, 10) : null) : travelPeriod(dep.from, dep.to, new Date(`${start}T00:00:00Z`))?.travelEnd ?? null) : null;
    const end = fromDep ?? (rows.map((r) => String(r.data.travelEnd ?? "")).filter(Boolean).sort().at(-1) || start);
    const title = String(pkg.data.title ?? "") || String(blob.text?.fr?.title ?? blob.text?.ar?.title ?? "Voyage");
    return { pkg, blob, title, start, end, dep, rows, travelers: departureTravelers(rows) };
  }

  /* ── Groupe sur place ─────────────────────────────────────────────── */

  async trip(packageId: string, from: string) {
    const d = await this.departure(packageId, from);
    const today = this.today();
    const ops = await this.ops.departureOps(packageId, d.start);
    const agency = await this.agency.get();
    const live = tripDay(d.start, d.end, today);
    // Dates saisies sur le web en JJ/MM (départs « perpétuels ») : rapportées à l'année de ce départ.
    const ref = new Date(`${d.start}T00:00:00Z`);
    const iso = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : nextOccurrence(v, ref)?.toISOString().slice(0, 10) ?? null);
    const rawStays = (d.dep as { stays?: Stay[] } | null)?.stays;
    const stays = normalizeStays(rawStays, iso, await this.catalogueHotels(rawStays), today);
    const stay = currentStay(stays, today);
    const rooming = ops?.rooming ?? { hotels: [] };
    return {
      packageId, from: d.start, to: d.end, title: d.title,
      day: live?.day ?? null, nights: live?.nights ?? Math.max(0, Math.round((Date.parse(d.end) - Date.parse(d.start)) / 86_400_000)),
      currentStay: stay ? { city: stay.city ?? null, hotel: stay.hotel ?? null, from: stay.from ?? null, to: stay.to ?? null } : null,
      flights: normalizeFlights((d.dep as { flights?: unknown } | null)?.flights, iso),
      stays,
      guide: ops?.guide ?? null,
      emergency: [
        ...(agency.phones?.[0] ? [{ label: `Agence ${agency.tradeName}`, phone: agency.phones[0] }] : []),
        ...(agency.whatsapp ? [{ label: "WhatsApp agence", phone: agency.whatsapp }] : []),
        ...(ops?.guide?.phone ? [{ label: `Accompagnateur ${ops.guide.name}`, phone: ops.guide.phone }] : []),
      ],
      travelers: d.travelers.length,
      rooms: rooming.hotels.flatMap((h) => h.rooms.map((r) => ({ hotel: h.name, type: r.type, names: r.travelers.map((t) => t.name) }))),
      rollCalls: (await this.ops.rollCalls(packageId, d.start)).map((r) => ({ id: r.id, at: r.at.toISOString(), present: r.present, absent: r.absent.map((a) => a.name), by: r.created_by_name })),
    };
  }

  /** Hôtels du catalogue cités par les étapes (`hotelId`) ; un hôtel supprimé est ignoré (texte saisi gardé). */
  private async catalogueHotels(stays: unknown): Promise<Map<string, CatalogueHotel>> {
    const ids = [...new Set((Array.isArray(stays) ? stays : []).map((s) => (typeof s?.hotelId === "string" ? s.hotelId.trim() : "")).filter(Boolean))].slice(0, 20);
    const rows = await Promise.all(ids.map((id) => this.repo.findRowOrNull("hotels", id)));
    return new Map(rows.flatMap((r, i) => (r ? [[ids[i], r.data as CatalogueHotel] as const] : [])));
  }

  /** Voyageurs du départ pour l'appel du matin (téléphone normalisé quand il est connu). */
  async travelers(packageId: string, from: string) {
    const d = await this.departure(packageId, from);
    return d.travelers.map((t) => ({ dossierId: t.dossierId, travelerId: t.travelerId, name: t.name, phone: normalizePhone(t.phone) ?? t.phone ?? null }));
  }

  async setGuide(packageId: string, from: string, caller: Caller, body: Record<string, unknown>) {
    const d = await this.departure(packageId, from);
    const name = String(body?.name ?? "").trim().slice(0, 80);
    const phone = normalizePhone(body?.phone) ?? String(body?.phone ?? "").trim().slice(0, 30);
    if (!name || !phone) throw badRequest("Nom et téléphone de l'accompagnateur obligatoires.");
    await this.ops.saveDepartureOps(packageId, d.start, "guide", { name, phone }, caller.id);
    await this.audit.record({ caller, collection: "products", documentId: packageId, action: "update", message: `Accompagnateur du départ du ${d.start} : ${name}` });
    return this.trip(packageId, d.start);
  }

  /** Appel du matin : `{ absent: ["<dossierId>:<travelerId>" | { dossierId, travelerId }] }`. */
  async rollCall(packageId: string, from: string, caller: Caller, body: Record<string, unknown>) {
    const d = await this.departure(packageId, from);
    const wanted = (Array.isArray(body?.absent) ? body.absent : []).map((a) => (typeof a === "string" ? a : `${(a as { dossierId?: string })?.dossierId}:${(a as { travelerId?: string })?.travelerId}`));
    const known = new Map(d.travelers.map((t) => [`${t.dossierId}:${t.travelerId}`, t]));
    const absent = wanted.map((k) => known.get(k));
    if (absent.some((a) => !a)) throw badRequest("Voyageur inconnu sur ce départ (format « dossierId:travelerId »).");
    const unique = [...new Set(absent as DepartureTraveler[])];
    const row = await this.ops.insertRollCall({
      id: uniqueId(), package_id: packageId, start: d.start, present: d.travelers.length - unique.length,
      absent: unique.map((t) => ({ travelerId: t.travelerId, dossierId: t.dossierId, name: t.name })), created_by: caller.id, created_by_name: caller.name ?? null,
    });
    await this.audit.record({ caller, collection: "products", documentId: packageId, action: "note", message: `Appel du ${d.start} : ${row.present} présent(s)${unique.length ? `, absent(s) : ${unique.map((t) => t.name).join(", ")}` : ""}` });
    return { id: row.id, at: row.at.toISOString(), present: row.present, absent: row.absent.map((a) => a.name) };
  }

  /** Voyages en cours : départs dont aujourd'hui ∈ [départ, retour] (bornes incluses). */
  async active() {
    const idx = await this.dossiers.index();
    const today = this.today();
    const open = await this.ops.openIncidents();
    const groups = new Map<string, { packageId: string; from: string; to: string; title: string; travelers: number }>();
    for (const i of idx.items) {
      if (i.summary.kind !== "reservation" || !["pending", "confirmed", "paid"].includes(i.summary.status) || !i.packageId || !i.travelStart) continue;
      const end = i.travelEnd ?? i.travelStart;
      if (!tripDay(i.travelStart, end, today)) continue;
      const key = `${i.packageId}|${i.travelStart}`;
      const g = groups.get(key) ?? { packageId: i.packageId, from: i.travelStart, to: end, title: i.summary.title, travelers: 0 };
      g.travelers += i.summary.pax;
      if (end > g.to) g.to = end;
      groups.set(key, g);
    }
    return [...groups.values()]
      .map((g) => ({ ...g, ...tripDay(g.from, g.to, today)!, openIncidents: open.get(`${g.packageId}|${g.from}`) ?? 0 }))
      .sort((a, b) => a.from.localeCompare(b.from));
  }

  /* ── Incidents ────────────────────────────────────────────────────── */

  private incidentView(i: { id: string; kind: string; title: string; detail: string; traveler_ids: string[]; status: string; note: string | null; created_by_name: string | null; created_at: Date; updated_at: Date }) {
    return { id: i.id, kind: i.kind, title: i.title, detail: i.detail, travelerIds: i.traveler_ids, status: i.status, note: i.note, by: i.created_by_name, createdAt: i.created_at.toISOString(), updatedAt: i.updated_at.toISOString() };
  }

  async incidents(packageId: string, from: string) {
    const d = await this.departure(packageId, from);
    return (await this.ops.incidents(packageId, d.start)).map((i) => this.incidentView(i));
  }

  async createIncident(packageId: string, from: string, caller: Caller, body: Record<string, unknown>) {
    const d = await this.departure(packageId, from);
    if (!INCIDENT_KINDS.includes(body?.kind as never)) throw badRequest(`kind : ${INCIDENT_KINDS.join(", ")}.`);
    const title = String(body?.title ?? "").trim().slice(0, 140);
    if (!title) throw badRequest("Titre de l'incident obligatoire.");
    const travelerIds = (Array.isArray(body?.travelerIds) ? body.travelerIds : []).map(String).slice(0, 100);
    const row = await this.ops.insertIncident({ id: uniqueId(), package_id: packageId, start: d.start, kind: String(body.kind), title, detail: String(body?.detail ?? "").trim().slice(0, 2000), traveler_ids: travelerIds, created_by: caller.id, created_by_name: caller.name ?? null });
    await this.audit.record({ caller, collection: "products", documentId: packageId, action: "note", message: `Incident (${String(body.kind)}) sur le départ du ${d.start} : ${title}` });
    void this.push?.notifyStaff("trip_incident", { packageId, packageTitle: d.title, travelStart: d.start, incidentKind: String(body.kind), actorId: caller.id, dedupeKey: `incident:${row.id}` });
    return this.incidentView(row);
  }

  async updateIncident(packageId: string, from: string, id: string, caller: Caller, body: Record<string, unknown>) {
    const d = await this.departure(packageId, from);
    const current = await this.ops.incident(id);
    if (!current || current.package_id !== packageId || isoDay(current.start) !== d.start) throw notFound("incident_not_found", "Incident introuvable.");
    if (!INCIDENT_STATUS.includes(body?.status as never)) throw badRequest("status : open, handled ou closed.");
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 1000) : null;
    const row = (await this.ops.updateIncident(id, String(body.status), note))!;
    await this.audit.record({ caller, collection: "products", documentId: packageId, action: "note", changes: { incident: [current.status, row.status] }, message: `Incident « ${current.title} » : ${current.status} → ${row.status}${note ? ` (${note})` : ""}` });
    return this.incidentView(row);
  }

  /* ── Messages groupés (WhatsApp, file d'envoi) ────────────────────── */

  private async leadContacts(rows: Row[]): Promise<{ row: Row; contact: ContactRow | null }[]> {
    const out: { row: Row; contact: ContactRow | null }[] = [];
    for (const r of rows) {
      const lead = parseJSON<{ phone?: string }[]>(r.data.participants, [])[0];
      const phone = normalizePhone(lead?.phone);
      const contact = this.chat ? (phone ? await this.chat.contactByPhone(phone) : null) ?? (typeof r.data.userId === "string" && r.data.userId ? await this.chat.contactByUser(r.data.userId) : null) : null;
      out.push({ row: r, contact });
    }
    return out;
  }

  private async sendTemplate(rows: Row[], category: "UTILITY" | "MARKETING", body: Record<string, unknown>, caller: Caller, dedupePrefix: string, extra: Record<string, string> = {}) {
    const templateName = String(body?.templateName ?? "").trim();
    const language = String(body?.language ?? "fr").trim() || "fr";
    if (!templateName) throw badRequest("templateName obligatoire (modèle WhatsApp validé).");
    if (!this.chat || !this.whatsapp) throw badRequest("WhatsApp indisponible.");
    const template = await this.chat.template(templateName, language);
    if (!template || template.status !== "APPROVED") throw badRequest("Modèle WhatsApp inconnu ou non validé par Meta.", "template_not_approved");
    if (template.category !== category) throw badRequest(`Modèle ${category} attendu (celui-ci est ${template.category}).`, "template_category");
    const variables = Object.fromEntries(Object.entries((body?.variables ?? {}) as Record<string, unknown>).map(([k, v]) => [k.slice(0, 40), String(v ?? "").slice(0, 500)]));
    const contacts = await this.leadContacts(rows);
    const seen = new Set<string>();
    const recipients: { row: Row; contact: ContactRow }[] = [];
    let withoutConsent = 0;
    for (const { row, contact } of contacts) {
      if (!contact || this.whatsapp.consentIssue(contact, category)) {
        withoutConsent++;
        continue;
      }
      if (seen.has(contact.id)) continue;
      seen.add(contact.id);
      recipients.push({ row, contact });
    }
    if (body?.dryRun === true) return { dryRun: true, recipients: recipients.length, withoutConsent, queued: 0 };
    let queued = 0;
    const bucket = Math.floor(this.now() / 600_000);
    for (const { row, contact } of recipients) {
      const values = { ...(await this.whatsapp.reservationValues(toDocument(row) as Record<string, any>, extra)), ...variables };
      const job = await this.chat.enqueue({
        dedupe_key: `${dedupePrefix}:${templateName}:${contact.id}:${bucket}`, trigger: dedupePrefix.split(":")[0], contact_id: contact.id, reservation_id: row.id,
        template_name: templateName, language, category, payload: { values }, scheduled_for: new Date(this.now()), created_by: caller.id,
      });
      if (job) queued++;
    }
    return { dryRun: false, recipients: recipients.length, withoutConsent, queued, templateName };
  }

  /** Message à tout le groupe : modèle UTILITY, voyageurs avec l'accord « suivi du dossier ». */
  async broadcast(packageId: string, from: string, caller: Caller, body: Record<string, unknown>) {
    const d = await this.departure(packageId, from);
    const out = await this.sendTemplate(d.rows, "UTILITY", body, caller, `broadcast:${packageId}:${d.start}`);
    if (!out.dryRun) await this.audit.record({ caller, collection: "products", documentId: packageId, action: "whatsapp", message: `Message groupé « ${out.templateName} » au départ du ${d.start} : ${out.queued} envoi(s), ${out.withoutConsent} sans accord` });
    return out;
  }

  /* ── Retour : avis et prochain voyage ─────────────────────────────── */

  async returnView(packageId: string, from: string) {
    const d = await this.departure(packageId, from);
    const google = this.reviews ? await this.reviews.get().catch(() => null) : null;
    const reviews = google?.reviews ?? [];
    const destination = `${d.title} ${String(d.pkg.data.country ?? "")}`;
    return {
      reviewRequests: {
        sent: departureRows(await this.repo.reservationsOfPackage(packageId), d.start, ["pending", "confirmed", "paid", "completed"]).filter((r) => r.data.reviewRequestedAt).length,
        reviews: google?.count ?? 0,
        average: google?.rating ?? null,
        writeUrl: google?.writeUrl ?? null,
      },
      // Réponse aux avis : sur la fiche Google (API Google Business non branchée).
      recentReviews: reviews.slice(0, 5).map((r) => ({ id: r.id, author: r.author, rating: r.rating, text: r.text, at: r.time, replied: null, url: google?.url ?? null })),
      suggestions: (await this.dossiers.suggestions(destination)).filter((s) => s.packageId !== packageId),
    };
  }

  /** Proposition du prochain voyage : modèle MARKETING, voyageurs avec l'accord « offres ». */
  async offer(packageId: string, from: string, caller: Caller, body: Record<string, unknown>) {
    const d = await this.departure(packageId, from);
    const target = String(body?.packageId ?? "");
    const next = target ? await this.repo.findRowOrNull("products", target) : null;
    if (!next) throw notFound("document_not_found", "Voyage proposé introuvable.");
    const site = (this.config.seo?.siteUrl ?? "https://www.followmetravel.ma").replace(/\/$/, "");
    const out = await this.sendTemplate(d.rows, "MARKETING", body, caller, `offer:${packageId}:${d.start}`, { package_title: String(next.data.title ?? ""), package_url: `${site}/voyages/${encodeURIComponent(target)}?utm_source=whatsapp&utm_medium=offre&utm_campaign=retour` });
    if (!out.dryRun) await this.audit.record({ caller, collection: "products", documentId: packageId, action: "whatsapp", message: `Proposition « ${String(next.data.title ?? target)} » aux voyageurs du ${d.start} : ${out.queued} envoi(s), ${out.withoutConsent} sans accord offres` });
    return out;
  }

  /**
   * Demandes d'avis (tâche du matin) : J+1 après le retour, une seule fois
   * par client, selon son accord (déclencheur WhatsApp « voyage terminé »).
   * Rattrape les retours des 7 derniers jours si la tâche n'a pas tourné.
   */
  async sendReviewRequests(): Promise<{ candidates: number; queued: number }> {
    if (!this.whatsapp) return { candidates: 0, queued: 0 };
    const today = this.today();
    const all = await this.repo.reservations();
    const asked = new Set<string>();
    const keyOf = (r: Row) => String(r.data.userId || String(r.data.userEmail ?? "").toLowerCase() || r.id);
    for (const r of all) if (r.data.reviewRequestedAt) asked.add(keyOf(r));
    const google = this.reviews ? await this.reviews.get().catch(() => null) : null;
    let candidates = 0;
    let queued = 0;
    for (const r of all) {
      const end = String(r.data.travelEnd ?? "");
      if (!["confirmed", "paid", "completed"].includes(String(r.data.status)) || !end || end >= today || end < addDays(today, -7) || r.data.reviewRequestedAt) continue;
      const key = keyOf(r);
      if (asked.has(key)) continue;
      asked.add(key);
      candidates++;
      const res = await this.whatsapp.enqueueTrigger("reservation_completed", toDocument(r), { review_url: google?.writeUrl ?? "" }, `review:${key}`);
      await this.repo.patch("reservations", r.id, { reviewRequestedAt: new Date(this.now()).toISOString(), reviewRequestChannel: res.queued ? "whatsapp" : `none:${res.reason ?? ""}` });
      if (res.queued) queued++;
    }
    return { candidates, queued };
  }

  /* ── Liste des chambres ───────────────────────────────────────────── */

  /** Proposition à partir des dossiers (hôtels et chambres réservés), voyageurs placés dans l'ordre. */
  static propose(rows: Row[], travelers: DepartureTraveler[]): Rooming {
    const hotels = new Map<string, Rooming["hotels"][number]>();
    for (const r of rows) {
      const people = travelers.filter((t) => t.dossierId === r.id);
      // Circuit : chaque hôtel accueille les mêmes voyageurs, dans le même ordre.
      for (const h of parseJSON<{ name?: string; rooms?: { type?: string; qty?: unknown }[] }[]>(r.data.hotels, [])) {
        const name = String(h?.name ?? "").trim() || "Hôtel";
        const hotel = hotels.get(name) ?? { name, rooms: [] };
        let cursor = 0;
        for (const line of h.rooms ?? []) {
          const type = ROOM_FROM_LABEL[String(line.type)] ?? null;
          if (!type) continue;
          const size = { quad: 4, triple: 3, double: 2, single: 1 }[type]!;
          for (let q = 0; q < (Number(line.qty) || 0); q++) {
            hotel.rooms.push({ type, travelers: people.slice(cursor, cursor + size).map((t) => ({ dossierId: t.dossierId, travelerId: t.travelerId, name: t.name })) });
            cursor += size;
          }
        }
        hotels.set(name, hotel);
      }
    }
    return { hotels: [...hotels.values()] };
  }

  async rooming(packageId: string, from: string) {
    const d = await this.departure(packageId, from);
    const saved = (await this.ops.departureOps(packageId, d.start))?.rooming ?? null;
    const rooming = saved ?? TripsService.propose(d.rows, d.travelers);
    return { saved: !!saved, hotels: rooming.hotels, unassigned: unassigned(rooming, d.travelers) };
  }

  async saveRooming(packageId: string, from: string, caller: Caller, body: Record<string, unknown>) {
    const d = await this.departure(packageId, from);
    const parsed = parseRooming(body, d.travelers);
    if ("error" in parsed) throw badRequest(parsed.error, "rooming_invalid");
    await this.ops.saveDepartureOps(packageId, d.start, "rooming", parsed, caller.id);
    const missing = unassigned(parsed, d.travelers);
    await this.audit.record({ caller, collection: "products", documentId: packageId, action: "update", message: `Liste des chambres du ${d.start} enregistrée (${parsed.hotels.reduce((s, h) => s + h.rooms.length, 0)} chambre(s), ${missing.length} voyageur(s) sans chambre)` });
    return { saved: true, hotels: parsed.hotels, unassigned: missing };
  }

  async exportRooming(packageId: string, from: string, format: "pdf" | "xlsx") {
    const d = await this.departure(packageId, from);
    const { hotels, unassigned: rest } = await this.rooming(packageId, d.start);
    const base = `Liste-des-chambres-${d.title.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-zA-Z0-9]+/g, "-")}-${d.start}`;
    if (format === "xlsx") {
      const wb = new ExcelJS.Workbook();
      for (const h of hotels) {
        const ws = wb.addWorksheet(h.name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Hôtel");
        ws.columns = [{ header: "Chambre", key: "n", width: 10 }, { header: "Type", key: "type", width: 12 }, { header: "Voyageur", key: "name", width: 36 }, { header: "Dossier", key: "dossier", width: 24 }];
        h.rooms.forEach((r, i) => r.travelers.forEach((t) => ws.addRow({ n: i + 1, type: r.type, name: t.name, dossier: t.dossierId })));
      }
      const ws = wb.addWorksheet("Sans chambre");
      ws.columns = [{ header: "Voyageur", key: "name", width: 36 }, { header: "Dossier", key: "dossier", width: 24 }];
      for (const t of rest) ws.addRow({ name: t.name, dossier: t.dossierId });
      return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), filename: `${base}.xlsx`, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
    }
    const agency = await this.agency.get();
    const l = new Layout(agency, "Liste des chambres", [{ label: "Voyage", value: d.title }, { label: "Départ", value: d.start.split("-").reverse().join("/") }]);
    for (const h of hotels) {
      l.section(`${h.name}${h.city ? ` — ${h.city}` : ""}`);
      l.table([{ header: "N°", width: 10 }, { header: "Type", width: 20 }, { header: "Voyageurs", width: 70 }], h.rooms.map((r, i) => [String(i + 1), r.type, r.travelers.map((t) => t.name).join(", ") || "—"]));
    }
    if (rest.length) {
      l.section("Voyageurs sans chambre");
      for (const t of rest) l.paragraph(`• ${t.name}`);
    }
    return { buffer: await l.finish(), filename: `${base}.pdf`, contentType: "application/pdf" };
  }

  /** Envoi au fournisseur (hôtel, compagnie) : email avec la liste en PDF et Excel. */
  async sendRooming(packageId: string, from: string, caller: Caller, body: Record<string, unknown>) {
    const d = await this.departure(packageId, from);
    const email = String(body?.email ?? "").trim().toLowerCase();
    const supplier = body?.supplier === "airline" ? "airline" : "hotel";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest("Adresse email du fournisseur invalide.");
    if (!this.mailer) throw badRequest("Envoi d'emails indisponible.");
    const [pdf, xlsx] = [await this.exportRooming(packageId, d.start, "pdf"), await this.exportRooming(packageId, d.start, "xlsx")];
    const agency = await this.agency.get();
    await this.mailer.send({
      to: email, fromName: agency.tradeName, replyTo: agency.email || undefined,
      subject: `Liste des chambres — ${d.title} — ${d.start.split("-").reverse().join("/")}`,
      html: `<p>Bonjour,</p><p>Veuillez trouver ci-joint la liste des chambres du groupe ${d.title} (départ du ${d.start.split("-").reverse().join("/")}).</p><p>${agency.tradeName}</p>`,
      attachments: [{ filename: pdf.filename, content: pdf.buffer }, { filename: xlsx.filename, content: xlsx.buffer }],
    });
    await this.audit.record({ caller, collection: "products", documentId: packageId, action: "email", message: `Liste des chambres du ${d.start} envoyée au fournisseur (${supplier === "airline" ? "compagnie" : "hôtel"}) : ${email}` });
    return { sent: true, to: email };
  }
}
