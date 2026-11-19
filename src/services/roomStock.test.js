import { describe, it, expect } from "vitest";
import {
  bookedOnDeparture,
  bookedRoomsByDeparture,
  computeBookedRooms,
  nextOccurrence,
  ownHeldQty,
  packageHotelEntry,
  reservationTravelStart,
  wouldExceedCapacity,
} from "./roomStock";

const resa = (o) => ({ status: "confirmed", packageId: "p1", hotels: JSON.stringify([{ hotelId: "h1", rooms: [{ type: "Double", qty: 1 }] }]), ...o });

describe("reservationTravelStart", () => {
  it("prend travelStart figé par le serveur", () => {
    expect(reservationTravelStart({ travelStart: "2026-12-05", dateFrom: "01/11" })).toBe("2026-12-05");
  });
  it("sinon la prochaine occurrence de dateFrom à partir de la création du dossier", () => {
    expect(reservationTravelStart({ dateFrom: "05/12", $createdAt: "2026-10-01T10:00:00Z" })).toBe("2026-12-05");
    expect(reservationTravelStart({ dateFrom: "05/02", $createdAt: "2026-10-01T10:00:00Z" })).toBe("2027-02-05");
    expect(reservationTravelStart({ dateFrom: "n'importe quoi", $createdAt: "2026-10-01" })).toBeNull();
  });
  it("29/02 hors année bissextile → 28/02", () => {
    expect(nextOccurrence("29/02", new Date("2026-10-01T00:00:00Z")).toISOString().slice(0, 10)).toBe("2027-02-28");
  });
});

describe("bookedRoomsByDeparture", () => {
  const rows = [
    resa({ travelStart: "2026-11-10", hotels: JSON.stringify([{ hotelId: "h1", rooms: [{ type: "Double", qty: 10 }] }]) }),
    resa({ travelStart: "2026-12-08", status: "pending" }),
    resa({ travelStart: "2026-12-08", status: "cancelled", hotels: JSON.stringify([{ hotelId: "h1", rooms: [{ type: "Double", qty: 5 }] }]) }),
    resa({ travelStart: "2026-12-08", status: "expired" }),
    resa({ travelStart: "2026-12-08", packageId: "p2" }),
  ];
  const map = bookedRoomsByDeparture(rows);

  it("compte par voyage, départ, hôtel et type (dossiers actifs seulement)", () => {
    expect(map).toEqual({
      p1: { "2026-11-10": { h1: { double: 10 } }, "2026-12-08": { h1: { double: 1 } } },
      p2: { "2026-12-08": { h1: { double: 1 } } },
    });
  });

  it("un novembre complet ne bloque pas décembre", () => {
    const quota = 10;
    const nov = bookedOnDeparture(map, { packageId: "p1", start: "2026-11-10", hotelId: "h1", type: "Double" });
    const dec = bookedOnDeparture(map, { packageId: "p1", start: "2026-12-08", hotelId: "h1", type: "Double" });
    expect(wouldExceedCapacity({ draftQty: 1, catalogTotal: quota, globalBooked: nov, originalQty: 0 })).toBe(true);
    expect(wouldExceedCapacity({ draftQty: 2, catalogTotal: quota, globalBooked: dec, originalQty: 1 })).toBe(false);
  });

  it("type comparé sans casse ni espaces (normLabel de l'API)", () => {
    expect(bookedOnDeparture(map, { packageId: "p1", start: "2026-12-08", hotelId: "h1", type: " double " })).toBe(1);
    expect(bookedOnDeparture(map, { packageId: "p1", start: "2027-01-01", hotelId: "h1", type: "Double" })).toBe(0);
  });
});

describe("computeBookedRooms (résumé sans départ choisi)", () => {
  it("garde le départ le plus rempli, pas la somme de l'année", () => {
    const rows = [
      resa({ travelStart: "2026-11-10", hotels: JSON.stringify([{ hotelId: "h1", rooms: [{ type: "Double", qty: 6 }] }]) }),
      resa({ travelStart: "2026-12-08", hotels: JSON.stringify([{ hotelId: "h1", rooms: [{ type: "Double", qty: 4 }] }]) }),
      resa({ travelStart: "2026-12-08", hotels: JSON.stringify([{ hotelId: "h1", rooms: [{ type: "Double", qty: 3 }] }]) }),
    ];
    expect(computeBookedRooms(rows)).toEqual({ h1: { p1: { Double: 7 } } });
  });
});

describe("ownHeldQty", () => {
  it("quantité du dossier lui-même, 0 s'il n'est pas actif", () => {
    const r = resa({ hotels: JSON.stringify([{ hotelId: "h1", rooms: [{ type: "Double", qty: 2 }, { type: "double", qty: 1 }] }]) });
    expect(ownHeldQty(r, "h1", "Double")).toBe(3);
    expect(ownHeldQty({ ...r, status: "cancelled" }, "h1", "Double")).toBe(0);
  });
});

describe("packageHotelEntry", () => {
  const pkg = {
    hotelCategories: [
      { label: "Standard", hotels: [{ hotelId: "h1", allotment: [5] }] },
      { label: "Confort", hotels: [{ hotelId: "h1", allotment: [2] }] },
    ],
  };
  it("prend la formule du dossier (res.category)", () => {
    expect(packageHotelEntry(pkg, "h1", "confort").row.allotment).toEqual([2]);
  });
  it("sinon la première formule qui contient l'hôtel", () => {
    expect(packageHotelEntry(pkg, "h1", undefined).row.allotment).toEqual([5]);
    expect(packageHotelEntry(pkg, "h1", "Inconnue").row.allotment).toEqual([5]);
    expect(packageHotelEntry(pkg, "h9", "Standard")).toBeNull();
  });
});
