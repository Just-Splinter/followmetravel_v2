import { useSyncExternalStore } from 'react';

/**
 * Opens the "Encaisser" sheet from anywhere: the dock's + (no dossier: the person picks one) or
 * a dossier's footer (dossier already chosen).
 */
type CollectState = { open: boolean; dossierId: string | null };
let state: CollectState = { open: false, dossierId: null };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function openCollect(dossierId: string | null = null) {
  state = { open: true, dossierId };
  emit();
}

export function closeCollect() {
  state = { open: false, dossierId: null };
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
