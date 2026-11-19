#!/usr/bin/env bash
# Runs the Maestro flows (lots 1 to 4) against the RECETTE API with [TEST] data (never production),
# on the Android emulator (or iOS simulator) where the preview build is installed.
#
# Usage:
#   E2E_PASSWORD='…' bash e2e/run.sh                        all E-*.yaml
#   E2E_PASSWORD='…' bash e2e/run.sh E-08-encaisser-hors-ligne.yaml [E-09-….yaml …]
#
# Defaults target the recette and the seed of api/src/cli/seed-e2e.ts (ids « test-… »); every value
# can be overridden by the environment (see e2e/README.md). A flow whose data is missing is skipped
# by name, never run half-configured.
set -euo pipefail
cd "$(dirname "$0")"

API_URL="${API_URL:-https://api-recette-followmetravel.oneiro-lego.com}"
case "$API_URL" in
  *api-followmetravel.oneiro-lego.com*) echo "Refus : API de production. Les E2E tournent sur la recette." >&2; exit 2 ;;
esac

# [TEST] accounts of the seed: one password for the three (E2E_PASSWORD of `seed-e2e.js seed`).
: "${E2E_PASSWORD:=}"
ADMIN_EMAIL="${ADMIN_EMAIL:-e2e-admin@test.followmetravel.ma}"
AGENT_EMAIL="${AGENT_EMAIL:-e2e-agent@test.followmetravel.ma}"
ACCOUNTING_EMAIL="${ACCOUNTING_EMAIL:-e2e-compta@test.followmetravel.ma}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-$E2E_PASSWORD}"
AGENT_PASSWORD="${AGENT_PASSWORD:-$E2E_PASSWORD}"
ACCOUNTING_PASSWORD="${ACCOUNTING_PASSWORD:-$E2E_PASSWORD}"
for v in ADMIN_PASSWORD AGENT_PASSWORD ACCOUNTING_PASSWORD; do
  [ -n "${!v}" ] || { echo "$v (ou E2E_PASSWORD) est obligatoire" >&2; exit 2; }
done

# Seed ids (api/src/cli/seed-e2e.ts). test-res-02: Bali, confirmed, 9 000 DH paid of 29 800,
# assigned to the agent, travellers without passport; its first traveller's phone is +212600000002.
TEST_DOSSIER_ID="${TEST_DOSSIER_ID:-test-res-02}"
TEST_TRAVELER_ID="${TEST_TRAVELER_ID:-1}"
TEST_CLIENT_PHONE_LOCAL="${TEST_CLIENT_PHONE_LOCAL:-0600000002}"
TEST_CLIENT_PHONE_INTL="${TEST_CLIENT_PHONE_INTL:-+212 600 000 002}"
TEST_PROSPECT_ID="${TEST_PROSPECT_ID:-test-cl-2}"
TEST_OMRA_ID="${TEST_OMRA_ID:-test-pkg-omra}"
TEST_PILGRIM_DOSSIER_ID="${TEST_PILGRIM_DOSSIER_ID:-test-res-08}"
TEST_PILGRIM_TRAVELER_ID="${TEST_PILGRIM_TRAVELER_ID:-0}"
TEST_CLOSE_PACKAGE_ID="${TEST_CLOSE_PACKAGE_ID:-test-pkg-bali}"
TEST_CATALOGUE_ID="${TEST_CATALOGUE_ID:-test-pkg-marrakech}"
# E-04, E-10, E-11, E-19 (seed : E2E_CLIENT, E2E_DAYS, E2E_TEMPLATES of seed-e2e.ts).
TEST_CLIENT_ID="${TEST_CLIENT_ID:-test-client-02}"
# Second Bali departure, J+32 (catalogue « JJ/MM »), same day as the API (Africa/Casablanca).
TEST_OTHER_DEPARTURE="${TEST_OTHER_DEPARTURE:-$(TZ=Africa/Casablanca date -d '+32 days' +%d/%m)}"
TEST_CANCEL_DOSSIER_ID="${TEST_CANCEL_DOSSIER_ID:-test-res-09}"
TEST_CONVERSATION_ID="${TEST_CONVERSATION_ID:-test-conv-02}"
TEST_MARKETING_TEMPLATE="${TEST_MARKETING_TEMPLATE:-test_offre_e2e}"
# E-23: a pre-reservation sent like the site (POST /v1/prereservations) on a [TEST] trip and its
# J+10 departure (seed-e2e.ts), AAAA-MM-JJ in Africa/Casablanca like the API.
TEST_PRERESA_PACKAGE_ID="${TEST_PRERESA_PACKAGE_ID:-test-pkg-istanbul}"
TEST_PRERESA_DATE="${TEST_PRERESA_DATE:-$(TZ=Africa/Casablanca date -d '+10 days' +%Y-%m-%d)}"

flows=()
for f in "$@"; do flows+=("$(basename "$f")"); done
# Default order: grouped by account, so flows/session.yaml reuses the open session instead of
# logging in again (~35 s each). Security flows (E-01, E-02) and E-22 (language/theme kept on logout)
# start from scratch; E-22 runs last. A flow not listed here runs after the others.
ORDER=(E-01 E-02 E-04 E-05 E-06 E-07 E-08 E-10 E-16 E-17 E-19 E-12 E-11 E-13 E-15 E-18 E-20 E-21 E-23 E-14 E-03 E-09 E-22)
if [ ${#flows[@]} -eq 0 ]; then
  for id in "${ORDER[@]}"; do for f in "$id"-*.yaml; do [ -f "$f" ] && flows+=("$f"); done; done
  for f in E-*.yaml; do case " ${flows[*]} " in *" $f "*) ;; *) flows+=("$f") ;; esac; done
fi

# What each flow needs beyond the defaults.
needs() {
  case "$1" in
    E-04-*) echo "TEST_CLIENT_ID" ;;
    E-10-*) echo "TEST_OTHER_DEPARTURE" ;;
    E-11-*) echo "TEST_CANCEL_DOSSIER_ID" ;;
    E-19-*) echo "TEST_CLIENT_ID TEST_CONVERSATION_ID TEST_MARKETING_TEMPLATE" ;;
    E-23-*) echo "TEST_PRERESA_PACKAGE_ID TEST_PRERESA_DATE" ;;
  esac
}
run=()
skipped=()
for f in "${flows[@]}"; do
  missing=""
  for v in $(needs "$f"); do [ -n "${!v}" ] || missing="$missing $v"; done
  if [ -n "$missing" ]; then skipped+=("$f (manque :$missing)"); else run+=("$f"); fi
done
[ ${#run[@]} -gt 0 ] || { echo "Aucun flux à lancer." >&2; printf '  ignoré : %s\n' "${skipped[@]}" >&2; exit 2; }

# Fresh [TEST] reservations for E-03 and E-20, created through the site's service by the API's
# recette CLI inside the recette pod (refused on production; E2E_SEED and E2E_SCHEMA are set in
# infra/k8s/recette/api.yaml). Its only stdout is the new reservation id.
# E2E_RESEED=1 : the seed is replayed first (same data at every campaign).
SEED_BASE="${SEED_BASE:-kubectl -n followmetravel exec deploy/api-recette -- env NODE_ENV=recette node dist/cli/seed-e2e.js}"
if [ "${E2E_RESEED:-0}" = "1" ]; then $SEED_BASE seed >&2; fi
SEED_CMD="${SEED_CMD:-kubectl -n followmetravel exec deploy/api-recette -- env NODE_ENV=recette node dist/cli/seed-e2e.js create-reservation}"
wants() { printf '%s\n' "${run[@]}" | grep -q "^$1"; }
NEW_RESERVATION_E03="${NEW_RESERVATION_E03:-}"
NEW_RESERVATION_E20="${NEW_RESERVATION_E20:-}"
NEW_RESERVATION_E22_E03="${NEW_RESERVATION_E22_E03:-}"
NEW_RESERVATION_E22_E20="${NEW_RESERVATION_E22_E20:-}"
# new_reservation <label>: the label names the travellers (« [TEST] Voyageur E20 A »), which tells
# apart reservations whose notifications read alike. The cluster connection can drop for a
# moment: three tries, then a clear error.
new_reservation() {
  local id="" i
  for i in 1 2 3; do
    id="$($SEED_CMD "$1" 2>/dev/null | tail -n 1 | tr -d '\r' || true)"
    case "$id" in [A-Za-z0-9]*) echo "$id"; return 0 ;; esac
    sleep 5
  done
  echo "SEED_CMD a échoué trois fois (réservation de test non créée)." >&2
  return 1
}
# The team is notified only while it has a live mobile session (or a push device): the seed closes
# the test accounts' sessions, so the runner signs the manager and the agent in first, with the
# same runner device as the flow scripts (scripts/*.js), or « Nouvelle réservation » never reaches
# their notification centre (E-20, E-22). Passwords go through the environment, never argv.
runner_session() {
  RUNNER_EMAIL="$1" RUNNER_PASSWORD="$2" API_URL="$API_URL" node -e '
    const { RUNNER_EMAIL: email, RUNNER_PASSWORD: password, API_URL: api } = process.env;
    const id = ("e2e-runner-" + email).replace(/[^A-Za-z0-9._:-]/g, "-").slice(0, 64);
    fetch(api + "/v1/account/sessions/token", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Fmt-Client": "mobile", "X-App-Version": "e2e" },
      body: JSON.stringify({ email, password, device: { id, name: "Maestro E2E", platform: "android", model: "runner", appVersion: "e2e" } }),
    }).then((r) => { if (!r.ok) { console.error("session du lanceur refusée (" + r.status + ") : " + email); process.exit(1); } })
      .catch((e) => { console.error("session du lanceur : " + e.message); process.exit(1); });'
}
if wants E-03- || wants E-20- || wants E-22-; then
  runner_session "$ADMIN_EMAIL" "$ADMIN_PASSWORD"
  runner_session "$AGENT_EMAIL" "$AGENT_PASSWORD"
fi
if wants E-03- && [ -z "$NEW_RESERVATION_E03" ]; then NEW_RESERVATION_E03="$(new_reservation E03)"; fi
if wants E-20- && [ -z "$NEW_RESERVATION_E20" ]; then NEW_RESERVATION_E20="$(new_reservation E20)"; fi
# E-22 replays E-03 and E-20: reservations of its own (those of E-03 / E-20 were opened by them).
if wants E-22- && [ -z "$NEW_RESERVATION_E22_E03" ]; then NEW_RESERVATION_E22_E03="$(new_reservation E03)"; fi
if wants E-22- && [ -z "$NEW_RESERVATION_E22_E20" ]; then NEW_RESERVATION_E22_E20="$(new_reservation E20)"; fi

echo "API : $API_URL"
echo "Flux : ${run[*]}"
[ ${#skipped[@]} -eq 0 ] || printf 'Ignoré : %s\n' "${skipped[@]}"

# Android: wake the screen and unlock it (an emulator restarted on its PIN screen blocks Maestro).
if command -v adb >/dev/null 2>&1; then
  adb shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
  if adb shell dumpsys window 2>/dev/null | grep -q "isKeyguardShowing=true"; then
    if [ -n "${E2E_DEVICE_PIN:-}" ]; then
      adb shell wm dismiss-keyguard >/dev/null 2>&1 || true
      sleep 1
      adb shell input text "$E2E_DEVICE_PIN" && adb shell input keyevent 66
      sleep 2
    fi
    if adb shell dumpsys window 2>/dev/null | grep -q "isKeyguardShowing=true"; then
      echo "Écran verrouillé : déverrouillez l'émulateur (ou E2E_DEVICE_PIN=…)." >&2; exit 2
    fi
  fi
fi

# Android: online at the start, and airplane mode really cuts the network (Android 14 keeps
# Wi-Fi on in airplane mode once a user turned it back on: wifi_apm_state). E-08 and E-21 rely on it.
if command -v adb >/dev/null 2>&1; then
  adb shell settings put secure wifi_apm_state 0 >/dev/null 2>&1 || true
  adb shell cmd connectivity airplane-mode disable >/dev/null 2>&1 || true
  adb shell svc wifi enable >/dev/null 2>&1 || true
fi

# Face ID / fingerprint match for E-01, sent in the background while the flow waits. Android: the
# finger is placed only once the system biometric prompt has been on screen for ~4 s, so the flow
# sees the app's lock screen before it unlocks (a finger placed at once unlocks before Maestro looks).
biometric_prompt() { adb shell dumpsys window 2>/dev/null | grep -qiE "BiometricPrompt|AuthContainerView|BiometricPromptView"; }
biometric_loop() {
  local seen=0
  while sleep 2; do
    if command -v xcrun >/dev/null 2>&1; then xcrun simctl spawn booted notifyutil -p com.apple.BiometricKit_Sim.fingerTouch.match >/dev/null 2>&1 || true; fi
    if command -v adb >/dev/null 2>&1; then
      if biometric_prompt; then seen=$((seen + 1)); else seen=0; fi
      if [ "$seen" -ge 2 ]; then
        # Placer puis relever le doigt (un doigt resté posé ne déclenche pas de nouvelle lecture).
        adb -e emu finger touch 1 >/dev/null 2>&1 || true
        sleep 0.5
        adb -e emu finger remove 1 >/dev/null 2>&1 || true
        seen=0
      fi
    fi
  done
}
biometric_loop & BIO=$!
trap 'kill $BIO 2>/dev/null || true' EXIT

maestro test \
  -e API_URL="$API_URL" \
  -e ADMIN_EMAIL="$ADMIN_EMAIL" -e ADMIN_PASSWORD="$ADMIN_PASSWORD" \
  -e AGENT_EMAIL="$AGENT_EMAIL" -e AGENT_PASSWORD="$AGENT_PASSWORD" \
  -e ACCOUNTING_EMAIL="$ACCOUNTING_EMAIL" -e ACCOUNTING_PASSWORD="$ACCOUNTING_PASSWORD" \
  -e TEST_CLIENT_ID="$TEST_CLIENT_ID" -e TEST_CLIENT_PHONE_LOCAL="$TEST_CLIENT_PHONE_LOCAL" -e TEST_CLIENT_PHONE_INTL="$TEST_CLIENT_PHONE_INTL" \
  -e TEST_DOSSIER_ID="$TEST_DOSSIER_ID" -e TEST_TRAVELER_ID="$TEST_TRAVELER_ID" -e TEST_PROSPECT_ID="$TEST_PROSPECT_ID" \
  -e TEST_OTHER_DEPARTURE="$TEST_OTHER_DEPARTURE" -e TEST_CANCEL_DOSSIER_ID="$TEST_CANCEL_DOSSIER_ID" \
  -e TEST_CONVERSATION_ID="$TEST_CONVERSATION_ID" -e TEST_MARKETING_TEMPLATE="$TEST_MARKETING_TEMPLATE" \
  -e TEST_OMRA_ID="$TEST_OMRA_ID" -e TEST_PILGRIM_DOSSIER_ID="$TEST_PILGRIM_DOSSIER_ID" -e TEST_PILGRIM_TRAVELER_ID="$TEST_PILGRIM_TRAVELER_ID" \
  -e TEST_CLOSE_PACKAGE_ID="$TEST_CLOSE_PACKAGE_ID" -e TEST_CATALOGUE_ID="$TEST_CATALOGUE_ID" \
  -e TEST_PRERESA_PACKAGE_ID="$TEST_PRERESA_PACKAGE_ID" -e TEST_PRERESA_DATE="$TEST_PRERESA_DATE" \
  -e NEW_RESERVATION_E03="$NEW_RESERVATION_E03" -e NEW_RESERVATION_E20="$NEW_RESERVATION_E20" \
  -e NEW_RESERVATION_E22_E03="$NEW_RESERVATION_E22_E03" -e NEW_RESERVATION_E22_E20="$NEW_RESERVATION_E22_E20" \
  -e KEEP_PREFS=0 -e FRESH="${E2E_FRESH:-0}" \
  --format junit --output report.xml \
  "${run[@]}"
