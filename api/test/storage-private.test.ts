// Dépôt d'une pièce sensible (reçu, passeport) : si le bucket privé refuse (absent, droits
// manquants), le client reçoit une 503 explicite, pas une « Internal server error ».
import { describe, expect, it, vi } from "vitest";
import { StorageService } from "../src/storage/storage.service";

const config = { s3: { endPoint: "localhost", port: 9000, useSSL: false, accessKey: "k", secretKey: "s", bucket: "fmt", privateBucket: "fmt-private" } } as never;
const file = { buffer: Buffer.from("x"), mimetype: "image/png", originalname: "reçu.png", size: 1 };

describe("stockage privé", () => {
  it("refus du bucket privé (AccessDenied) → 503 storage_unavailable avec un message pour le client", async () => {
    const svc = new StorageService(config);
    (svc as unknown as { client: { putObject: unknown } }).client.putObject = vi.fn(async () => {
      throw Object.assign(new Error("Access Denied."), { code: "AccessDenied" });
    });
    const err = await svc.putPrivate("f1", file).then(() => null, (e) => e);
    expect(err.getStatus()).toBe(503);
    expect(err.getResponse()).toMatchObject({ type: "storage_unavailable", message: expect.stringMatching(/WhatsApp/) });
  });

  it("dépôt accepté : objet privé, sans cache public, nom d'origine conservé", async () => {
    const svc = new StorageService(config);
    const putObject = vi.fn(async () => ({}));
    (svc as unknown as { client: { putObject: unknown } }).client.putObject = putObject;
    await svc.putPrivate("f2", file);
    expect(putObject).toHaveBeenCalledWith("fmt-private", "f2", file.buffer, 1, expect.objectContaining({ "Cache-Control": "private, no-store", "X-Amz-Meta-Original-Name": encodeURIComponent("reçu.png") }));
  });
});
