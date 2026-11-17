export const documentDirectory = 'file:///doc/';
export const files = new Set<string>();
export const makeDirectoryAsync = async () => undefined;
export const copyAsync = async ({ to }: { from: string; to: string }) => void files.add(to);
export const deleteAsync = async (uri: string) => void files.delete(uri);
export const getInfoAsync = async (uri: string) => ({ exists: files.has(uri) });
