import { useSyncExternalStore } from 'react';

/**
 * Opens the "Encaisser" sheet from anywhere: the dock's + (no dossier: the person picks one) or
 * a dossier's footer (dossier already chosen).
 */
/** « Valider le reçu » of a pre-reservation: the client's receipt, its amount and channel. */
export type CollectPreset = { amount: number | null; method: 'cash' | 'transfer'; receiptFileId: string };
type CollectState = { open: boolean; dossierId: string | null; preset: CollectPreset | null };
let state: CollectState = { open: false, dossierId: null, preset: null };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function openCollect(dossierId: string | null = null, preset: CollectPreset | null = null) {
  state = { open: true, dossierId, preset: dossierId ? preset : null };
  emit();
}

export function closeCollect() {
  state = { open: false, dossierId: null, preset: null };
  emit();
}

export function useCollect() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
