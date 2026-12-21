// Outils des tests du parcours de réservation : dépôt en mémoire (mêmes
// conditions de transition que l'UPDATE … WHERE … RETURNING de BookingRepo),
// service assemblé avec des faux pour les e-mails, le stockage, le push.
import { vi } from "vitest";
import { DEFAULT_AGENCY, type Agency } from "../src/agency/agency";
import { BookingService } from "../src/booking/booking.service";
import type { Expect, LockedTx } from "../src/booking/booking.repo";
import type { Send } from "../src/booking/dossier";
import { hotelMediaOf } from "../src/booking/hotel-media";
import type { Row } from "../src/collections/documents.service";
import type { Config } from "../src/config";
import { ACTIVE_STATUSES } from "../src/finance/finance.service";

export class MemBookingRepo {
  rows = new Map<string, Row>();
  locks: string[] = [];

  put(collection: string, id: string, data: Record<string, unknown>, created = new Date("2026-11-18T10:00:00Z")): Row {
    const row: Row = { collection, id, data: structuredClone(data), created_at: created, updated_at: created };
    this.rows.set(`${collection}|${id}`, row);
    return structuredClone(row);
  }

  get(id: string) {
    return this.rows.get(`reservations|${id}`)!.data;
  }

  async findRow(collection: string, id: string): Promise<Row | null> {
    const r = this.rows.get(`${collection}|${id}`);
    return r ? structuredClone(r) : null;
  }

  async activeRows(packageId: string): Promise<Row[]> {
    return [...this.rows.values()].filter((r) => r.collection === "reservations" && r.data.packageId === packageId && ACTIVE_STATUSES.includes(String(r.data.status))).map((r) => structuredClone(r));
  }

  async withDepartureLock<T>(packageId: string, travelStart: string, fn: (tx: LockedTx) => Promise<T>): Promise<T> {
    this.locks.push(`${packageId}|${travelStart}`);
    return fn({
      activeRows: () => this.activeRows(packageId),
      insert: async (id, data) => this.put("reservations", id, data, new Date()),
      transition: (id, expect, patch) => this.transition(id, expect, patch),
    });
  }

  /** Même contrat que BookingRepo.withDossierRow : lecture fraîche puis transition (sérialisées ici). */
  private dossierQueue: Promise<unknown> = Promise.resolve();
  async withDossierRow<T>(id: string, fn: (row: Row | null, transition: (expect: Expect, patch: Record<string, unknown>) => Promise<Row | null>) => Promise<T>): Promise<T> {
    const run = this.dossierQueue.then(async () => fn(await this.findRow("reservations", id), (e, p) => this.transition(id, e, p)));
    this.dossierQueue = run.catch(() => undefined);
    return run;
  }

  async transition(id: string, expect: Expect, patch: Record<string, unknown>): Promise<Row | null> {
    const r = this.rows.get(`reservations|${id}`);
    if (!r) return null;
    const d = r.data;
    if (String(d.status ?? "pending") !== expect.status) return null;
    if (expect.steps && !expect.steps.map((s) => s ?? "").includes(String(d.bookingStep ?? ""))) return null;
    if (expect.absent && d[expect.absent.field] && typeof d[expect.absent.field] === "object" && expect.absent.key in (d[expect.absent.field] as object)) return null;
    if (expect.same && (d[expect.same.field] == null ? null : String(d[expect.same.field])) !== expect.same.value) return null;
    r.data = { ...d, ...structuredClone(patch) };
    r.updated_at = new Date();
    return structuredClone(r);
  }

  async syncRows(): Promise<Row[]> {
    return [...this.rows.values()].filter((r) => r.collection === "reservations" && ["confirmed", "paid"].includes(String(r.data.status))).map((r) => structuredClone(r));
  }

  async flowRows(): Promise<Row[]> {
    return [...this.rows.values()].filter((r) => r.collection === "reservations" && r.data.bookingFlow === "prereservation" && ["pending", "confirmed", "paid"].includes(String(r.data.status))).map((r) => structuredClone(r));
  }

  /** Fiches hôtel du catalogue (données brutes, lues comme BookingRepo.hotelMedia). */
  hotelDocs: Record<string, Record<string, unknown>> = {
    h1: {
      image: "https://media.test/h1.jpg",
      gallery: [{ url: "https://media.test/h1.jpg", alt: "Façade" }, { url: "https://media.test/h1-pool.jpg" }],
      roomMedia: { double: { photos: [{ url: "https://media.test/h1-dbl.jpg" }], description: "Lit queen, 25 m²" }, triple: { photos: [], description: "Trois lits simples" } },
    },
  };

  async hotelMedia(ids: string[]) {
    return new Map(ids.filter((i) => this.hotelDocs[i]).map((i) => [i, hotelMediaOf(this.hotelDocs[i])]));
  }

  async sends(): Promise<Send[]> {
    return [{ at: "2026-11-19T10:00:00.000Z", channel: "email", kind: "prereservation_received", status: "sent" }];
  }

  async tryLock<T>(_name: string, fn: () => Promise<T>) {
    return fn();
  }

  /* Brouillons d'abandon (mêmes contrats que BookingRepo). */
  async upsertDraft(id: string, data: Record<string, unknown>): Promise<Row> {
    const existing = this.rows.get(`booking_drafts|${id}`);
    const merged = existing ? { ...existing.data, ...structuredClone(data) } : structuredClone(data);
    return this.put("booking_drafts", id, merged, existing?.created_at);
  }

  async recoverableDrafts(nowIso: string, limit = 50): Promise<Row[]> {
    return [...this.rows.values()]
      .filter((r) => r.collection === "booking_drafts" && String(r.data.status ?? "pending") === "pending" && String(r.data.recoverAt ?? "") <= nowIso)
      .slice(0, limit)
      .map((r) => structuredClone(r));
  }

  async markDraft(id: string, expectStatus: string, patch: Record<string, unknown>): Promise<Row | null> {
    const r = this.rows.get(`booking_drafts|${id}`);
    if (!r || String(r.data.status ?? "pending") !== expectStatus) return null;
    r.data = { ...r.data, ...structuredClone(patch) };
    r.updated_at = new Date();
    return structuredClone(r);
  }

  async pruneDrafts(beforeIso: string): Promise<void> {
    for (const [k, r] of this.rows) if (r.collection === "booking_drafts" && r.created_at.toISOString() < beforeIso) this.rows.delete(k);
  }

  draft(id: string) {
    return this.rows.get(`booking_drafts|${id}`)?.data;
  }
}

/** Ouvert jour et nuit : échéances = maintenant + N heures, quel que soit le fuseau du Node de test. */
export const ALWAYS_OPEN = Object.fromEntries(["sun", "mon", "tue", "wed", "thu", "fri", "sat"].map((d) => [d, [{ from: "00:00", to: "24:00" }]]));

export const CONFIG = { recaptcha: { disabled: true, secret: "", minScore: 0.5 }, seo: { siteUrl: "https://site.test" }, apiPublicUrl: "https://api.test", dossierLinkSecret: "secret-de-test" } as unknown as Config;

export const HEADERS = ["Hôtel", "Ville", "Nuits", "★", "Triple", "Double", "Single", "2–5 ans"];
export const TRIP = {
  hotelCategories: [{
    label: "Confort", tableHeaders: HEADERS,
    hotels: [
      { hotelId: "h1", name: "Hôtel A", city: "Istanbul", nights: 7, stars: 4, cols: ["9000", "10000", "13000", "5000"], allotment: [0, 1, 0, 0], blockWhenFull: true },
      { hotelId: "h2", name: "Hôtel B", city: "Istanbul", nights: 7, stars: 5, cols: ["", "12000", "16000", ""], allotment: [0, 1, 0, 0], blockWhenFull: false },
    ],
  }],
  departureDates: [{ id: "d1", from: "13/12", to: "20/12", supplement: 500, capacity: 6, guaranteed: true }, { id: "d2", from: "20/12", to: "27/12", closed: true }],
  suppliments: [{ id: "s1", key: "bosphore", label: "Croisière", pricePerPax: 300 }],
};
export const OMRA = {
  kind: "omra", v: 2, year: 2026, childPrice: 9000,
  departures: [{ id: "o1", from: "2026-12-20", to: "2027-01-03", capacity: 40, stays: [{ city: "makkah", nights: 8 }, { city: "madinah", nights: 6 }] }],
  formulas: [{ id: "f1", makkah: { name: "Emaar" }, madinah: { name: "Taiba" }, prices: { quad: 14700, triple: 15500, double: 17200 } }],
};

export function setup(o: { agency?: Partial<Agency>; now?: string } = {}) {
  const repo = new MemBookingRepo();
  repo.put("products", "p1", { title: "Istanbul", status: "published", data: JSON.stringify(TRIP) });
  repo.put("products", "om1", { title: "Omra décembre", status: "published", data: JSON.stringify(OMRA) });
  repo.put("products", "draft", { title: "Brouillon", status: "draft", data: JSON.stringify(TRIP) });
  const agencyData: Agency = { ...DEFAULT_AGENCY, openingHours: ALWAYS_OPEN as Agency["openingHours"], ...o.agency };
  const agency = { get: vi.fn(async () => agencyData) };
  const emails = {
    sendForReservation: vi.fn(async (_t: string, _r: Record<string, unknown>, _p?: Record<string, string>) => ({ sent: true })),
    seedDefaultTemplates: vi.fn(),
    sendPrereservationAbandoned: vi.fn(async (_o: Record<string, unknown>) => ({ sent: true })),
  };
  const audit = { record: vi.fn(async (_e: Record<string, unknown>) => undefined) };
  const storage = { putPrivate: vi.fn(async () => undefined) };
  const pdf = { render: vi.fn(async (type: string) => ({ filename: `${type}.pdf`, buffer: Buffer.from("pdf") })) };
  const push = { notifyStaff: vi.fn() };
  const chat = {
    recordConsent: vi.fn(async () => ({ id: "c1" })),
    conversation: vi.fn(async (id: string) => (id === "conv12345678" ? { id, channel: "whatsapp" } : null)),
    updateConversation: vi.fn(async () => null),
  };
  const svc = new BookingService(repo as never, agency as never, emails as never, audit as never, CONFIG, storage as never, pdf as never, push as never, chat as never);
  let clock = new Date(o.now ?? "2026-11-19T10:00:00Z").getTime();
  svc.now = () => new Date(clock);
  const advance = (hours: number) => {
    clock += hours * 3_600_000;
  };
  const sent = () => emails.sendForReservation.mock.calls.map((c) => c[0]);
  return { svc, repo, emails, audit, storage, pdf, push, chat, agency: agencyData, advance, sent };
}

export const prebook = (over: Record<string, unknown> = {}) => ({
  packageId: "p1", date: "2026-12-13", adults: 2, children: [], hotelId: "h1", optionKey: "Double:1",
  supplements: [{ id: "s1", persons: 1 }],
  contact: { name: "Sara Bennani", phone: "+212 661 234 567", email: "Sara@Example.ma" },
  whatsappConsent: true, notes: "Lit bébé si possible", recaptchaToken: "x", clientTotal: 1,
  ...over,
});

export const file = (mimetype = "image/jpeg", size = 2048) => ({ buffer: Buffer.alloc(size), mimetype, originalname: "recu.jpg", size }) as Express.Multer.File;
