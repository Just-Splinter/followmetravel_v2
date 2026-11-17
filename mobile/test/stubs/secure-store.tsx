/** The Keychain / Keystore, in memory: tests check what lands here and what does not. */
export const secure = new Map<string, string>();
export const getItemAsync = async (k: string) => secure.get(k) ?? null;
export const setItemAsync = async (k: string, v: string) => void secure.set(k, v);
export const deleteItemAsync = async (k: string) => void secure.delete(k);
