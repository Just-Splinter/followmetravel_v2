// Réserves de sécurité : pièces sensibles privées (liens signés 10 min,
// journal), migration des anciens fichiers, notifications fr / ar.
import { describe, expect, it, vi } from "vitest";
import { moveSensitive } from "../src/cli/move-sensitive-files";
import { STAFF_EVENTS } from "../src/push/push.core";
import { staffDigest, staffLangOf, staffNotification } from "../src/push/push.i18n";
import { ExpoPushService } from "../src/push/expo.service";
import { PrivateFilesController, PrivateFilesService, SIGNED_URL_TTL_S, sensitiveFileIds } from "../src/storage/private-files";

const T0 = Date.parse("2026-11-17T09:00:00Z");

function files(where: Record<string, "private" | "public" | null> = { f1: "private", pub1: "public" }) {
  const storage = {
    locate: vi.fn(async (id: string) => where[id] ?? null),
    getPrivate: vi.fn(async () => ({ buffer: Buffer.from("%PDF"), contentType: "application/pdf" })),
    moveToPrivate: vi.fn(async (id: string) => {
      where[id] = "private";
      return "moved" as const;
    }),
  };
  const audit = { record: vi.fn(async () => {}) };
  const svc = new PrivateFilesService(storage as never, audit as never, { cookie: { secret: "s".repeat(64) }, apiPublicUrl: "https://api.test" } as never);
  let now = T0;
  svc.now = () => now;
  return { storage, audit, svc, advance: (ms: number) => (now += ms), where };
}

describe("pièces sensibles : bucket privé et liens signés", () => {
  it("lien signé de 10 minutes, journalisé (qui, fichier, dossier) ; pièce publique ou inconnue refusée", async () => {
    const { svc, audit } = files();
    const staff = { id: "agent1", name: "Nadia", roles: ["agent"], isAdmin: false, isStaff: true } as never;
    const out = await svc.signedUrl("f1", staff, { dossierId: "r1" });
    expect(out.url).toMatch(/^https:\/\/api\.test\/v1\/files\/f1\/content\?exp=\d+&t=[\w-]{32}$/);
    expect(Date.parse(out.expiresAt) - T0).toBe(SIGNED_URL_TTL_S * 1000);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ caller: staff, collection: "files", documentId: "f1", action: "file_viewed", changes: { dossierId: "r1" } }));
    await expect(svc.signedUrl("pub1", staff, {})).rejects.toMatchObject({ status: 404 });
    await expect(svc.signedUrl("../x", staff, {})).rejects.toMatchObject({ status: 404 });
  });

  it("jeton : valide pendant 10 minutes pour ce fichier seulement, falsification refusée", async () => {
    const { svc, advance } = files();
    const u = new URL((await svc.signedUrl("f1", { id: "a", roles: ["admin"], isAdmin: true, isStaff: true } as never, {})).url);
    const exp = u.searchParams.get("exp");
    const t = u.searchParams.get("t");
    expect(svc.validToken("f1", exp, t)).toBe(true);
    expect(svc.validToken("f2", exp, t)).toBe(false);
    expect(svc.validToken("f1", String(Number(exp) + 3600), t)).toBe(false);
    advance(SIGNED_URL_TTL_S * 1000 + 1000);
    expect(svc.validToken("f1", exp, t)).toBe(false);
  });

  it("routes : équipe seulement pour le lien ; contenu servi sans cache avec un jeton valide, 403 sinon", async () => {
    const { svc } = files();
    const ctrl = new PrivateFilesController(svc);
    expect(() => ctrl.url({ user: { id: "c", labels: [], name: "", email: "" } } as never, "f1")).toThrow();
    const out = await ctrl.url({ user: { id: "k", labels: ["accounting"], name: "K", email: "k@x" } } as never, "f1", "r9");
    const u = new URL(out.url);
    const res = { set: vi.fn(), send: vi.fn() };
    await ctrl.content("f1", u.searchParams.get("exp")!, u.searchParams.get("t")!, res as never);
    expect(res.set).toHaveBeenCalledWith(expect.objectContaining({ "Cache-Control": "private, no-store", "Content-Type": "application/pdf" }));
    expect(res.send).toHaveBeenCalledWith(Buffer.from("%PDF"));
    await expect(ctrl.content("f1", u.searchParams.get("exp")!, "faux", res as never)).rejects.toMatchObject({ status: 403 });
  });

  it("migration : ids sensibles des dossiers et dépenses ; --dry-run ne déplace rien, --apply déplace, idempotent", async () => {
    const ids = sensitiveFileIds(
      [{ data: { attachments: [{ key: "passport:0", fileId: "pub1" }], payments: JSON.stringify([{ id: "p", receiptFileId: "f1" }]), participants: JSON.stringify([{ omra: { vaccine: { status: "received", fileId: "vac1" } } }]) } }],
      ["exp1", null],
    );
    expect(ids.sort()).toEqual(["exp1", "f1", "pub1", "vac1"]);
    const { storage } = files({ f1: "private", pub1: "public", vac1: "public", exp1: null });
    const dry = await moveSensitive(storage as never, ids, false);
    expect(dry.results).toMatchObject({ f1: "already_private", pub1: "would_move", vac1: "would_move", exp1: "missing" });
    expect(storage.moveToPrivate).not.toHaveBeenCalled();
    const applied = await moveSensitive(storage as never, ids, true);
    expect(applied.results).toMatchObject({ pub1: "moved", vac1: "moved" });
    expect((await moveSensitive(storage as never, ids, true)).results).toMatchObject({ pub1: "already_private", vac1: "already_private" });
  });
});

describe("notifications en arabe selon la langue de l'appareil", () => {
  it.each(STAFF_EVENTS.map((e) => e.key))("%s : titre arabe, même lien, aucune donnée personnelle", (event) => {
    const p = { reservationId: "r1", ref: "FMT-1", packageTitle: "Istanbul", pax: 2, travelStart: "2026-12-05", conversationId: "c1", postTitle: "Promo", count: 3, leadKind: "quote" as const, destination: "Bali", clientId: "k1", packageId: "p1" };
    const fr = staffNotification(event, p, "fr");
    const ar = staffNotification(event, p, "ar");
    expect(ar.title).toMatch(/[؀-ۿ]/);
    expect(ar.title).not.toBe(fr.title);
    expect(ar.url).toBe(fr.url);
    expect(ar.tag).toBe(fr.tag);
  });

  it("récapitulatif arabe ; langue lue dans Accept-Language", () => {
    expect(staffDigest("installment_overdue", [{}, {}, {}], "ar").title).toBe("3 أقساط متأخرة");
    expect(staffLangOf("ar-MA,ar;q=0.9")).toBe("ar");
    expect(staffLangOf("fr-FR")).toBe("fr");
    expect(staffLangOf(undefined)).toBe("fr");
  });

  it("Expo : chaque appareil reçoit sa langue ; l'historique garde les deux", async () => {
    const devices = [{ id: "d1", user_id: "u1", device_id: "a", expo_token: "ExponentPushToken[aaaaaaaaaa01]", locale: "ar" }, { id: "d2", user_id: "u2", device_id: "b", expo_token: "ExponentPushToken[aaaaaaaaaa02]", locale: "fr" }];
    const inbox: Record<string, unknown>[] = [];
    const db = {
      query: vi.fn(async (sql: string, p: unknown[]) => {
        if (sql.includes("push:inbox-insert")) inbox.push(...JSON.parse(String(p[0])));
        if (sql.includes("push:devices-of")) return { rows: devices, rowCount: 2 };
        return { rows: [], rowCount: 0 };
      }),
    };
    const sent: { to: string; title: string }[] = [];
    const transport = {
      post: vi.fn(async (_u: string, body: { to: string; title: string }[]) => {
        sent.push(...body);
        return { status: 200, json: { data: body.map(() => ({ status: "ok", id: "t" })) } };
      }),
    };
    const svc = new ExpoPushService(db as never, transport as never, {} as never);
    const fr = staffNotification("reservation_new", { packageTitle: "Bali", reservationId: "r1" }, "fr");
    const ar = staffNotification("reservation_new", { packageTitle: "Bali", reservationId: "r1" }, "ar");
    await svc.deliver([{ messageId: "m1", type: "reservation_new", title: fr.title, body: fr.body, titleAr: ar.title, bodyAr: ar.body, webUrl: fr.url, userIds: ["u1", "u2"] }]);
    expect(sent.find((m) => m.to.endsWith("01]"))!.title).toBe("حجز جديد");
    expect(sent.find((m) => m.to.endsWith("02]"))!.title).toBe("Nouvelle réservation");
    expect(inbox[0]).toMatchObject({ title: "Nouvelle réservation", title_ar: "حجز جديد" });
  });
});
