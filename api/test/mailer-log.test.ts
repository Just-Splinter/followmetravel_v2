import { describe, expect, it, vi } from "vitest";
import { isLogOnlySmtp, MailerService } from "../src/mail/mailer.service";
import type { Config } from "../src/config";

const mailer = (url: string, redirectTo = "") => new MailerService({ smtp: { url, from: "Follow Me Travel recette <admin@followmetravel.ma>", redirectTo } } as unknown as Config);

describe("SMTP_URL=log: (recette)", () => {
  it("reconnu sans tenir compte de la casse ni des espaces", () => {
    expect(isLogOnlySmtp("log:")).toBe(true);
    expect(isLogOnlySmtp(" LOG: ")).toBe(true);
    expect(isLogOnlySmtp("smtps://u:p@mail.example:465")).toBe(false);
    expect(isLogOnlySmtp(undefined)).toBe(false);
  });
  it("l'envoi aboutit sans rien envoyer, adresses masquées dans le journal", async () => {
    const m = mailer("log:");
    expect(m.configured).toBe(true);
    const log = vi.spyOn((m as unknown as { logger: { log: (s: string) => void } }).logger, "log").mockImplementation(() => undefined);
    await expect(m.send({ to: "client.e2e@test.followmetravel.ma", subject: "Votre carnet de voyage", html: "<p>…</p>", attachments: [{ filename: "fiche.pdf", content: Buffer.from("pdf") }] })).resolves.toEqual({ messageId: expect.any(String) });
    const line = String(log.mock.calls[0]?.[0]);
    expect(line).toContain("Votre carnet de voyage");
    expect(line).toContain("c…@test.followmetravel.ma");
    expect(line).not.toContain("client.e2e@");
    expect(line).toContain("1 pièce(s) jointe(s)");
  });
  it("sans SMTP_URL : toujours 503 general_smtp_disabled", async () => {
    await expect(mailer("").send({ to: "a@b.ma", subject: "x", html: "x" })).rejects.toMatchObject({ status: 503 });
  });
});
