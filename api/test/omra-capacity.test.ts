import { describe, expect, it, vi } from "vitest";
import { DEFAULT_AGENCY } from "../src/agency/agency";
import { ReservationsService } from "../src/reservations/reservations.service";

// Avant ce correctif, la capacité d'un départ Omra n'était jamais contrôlée
// (findDeparture ne lit que departureDates, absents des programmes Omra).
const OMRA = {
  kind: "omra", v: 2, year: 2026,
  departures: [{ id: "d1", from: "2026-12-20", to: "2027-01-03", capacity: 3 }],
  formulas: [{ id: "f1", makkah: { name: "Emaar" }, madinah: { name: "Taiba" }, prices: { quad: 14700, double: 17200 } }],
};

function service(soldPax: number) {
  const client = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes("pg_advisory_xact_lock")) return { rows: [] };
      if (sql.startsWith("SELECT")) return { rows: [{ collection: "reservations", id: "x", data: { packageId: "omra1", dateFrom: "2026-12-20", travelStart: "2026-12-20", totalPax: soldPax, status: "pending" }, created_at: new Date(), updated_at: new Date() }] };
      return { rows: [{ collection: "reservations", id: "new", data: {}, created_at: new Date(), updated_at: new Date() }] };
    }),
  };
  const db = { transaction: vi.fn(async (fn: (c: typeof client) => unknown) => fn(client)) };
  const docs = { findRow: vi.fn(async () => ({ data: { data: JSON.stringify(OMRA) } })), insert: vi.fn(async () => ({ $id: "e1" })) };
  const emails = { sendForReservation: vi.fn(async () => ({ sent: false })) };
  const audit = { record: vi.fn(async () => undefined) };
  const agency = { get: vi.fn(async () => ({ ...DEFAULT_AGENCY })) };
  const svc = new ReservationsService(db as never, docs as never, emails as never, audit as never, agency as never, { recaptcha: { disabled: true } } as never);
  return { svc, client };
}

const body = { packageId: "omra1", dateFrom: "2026-12-20", dateTo: "2027-01-03", totalPax: 2, hotels: JSON.stringify([{ hotelId: "f1", rooms: [{ type: "double", qty: 2 }] }]) };
const user = { id: "u1", email: "c@example.ma", name: "Client" } as never;

describe("POST /v1/reservations — capacité des départs Omra", () => {
  it("départ plein : 409 departure_full", async () => {
    await expect(service(2).svc.create(body, user)).rejects.toMatchObject({ status: 409, response: { type: "departure_full" } });
  });
  it("places restantes : réservation acceptée sous verrou", async () => {
    const { svc, client } = service(1);
    await expect(svc.create(body, user)).resolves.toMatchObject({ success: true });
    expect(client.query.mock.calls[0][0]).toContain("pg_advisory_xact_lock");
  });
});
