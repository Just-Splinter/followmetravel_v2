export const store = new Map<string, string>();
export default {
  getItem: async (k: string) => store.get(k) ?? null,
  setItem: async (k: string, v: string) => void store.set(k, v),
  removeItem: async (k: string) => void store.delete(k),
  multiRemove: async (ks: string[]) => ks.forEach((k) => store.delete(k)),
  getAllKeys: async () => [...store.keys()],
  multiGet: async (ks: string[]) => ks.map((k) => [k, store.get(k) ?? null]),
  clear: async () => store.clear(),
};
