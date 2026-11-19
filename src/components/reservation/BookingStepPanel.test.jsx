import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("../../services/useAgency", () => ({ useAgency: () => ({ offerAcceptHours: 2, paymentDelayHours: 28, reviewAlertHours: 2 }) }));
vi.mock("../../services/database", () => ({ default: { get: vi.fn() }, Collections: { RESERVATIONS: "reservations" } }));

const { default: BookingStepPanel, StepBadge } = await import("./BookingStepPanel");

const render = (res) => renderToStaticMarkup(<BookingStepPanel res={res} onUpdated={() => {}} onRecordPayment={() => {}} notify={() => {}} />);
const ago = (min) => new Date(Date.now() - min * 60000).toISOString();

describe("BookingStepPanel", () => {
  it("dossier ancien (sans bookingStep) : rien", () => {
    expect(render({ $id: "r", status: "pending", $createdAt: ago(5) })).toBe("");
  });
  it("à étudier : actions de l'offre, ancienneté et délai d'alerte", () => {
    const html = render({ $id: "r", status: "pending", bookingStep: "review", $createdAt: ago(185), hotels: "[]" });
    expect(html).toContain("À étudier");
    expect(html).toContain("Valider et envoyer l&#x27;offre");
    expect(html).toContain("Proposer une alternative");
    expect(html).toContain("Refuser");
    expect(html).toContain("au-delà du délai d&#x27;alerte (2 h d&#x27;ouverture)");
    expect(html).toContain("Demande reçue (client)");
  });
  it("offre : échéance et compte à rebours", () => {
    const html = render({ $id: "r", status: "pending", bookingStep: "offer", $createdAt: ago(5), offer: JSON.stringify({ acceptBy: new Date(Date.now() + 90 * 60000).toISOString(), version: 2 }) });
    expect(html).toContain("Acceptation attendue avant le");
    expect(html).toMatch(/reste 1 h (29|30) min/);
    expect(html).toContain("Alternative envoyée (version 2)");
  });
  it("paiement à vérifier : reçu à valider ou refuser", () => {
    const html = render({ $id: "r", status: "pending", bookingStep: "payment_review", $createdAt: ago(5), paymentProofs: [{ id: "pp", amount: 9000, status: "pending" }] });
    expect(html).toContain("Paiement à vérifier");
    expect(html).toContain("Valider le reçu");
    expect(html).toContain("Refuser le reçu");
    expect(html).toContain("Enregistrer le paiement");
  });
  it("annulée : motif", () => {
    const res = { $id: "r", status: "cancelled", bookingStep: "offer", $createdAt: ago(5), cancellation: { reason: "offer_expired" } };
    expect(render(res)).toContain("Offre non acceptée dans le délai");
    expect(renderToStaticMarkup(<StepBadge res={res} />)).toContain("is-bad");
  });
});
