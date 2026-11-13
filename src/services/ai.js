// Fonctions IA du dashboard : elles passent toutes par l'API (/v1/ai), qui
// détient les clés DeepSeek / OpenRouter. Aucune clé LLM dans le front.
import { request } from "./api";

let statusPromise = null;

/**
 * Fonctions IA configurées côté API — { translate, pdfImport, agent }.
 * Mis en cache pour la session ; un échec (hors ligne, compte non autorisé)
 * renvoie tout à false sans être mis en cache.
 */
export function aiStatus() {
  statusPromise ??= request("GET", "/v1/ai/status").catch(() => {
    statusPromise = null;
    return {};
  });
  return statusPromise;
}
