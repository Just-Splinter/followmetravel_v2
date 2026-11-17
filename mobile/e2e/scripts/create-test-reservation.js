// E-03 / E-20: the id of a NEW [TEST] reservation, created as the public site would (pending,
// never opened, event reservation_new sent to the team devices of the recette).
// The creation itself belongs to the seed script of the recette (spec §9, e2e/seed.ts, owned by
// the API team): run.sh calls it before the flow and passes NEW_RESERVATION_E03 / _E20, which
// the flow hands over here as RESERVATION_ID. output.reservationId is then used by the flow.
if (typeof RESERVATION_ID === 'undefined' || !RESERVATION_ID) throw new Error('E2E: RESERVATION_ID missing — run e2e/run.sh, which seeds the reservation first');
output.reservationId = RESERVATION_ID;
