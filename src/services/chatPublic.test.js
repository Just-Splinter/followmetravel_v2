import { describe, expect, it } from "vitest";
import {
  REF_ALPHABET, awaitingReply, clientMsgId, consentPayload, isRefCode, isRtlText, mergeMessages, pollInterval, prefilledText, refCode,
} from "./chatPublic";

describe("code [ref:…] du bouton WhatsApp", () => {
  it("6 caractères de l'alphabet de l'API, sans caractères ambigus", () => {
    let i = 0;
    const seq = [0, 0.5, 0.999, 0.1, 0.2, 0.75];
    const code = refCode(() => seq[i++ % seq.length]);
    expect(code).toHaveLength(6);
    expect(isRefCode(code)).toBe(true);
    expect(code[0]).toBe(REF_ALPHABET[0]);
    expect(code[2]).toBe(REF_ALPHABET[REF_ALPHABET.length - 1]);
    for (let k = 0; k < 50; k++) expect(isRefCode(refCode())).toBe(true);
    expect(isRefCode("ABC0O1")).toBe(false);
    expect(isRefCode("ABCDE")).toBe(false);
  });

  it("message pré-rempli : voyage, départ, voyageurs, puis le code", () => {
    expect(prefilledText({ packageTitle: "Istanbul", departure: "12/03", pax: 2, code: "ABCDEF" })).toBe(
      "Bonjour Follow Me Travel, je suis intéressé(e) par « Istanbul », départ du 12/03, 2 voyageur(s). [ref:ABCDEF]",
    );
    expect(prefilledText({})).toBe("Bonjour Follow Me Travel, je souhaite des informations sur vos voyages.");
    expect(prefilledText({ code: "XYZ234" })).toMatch(/\[ref:XYZ234\]$/);
  });
});

describe("chat : sondage et fil", () => {
  it("intervalle : court en attente de réponse, long sinon, aucun fermé ou caché", () => {
    expect(pollInterval({ open: false })).toBeNull();
    expect(pollInterval({ open: true, hidden: true, waiting: true })).toBeNull();
    expect(pollInterval({ open: true, waiting: true })).toBe(2500);
    expect(pollInterval({ open: true, typing: true })).toBe(2500);
    expect(pollInterval({ open: true })).toBe(8000);
  });

  it("fusion par id, ordre chronologique, doublons ignorés", () => {
    const a = { id: "a", from: "system", text: "Bonjour", at: "2026-11-15T10:00:00.000Z" };
    const b = { id: "b", from: "visitor", text: "Prix ?", at: "2026-11-15T10:01:00.000Z" };
    const c = { id: "c", from: "agent", text: "Voici", at: "2026-11-15T10:02:00.000Z" };
    const merged = mergeMessages([a, b], [b, c, a]);
    expect(merged.map((m) => m.id)).toEqual(["a", "b", "c"]);
    expect(mergeMessages(null, [c, a]).map((m) => m.id)).toEqual(["a", "c"]);
    expect(awaitingReply([a, b])).toBe(true);
    expect(awaitingReply(merged)).toBe(false);
    expect(awaitingReply([])).toBe(false);
  });

  it("sens du texte et identifiants de message", () => {
    expect(isRtlText("مرحبا، بشحال العمرة؟")).toBe(true);
    expect(isRtlText("Salam, bch7al l'omra ?")).toBe(false);
    expect(clientMsgId()).toMatch(/^[a-z0-9]{6,32}$/);
  });

  it("consentements : textes seulement pour les cases cochées", () => {
    const texts = { textUtility: "Suivi", textMarketing: "Offres" };
    expect(consentPayload({ utility: true, marketing: false }, texts)).toEqual({ utility: true, marketing: false, textUtility: "Suivi", textMarketing: "" });
    expect(consentPayload({}, texts)).toEqual({ utility: false, marketing: false, textUtility: "", textMarketing: "" });
  });
});
