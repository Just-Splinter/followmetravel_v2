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
# Not in the seed: set them to run the flows that need them (README › Variables).
TEST_CLIENT_ID="${TEST_CLIENT_ID:-}"
TEST_OTHER_DEPARTURE="${TEST_OTHER_DEPARTURE:-}"
TEST_CANCEL_DOSSIER_ID="${TEST_CANCEL_DOSSIER_ID:-}"
TEST_CONVERSATION_ID="${TEST_CONVERSATION_ID:-}"
TEST_MARKETING_TEMPLATE="${TEST_MARKETING_TEMPLATE:-}"

flows=()
for f in "$@"; do flows+=("$(basename "$f")"); done
[ ${#flows[@]} -eq 0 ] && flows=(E-*.yaml)

# What each flow needs beyond the defaults.
needs() {
  case "$1" in
    E-04-*) echo "TEST_CLIENT_ID" ;;
    E-10-*) echo "TEST_OTHER_DEPARTURE" ;;
    E-11-*) echo "TEST_CANCEL_DOSSIER_ID" ;;
    E-19-*) echo "TEST_CLIENT_ID TEST_CONVERSATION_ID TEST_MARKETING_TEMPLATE" ;;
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
SEED_CMD="${SEED_CMD:-kubectl -n followmetravel exec deploy/api-recette -- env NODE_ENV=recette node dist/cli/seed-e2e.js create-reservation}"
wants() { printf '%s\n' "${run[@]}" | grep -q "^$1"; }
NEW_RESERVATION_E03="${NEW_RESERVATION_E03:-}"
NEW_RESERVATION_E20="${NEW_RESERVATION_E20:-}"
if wants E-03- && [ -z "$NEW_RESERVATION_E03" ]; then NEW_RESERVATION_E03="$($SEED_CMD | tail -n 1 | tr -d '\r')"; fi
if wants E-20- && [ -z "$NEW_RESERVATION_E20" ]; then NEW_RESERVATION_E20="$($SEED_CMD | tail -n 1 | tr -d '\r')"; fi

echo "API : $API_URL"
echo "Flux : ${run[*]}"
[ ${#skipped[@]} -eq 0 ] || printf 'Ignoré : %s\n' "${skipped[@]}"

# Face ID / fingerprint match for E-01, sent in the background while the flow waits.
biometric_loop() {
  while sleep 2; do
    if command -v xcrun >/dev/null 2>&1; then xcrun simctl spawn booted notifyutil -p com.apple.BiometricKit_Sim.fingerTouch.match >/dev/null 2>&1 || true; fi
    # Android : poser puis relever le doigt (un doigt resté posé ne déclenche pas de nouvelle lecture).
    if command -v adb >/dev/null 2>&1; then
      adb -e emu finger touch 1 >/dev/null 2>&1 || true
      sleep 0.5
      adb -e emu finger remove 1 >/dev/null 2>&1 || true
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
  -e NEW_RESERVATION_E03="$NEW_RESERVATION_E03" -e NEW_RESERVATION_E20="$NEW_RESERVATION_E20" \
  -e KEEP_PREFS=0 \
  --format junit --output report.xml \
  "${run[@]}"
