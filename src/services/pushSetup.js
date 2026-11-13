// Carte « Mise en route » du tableau de bord : étape « Activer les
// notifications sur votre téléphone » (source ajoutée à SetupCard, à côté de
// globalSetupItems de socialSetup.js). Fonction pure, testée dans
// pushFormat.test.js ; `devices` vaut null quand la source n'a pas pu être
// lue (API sans les routes /v1/push, erreur) : rien n'est affiché.

/**
 * @param {{ devices?: Array|null, environment?: string }} src
 *   devices : appareils abonnés du membre connecté (GET /v1/push/subscriptions) ;
 *   environment : état de ce navigateur (pushEnvironment).
 * @returns {Array<{ key, label, hint, to, tone: "todo" | "warn" | "info" }>}
 */
export function pushSetupItems({ devices = null, environment = "default" } = {}) {
  if (!Array.isArray(devices)) return [];
  const to = "/dashboard/notifications";
  if (!devices.length) {
    return [{
      key: "push",
      label: "Activer les notifications sur votre téléphone",
      hint: "Réservations, devis et paiements en temps réel",
      to,
      tone: "todo",
    }];
  }
  if (devices.every((d) => d.failing)) {
    return [{ key: "push", label: "Notifications : appareil injoignable", hint: "Réactivez les notifications sur votre téléphone", to, tone: "warn" }];
  }
  if (environment === "denied") {
    return [{ key: "push", label: "Notifications bloquées sur ce navigateur", hint: "Voir comment les réautoriser", to, tone: "warn" }];
  }
  return [];
}
