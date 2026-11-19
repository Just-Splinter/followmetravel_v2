import { Injectable, Optional } from "@nestjs/common";
import { AgencyService, type Agency } from "../agency/agency";
import { AuditService } from "../audit/audit.service";
import type { Row } from "../collections/documents.service";
import type { Caller } from "../collections/policies";
import { badRequest, forbidden, notFound } from "../common/errors";
import { uniqueId } from "../common/ids";
import { FinanceService, costsTotal, isPackageRow } from "../finance/finance.service";
import { financeOf } from "../finance/schedule";
import { isOmraData } from "../reservations/omra";
import { parseJSON, type PackageData } from "../reservations/pricing";
import { todayIso } from "../reservations/travel-dates";
import { isAgentOnly } from "./access";
import { documentCounts, documentList } from "./documents.core";
import {
  type DossierItem, type DossierSummary, bookingPageOf, filterDossiers, isProspectRow, leadRequest, pageOf, parseNotes, participantsOf,
  pipelineCounts, prospectItem, reservationItem, matchesQuery,
} from "./dossiers.core";
import { bookingDetail } from "./booking.core";
import { MobileRepo } from "./mobile.repo";
import { maskPassport, passportStatus, phoneKey, toE164 } from "./rules";
import { timelineOf } from "./stage";

export interface DossierIndex {
  at: number;
  today: string;
  agency: Agency;
  items: DossierItem[];
  byId: Map<string, DossierItem>;
  quotesSent: Map<string, string>;
}

/** Index réutilisé quelques secondes (Aujourd'hui, compteurs et liste appelés ensemble à l'ouverture de l'app). */
const INDEX_TTL_MS = 5_000;
export const LOST_REASONS = ["prix", "dates", "concurrence", "sans_reponse", "autre"] as const;

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** Voyageur d'un dossier pour l'app : passeport toujours masqué. */
export function travelerView(p: Record<string, any>, i: number, travelStart: string | null, travelEnd: string | null, months: number) {
  const birth = typeof p.birthDate === "string" ? p.birthDate.slice(0, 10) : "";
  const ref = travelStart ?? todayIso();
  const age = /^\d{4}-\d{2}-\d{2}$/.test(birth) ? Number(ref.slice(0, 4)) - Number(birth.slice(0, 4)) - (ref.slice(5) < birth.slice(5) ? 1 : 0) : null;
  const st = passportStatus(p.passportNumber, p.passportExpiry, travelEnd, months);
  return {
    id: String(p.id ?? i),
    fullName: String(p.fullName ?? "").trim() || `Voyageur ${i + 1}`,
    type: p.type === "child" || (age !== null && age < 12) ? "child" : "adult",
    passport: { masked: maskPassport(p.passportNumber), expiry: str(p.passportExpiry)?.slice(0, 10) ?? null, valid: st.valid, reason: st.reason },
  };
}

/**
 * Financement d'un dossier (même contenu que GET /v1/reservations/:id/finance).
 * Coûts et marge (rentabilité) : gérant et comptabilité seulement.
 */
export function financeFor(row: Pick<Row, "id" | "data" | "created_at">, agency: Agency, caller: Caller, today = todayIso()) {
  const f = { ...financeOf(row.data, row.created_at, agency, today), payments: paymentsView(row.data) };
  if (isAgentOnly(caller)) return { reservationId: row.id, ...f };
  const costs = costsTotal(row.data);
  return { reservationId: row.id, ...f, costs, margin: f.total - costs };
}

/** Paiements du dossier pour l'onglet « Paiements » (format du contrat ; chèque renvoyé « cheque »). */
export function paymentsView(data: Record<string, unknown>) {
  const list = parseJSON<Record<string, unknown>[]>(data.payments, []);
  return (Array.isArray(list) ? list : [])
    .filter((p) => p && Number(p.amount))
    .map((p) => ({
      id: String(p.id ?? p.$id ?? ""),
      amount: Number(p.amount) || 0,
      method: p.method === "check" ? "cheque" : String(p.method ?? "other"),
      date: String(p.date ?? "").slice(0, 10) || null,
      by: (p.byName as string) || (p.by as string) || null,
      clientRef: (p.clientRef as string) || null,
      receiptFileId: (p.receiptFileId as string) || null,
    }))
    .sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? "")));
}

/**
 * Dossiers de l'app : index (réservations + prospects), liste paginée,
 * compteurs du pipeline, fiche dossier, prospects, recherche globale.
 */
@Injectable()
export class DossiersService {
  private cache: DossierIndex | null = null;
  now = () => Date.now();

  constructor(
    private readonly repo: MobileRepo,
    private readonly agencyService: AgencyService,
    private readonly audit: AuditService,
    @Optional() private readonly finance?: FinanceService,
  ) {}

  /** Après une écriture de l'app : la prochaine lecture repart de la base. */
  invalidate() {
    this.cache = null;
  }

  async index(fresh = false): Promise<DossierIndex> {
    if (!fresh && this.cache && this.now() - this.cache.at < INDEX_TTL_MS) return this.cache;
    const [reservations, clients, quotesSent, agency] = await Promise.all([this.repo.reservations(), this.repo.clients(), this.repo.quotesSent(), this.agencyService.get()]);
    const today = todayIso();
    const now = this.now();
    const resItems = reservations.map((r) => reservationItem(r, agency, today, now));
    // Fiche convertie : une réservation (même email ou téléphone) créée après sa dernière demande.
    const latest = new Map<string, string>();
    const remember = (k: string | null | undefined, at: string) => {
      if (k && (latest.get(k) ?? "") < at) latest.set(k, at);
    };
    for (const i of resItems) {
      remember(i.email ? `e:${i.email.toLowerCase()}` : null, i.createdAt);
      const pk = phoneKey(i.summary.phone);
      remember(pk ? `p:${pk}` : null, i.createdAt);
    }
    const prospects = clients
      .filter((c) => isProspectRow(c.data))
      .filter((c) => {
        const since = str(c.data.lastRequestAt) ?? c.created_at.toISOString();
        const email = str(c.data.email)?.toLowerCase();
        const pk = phoneKey(c.data.phone);
        const converted = [email ? `e:${email}` : null, pk ? `p:${pk}` : null].some((k) => k && (latest.get(k) ?? "") >= since);
        return !converted;
      })
      .map((c) => prospectItem(c, today, quotesSent.has(c.id)));
    const items = [...resItems, ...prospects];
    this.cache = { at: this.now(), today, agency, items, byId: new Map(items.map((i) => [`${i.summary.kind}:${i.summary.id}`, i])), quotesSent };
    return this.cache;
  }

  /* ── Liste et compteurs ───────────────────────────────────────────── */

  async list(caller: Caller, q: Record<string, unknown>) {
    const limit = Math.min(Math.max(Number(q.limit) || 30, 1), 100);
    const idx = await this.index();
    const items = filterDossiers(idx.items, {
      stage: typeof q.stage === "string" ? q.stage : null,
      filter: typeof q.filter === "string" ? q.filter : null,
      q: typeof q.q === "string" ? q.q.slice(0, 80) : null,
      userId: caller.id,
    });
    const summaries = items.map((i) => i.summary);
    return q.filter === "prereservation" ? bookingPageOf(summaries, q.cursor, limit) : pageOf(summaries, q.cursor, limit);
  }

  async counts(caller: Caller, mine: boolean) {
    const idx = await this.index();
    return pipelineCounts(mine ? idx.items.filter((i) => i.summary.assignedTo === caller.id) : idx.items);
  }

  /* ── Fiche dossier (réservation) ──────────────────────────────────── */

  async detail(id: string, caller: Caller) {
    const row = await this.repo.findRowOrNull("reservations", id);
    if (!row) throw notFound("document_not_found", "Dossier introuvable.");
    const agency = await this.agencyService.get();
    const today = todayIso();
    const d = row.data as Record<string, any>;
    const item = reservationItem(row, agency, today, this.now());
    const finance = financeFor(row, agency, caller, today);
    const f = finance;
    const audit = await this.repo.auditOf("reservations", id, 60);
    const statusChanges = audit
      .map((a) => ({ at: new Date(a.at).toISOString(), status: (a.changes as Record<string, unknown> | null)?.status }))
      .filter((a): a is { at: string; status: [unknown, unknown] } => Array.isArray(a.status))
      .map((a) => ({ at: a.at, to: String(a.status[1]) }));
    const pkg = d.packageId ? await this.repo.findRowOrNull("products", String(d.packageId)) : null;
    const pkgData = parseJSON<PackageData & Record<string, unknown>>(pkg?.data.data, {});
    const docs = documentList(d, { isOmra: isOmraData(pkgData) });
    const clientId = await this.repo.clientIdFor(item.email?.toLowerCase() ?? null, phoneKey(item.summary.phone));
    return {
      summary: item.summary,
      // Fiche client (GET /v1/mobile/clients/:id) : même email, sinon même téléphone ; null si aucune.
      clientId,
      // Pré-réservation du parcours en ligne (demande, offre, échéances, reçus) ; null pour les autres dossiers.
      booking: bookingDetail(row.id, d, row.created_at, agency, this.now()),
      // Signalement Omra (visa refusé…) posé par l'étape du pèlerin ; null sinon.
      omraAlert: d.omraAlert && typeof d.omraAlert === "object" ? d.omraAlert : null,
      reservation: {
        packageId: str(d.packageId),
        packageTitle: str(d.packageTitle),
        category: str(d.category),
        hotels: parseJSON(d.hotels, []),
        dateFrom: str(d.dateFrom),
        dateTo: str(d.dateTo),
        travelStart: f.travel?.travelStart ?? null,
        travelEnd: f.travel?.travelEnd ?? null,
        totalPax: Number(d.totalPax) || 0,
        // Nombre de voyageurs saisis : le détail (passeports masqués) est dans `travelers`.
        participants: participantsOf(d).length,
        supplements: parseJSON(d.supplements, []),
        status: String(d.status ?? "pending"),
        priceVerified: d.priceVerified !== false,
        assignedTo: str(d.assignedTo),
        validation: {
          sentAt: str(d.documentsSentAt),
          openedAt: str(d.clientOpenedAt),
          validatedAt: str(d.clientValidatedAt),
          cgvAcceptedAt: str(d.clientValidatedAt),
        },
      },
      finance,
      travelers: participantsOf(d).map((p, i) => travelerView(p, i, f.travel?.travelStart ?? null, f.travel?.travelEnd ?? null, agency.passportValidityMonths)),
      documents: documentCounts(docs),
      timeline: timelineOf({
        kind: "reservation", createdAt: row.created_at.toISOString(), status: d.status, statusChanges,
        payments: parseJSON<{ date?: string; amount?: unknown }[]>(d.payments, []).map((p) => ({ date: p.date, amount: Number(p.amount) || 0 })),
        total: f.total, travelStart: f.travel?.travelStart, travelEnd: f.travel?.travelEnd, cancelledAt: str(d.cancelledAt), today,
      }),
      activity: audit.slice(0, 30).map((a) => ({
        at: new Date(a.at).toISOString(),
        who: a.user_name || "Système",
        message: a.message || (a.changes && typeof a.changes === "object" ? `Modifié : ${Object.keys(a.changes).join(", ")}` : a.action),
      })),
    };
  }

  /* ── Prospects ────────────────────────────────────────────────────── */

  private async prospectRow(id: string): Promise<Row> {
    const row = await this.repo.findRowOrNull("clients", id);
    if (!row) throw notFound("document_not_found", "Prospect introuvable.");
    return row;
  }

  async prospect(id: string) {
    const row = await this.prospectRow(id);
    const d = row.data;
    const req = leadRequest(d);
    const quotes = await this.repo.quotesOf(id);
    return {
      id: row.id,
      name: str(d.name) ?? "",
      phone: toE164(d.phone) ?? str(d.phone),
      email: str(d.email),
      source: String(d.source ?? "manual"),
      request: req,
      createdAt: row.created_at.toISOString(),
      isNew: !d.openedAt,
      assignedTo: str(d.assignedTo),
      callbackAt: str(d.callbackAt),
      lost: d.lost && typeof d.lost === "object" ? d.lost : null,
      notes: parseNotes(d.notes),
      quotes: quotes.map((q) => ({ id: q.id, total: Number(q.total), packageId: q.package_id, createdAt: q.created_at.toISOString(), sentAt: q.sent_at?.toISOString() ?? null, channel: q.sent_channel })),
      suggestions: await this.suggestions(req.destination),
    };
  }

  /** Voyages du catalogue proches de la demande (destination), prochain départ et prix « dès ». */
  async suggestions(destination: string | null) {
    if (!this.finance) return [];
    const upcoming = await this.finance.upcomingDepartures(365, 50).catch(() => []);
    const words = String(destination ?? "")
      .normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
      .split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
    const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    const seen = new Set<string>();
    const pick = (list: typeof upcoming) =>
      list.filter((u) => !u.closed && !seen.has(u.packageId) && seen.add(u.packageId)).slice(0, 3).map((u) => ({ packageId: u.packageId, title: u.title, nextDeparture: u.start, fromPrice: u.price }));
    const matching = words.length ? upcoming.filter((u) => words.some((w) => norm(`${u.title} ${u.country}`).includes(w))) : [];
    const out = pick(matching);
    return out.length ? out : pick(upcoming);
  }

  /** Saisie manuelle (bouton +) : fiche `clients`, attribuée à son auteur, déjà « ouverte ». */
  async createProspect(caller: Caller, body: Record<string, unknown>) {
    const name = clip(body.name, 120);
    const phone = toE164(body.phone);
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(body.email ?? "")) ? String(body.email).trim().toLowerCase().slice(0, 200) : "";
    if (!name) throw badRequest("Nom du prospect obligatoire.");
    if (!phone && !email) throw badRequest("Un téléphone (marocain ou international) ou un email est obligatoire.");
    const now = new Date(this.now()).toISOString();
    const request = { destination: clip(body.destination, 120), dates: clip(body.dates, 120), pax: clip(body.pax, 20), budget: clip(body.budget, 120), message: clip(body.message, 1500), at: now };
    const line = `[mobile — ${now.slice(0, 10)} — ${caller.name ?? caller.id}] ${[request.destination && `Destination : ${request.destination}`, request.dates && `Période : ${request.dates}`, request.pax && `Voyageurs : ${request.pax}`, request.budget && `Budget : ${request.budget}`].filter(Boolean).join(" · ")}${request.message ? `\n${request.message}` : ""}`;
    const existing = (await this.repo.clients()).find((c) => (email && str(c.data.email)?.toLowerCase() === email) || (phone && phoneKey(c.data.phone) === phoneKey(phone)));
    if (existing) {
      await this.repo.patch("clients", existing.id, { notes: [String(existing.data.notes ?? ""), line].filter(Boolean).join("\n").slice(-4000), request, lastRequestAt: now, assignedTo: str(existing.data.assignedTo) ?? caller.id });
      await this.audit.record({ caller, collection: "clients", documentId: existing.id, action: "note", message: "Nouvelle demande saisie depuis l'application mobile" });
      this.invalidate();
      return { ...(await this.prospect(existing.id)), existing: true };
    }
    const id = uniqueId();
    await this.repo.insert("clients", id, {
      name, email, phone: phone ?? "", notes: line, source: "manual", newsletter: false, request, lastRequestAt: now,
      assignedTo: caller.id, openedAt: now, openedBy: caller.id, ...(body.callbackAt && /^\d{4}-\d{2}-\d{2}/.test(String(body.callbackAt)) ? { callbackAt: String(body.callbackAt).slice(0, 25) } : {}),
    });
    await this.audit.record({ caller, collection: "clients", documentId: id, action: "create", message: "Prospect saisi depuis l'application mobile" });
    this.invalidate();
    return { ...(await this.prospect(id)), existing: false };
  }

  /** `assignedTo`, `notes` (texte ajouté), `lost: { reason } | null`, `callbackAt`. */
  async patchProspect(id: string, caller: Caller, body: Record<string, unknown>) {
    const row = await this.prospectRow(id);
    const patch: Record<string, unknown> = {};
    const log: string[] = [];
    if ("assignedTo" in body) {
      const to = body.assignedTo === null || body.assignedTo === "" ? null : String(body.assignedTo).slice(0, 40);
      if (to && to !== caller.id && isAgentOnly(caller) && to !== str(row.data.assignedTo)) {
        // Un conseiller peut prendre un prospect ; l'attribuer à un collègue reste au gérant.
        throw forbidden("Attribuer un prospect à un collègue : réservé au gérant.");
      }
      if (to && !(await this.repo.staffIds()).includes(to)) throw badRequest("Membre de l'équipe inconnu.");
      patch.assignedTo = to ?? "";
      log.push(to ? "attribué" : "désattribué");
    }
    if (typeof body.notes === "string" && body.notes.trim()) {
      const text = String(body.notes).trim().slice(0, 2000);
      patch.notes = [String(row.data.notes ?? ""), `[note — ${new Date(this.now()).toISOString().slice(0, 10)} — ${caller.name ?? caller.id}] ${text}`].filter(Boolean).join("\n").slice(-4000);
      log.push("note ajoutée");
    }
    if ("callbackAt" in body) {
      const v = body.callbackAt;
      if (v !== null && v !== "" && !/^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/.test(String(v))) throw badRequest("callbackAt : date ISO attendue.");
      patch.callbackAt = v ? String(v).slice(0, 25) : "";
      log.push(v ? "rappel programmé" : "rappel retiré");
    }
    let unsetLost = false;
    if ("lost" in body) {
      if (body.lost === null || body.lost === false) {
        unsetLost = true;
        log.push("rouvert");
      } else {
        const reason = String((body.lost as Record<string, unknown>)?.reason ?? "");
        if (!LOST_REASONS.includes(reason as (typeof LOST_REASONS)[number])) throw badRequest(`Raison obligatoire : ${LOST_REASONS.join(", ")}.`);
        patch.lost = { reason, note: clip((body.lost as Record<string, unknown>)?.note, 300) || null, at: new Date(this.now()).toISOString(), by: caller.id };
        log.push(`perdu (${reason})`);
      }
    }
    if (!log.length) throw badRequest("Rien à modifier.");
    if (Object.keys(patch).length) await this.repo.patch("clients", id, patch);
    if (unsetLost) await this.repo.unset("clients", id, ["lost"]);
    await this.audit.record({ caller, collection: "clients", documentId: id, action: "update", message: `Prospect ${log.join(", ")} (application mobile)` });
    this.invalidate();
    return this.prospect(id);
  }

  async openedProspect(id: string, caller: Caller) {
    await this.prospectRow(id);
    const at = new Date(this.now()).toISOString();
    const first = await this.repo.markOpened("clients", id, at, caller.id);
    if (first) await this.audit.record({ caller, collection: "clients", documentId: id, action: "update", message: "Prospect ouvert pour la première fois" });
    this.invalidate();
    const row = await this.prospectRow(id);
    return { openedAt: String(row.data.openedAt ?? at), openedBy: str(row.data.openedBy), first };
  }

  /* ── Recherche globale ────────────────────────────────────────────── */

  async search(q: string) {
    const text = q.trim();
    if (text.length < 2) throw badRequest("Recherche : 2 caractères au moins.");
    const [idx, clients, products] = await Promise.all([this.index(), this.repo.clients(), this.repo.products()]);
    const lower = text.toLowerCase();
    const key = phoneKey(text);
    const clientHits = clients
      .filter((c) => (key && phoneKey(c.data.phone) === key) || [c.data.name, c.data.email].some((v) => String(v ?? "").toLowerCase().includes(lower)))
      .slice(0, 10)
      .map((c) => ({ id: c.id, name: str(c.data.name) ?? str(c.data.email) ?? "Client", phone: toE164(c.data.phone) ?? str(c.data.phone) }));
    const dossiers: DossierSummary[] = idx.items.filter((i) => matchesQuery(i, text)).map((i) => i.summary).slice(0, 20);
    const packages = products
      .filter(isPackageRow)
      .filter((p) => String(p.data.title ?? "").toLowerCase().includes(lower))
      .slice(0, 10)
      .map((p) => ({ id: p.id, title: String(p.data.title ?? "") }));
    return { clients: clientHits, dossiers, packages };
  }
}
