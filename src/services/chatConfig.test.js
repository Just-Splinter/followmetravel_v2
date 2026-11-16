import { beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.fn();
vi.mock("./api", () => ({ API_URL: "https://api.test", request: (...a) => request(...a) }));

const store = new Map();
globalThis.sessionStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

async function freshModule() {
  vi.resetModules();
  return import("./chatPublic");
}

describe("réglages publics du chat (mémorisés 2 min)", () => {
  beforeEach(() => {
    store.clear();
    request.mockReset();
  });

  it("un chat activé dans le dashboard apparaît après expiration du cache", async () => {
    request.mockResolvedValueOnce({ enabled: false });
    let m = await freshModule();
    expect(await m.loadChatConfig(1_000)).toEqual({ enabled: false });

    // Nouvelle page dans le même onglet, avant 2 min : réglages mémorisés.
    m = await freshModule();
    expect(await m.loadChatConfig(1_000 + 60_000)).toEqual({ enabled: false });
    expect(request).toHaveBeenCalledTimes(1);

    // Après 2 min : relu, le chat activé apparaît.
    request.mockResolvedValueOnce({ enabled: true });
    m = await freshModule();
    expect(await m.loadChatConfig(1_000 + m.CONFIG_TTL_MS + 1)).toEqual({ enabled: true });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("ancienne clé sans date ignorée ; erreur → fermé, rien de mémorisé", async () => {
    store.set("fmt_chat_config", JSON.stringify({ enabled: false }));
    request.mockRejectedValueOnce(new Error("réseau"));
    let m = await freshModule();
    expect(await m.loadChatConfig(5_000)).toEqual({ enabled: false });
    expect(store.has("fmt_chat_config_v2")).toBe(false);

    request.mockResolvedValueOnce({ enabled: true });
    expect(await m.loadChatConfig(6_000)).toEqual({ enabled: true });
  });
});
