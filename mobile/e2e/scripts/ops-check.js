// Lots 3 and 4 (E-09, E-13, E-14, E-15, E-18): reads the RECETTE API with a second session and
// puts what the flow asserts in `output`. CHECK picks the reading:
//   omra-departure  PROGRAM_ID                → output.omraFrom (first departure of the programme)
//   active-trip     -                         → output.tripPackage, output.tripFrom ([TEST] group abroad today)
//   departure       PACKAGE_ID [EXPECT]       → output.departureFrom, output.departureClosed (catalogue view)
//   public-product  PACKAGE_ID [EXPECT]       → output.publicVisible (anonymous read, as the public site does)
//   cash            LABEL                     → output.cashClosed, output.expenseFound, output.gapOk
//   incident        PACKAGE_ID FROM TITLE     → output.incidentFound
//   visa-alert      DOSSIER_ID [AS] [MIN]     → output.visaAlerts (manager inbox items for this dossier)
// Never against production.
if (/api-followmetravel\.oneiro-lego\.com/.test(API_URL)) throw new Error('E2E: production API refused');
const base = { 'Content-Type': 'application/json', 'X-Fmt-Client': 'mobile', 'X-App-Version': 'e2e' };
function session() {
  const res = http.post(API_URL + '/v1/account/sessions/token', {
    headers: base,
    body: JSON.stringify({ email: EMAIL, password: PASSWORD, device: { id: ('e2e-runner-' + EMAIL).replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 64), name: 'Maestro E2E', platform: 'android', model: 'runner', appVersion: 'e2e' } }),
  });
  if (res.status !== 201 && res.status !== 200) throw new Error('E2E: sign-in failed (' + res.status + ')');
  const h = JSON.parse(JSON.stringify(base));
  h.Authorization = 'Bearer ' + json(res.body).token;
  return h;
}
function get(path, headers) {
  const res = http.get(API_URL + path, { headers: headers || base });
  return { status: res.status, body: res.status === 200 ? json(res.body) : null };
}
const enc = encodeURIComponent;
// Read again until done(v) (about twenty calls, the time for a write made in the app to land):
// Maestro's scripts have no sleep, and a success toast is too short to be the proof.
function until(read, done) {
  let v = read();
  for (let i = 0; !done(v) && i < 20; i++) v = read();
  return v;
}

if (CHECK === 'public-product') {
  // Anonymous, like the public site: a draft product is not readable.
  // EXPECT ("true" / "false", optional): read again until that state.
  const expected = typeof EXPECT === 'undefined' ? null : String(EXPECT);
  output.publicVisible = until(function () {
    const r = get('/v1/collections/products/documents/' + enc(PACKAGE_ID));
    return r.status === 200 && !!r.body && (r.body.status === 'published' || r.body.status === 'active');
  }, function (v) { return expected === null || String(v) === expected; });
} else {
  const h = session();
  if (CHECK === 'omra-departure') {
    const p = get('/v1/mobile/omra/' + enc(PROGRAM_ID), h).body;
    output.omraFrom = p && p.departures && p.departures[0] ? p.departures[0].from : '';
  } else if (CHECK === 'active-trip') {
    const trips = get('/v1/mobile/trips/active', h).body || [];
    let trip = null;
    for (let i = 0; i < trips.length; i++) if (/^test-/.test(trips[i].packageId)) { trip = trips[i]; break; }
    output.tripPackage = trip ? trip.packageId : '';
    output.tripFrom = trip ? trip.from : '';
  } else if (CHECK === 'departure') {
    // EXPECT ("true" / "false", optional): read again until departureClosed has that value.
    const expected = typeof EXPECT === 'undefined' ? null : String(EXPECT);
    const item = until(function () {
      const items = get('/v1/mobile/catalogue', h).body || [];
      let it = null;
      for (let i = 0; i < items.length; i++) if (items[i].id === PACKAGE_ID) it = items[i];
      return it;
    }, function (it) { return expected === null || String(!!(it && it.nextDeparture && it.nextDeparture.closed)) === expected; });
    output.departureFrom = item && item.nextDeparture ? item.nextDeparture.from : '';
    output.departureClosed = !!(item && item.nextDeparture && item.nextDeparture.closed);
  } else if (CHECK === 'cash') {
    // The cash day is the phone's (sent by the app), and the time-zone databases of the emulator,
    // of this script engine and of the API's Node can disagree on Morocco's offset (UTC+0 or +1)
    // late in the evening: the day holding the flow's expense among yesterday, today, tomorrow.
    const iso = function (d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    const hasLabel = function (v) {
      for (let i = 0; v && v.expenses && i < v.expenses.length; i++) if (v.expenses[i].label === LABEL) return true;
      return false;
    };
    const now = Date.now();
    let day = null;
    for (let k = -1; k <= 1 && !hasLabel(day); k++) day = get('/v1/mobile/cash?date=' + iso(new Date(now + k * 86400000)), h).body;
    const found = hasLabel(day);
    output.cashClosed = !!(day && day.closedAt);
    output.expenseFound = found;
    output.gapOk = !!(day && day.gap !== null && Math.abs(day.gap - (day.countedCash - day.expectedCash)) < 0.01);
  } else if (CHECK === 'incident') {
    output.incidentFound = until(function () {
      const list = get('/v1/mobile/trips/' + enc(PACKAGE_ID) + '/' + enc(FROM) + '/incidents', h).body || [];
      let found = false;
      for (let i = 0; i < list.length; i++) if (list[i].title === TITLE) found = true;
      return found;
    }, function (found) { return found; });
  } else if (CHECK === 'visa-alert') {
    // AS: output key (default visaAlerts); MIN: count to reach (default 1) — a flow counts the
    // alerts before the refusal (AS=visaAlertsBefore, MIN=0), then requires one more.
    const as = typeof AS === 'undefined' ? 'visaAlerts' : String(AS);
    const min = typeof MIN === 'undefined' ? 1 : Number(MIN);
    output[as] = until(function () {
      const page = get('/v1/push/inbox', h).body;
      const items = (page && page.items) || [];
      let n = 0;
      for (let i = 0; i < items.length; i++) if (items[i].type === 'omra_visa_refused' && String(items[i].url || '').indexOf(DOSSIER_ID) >= 0) n++;
      return n;
    }, function (n) { return n >= min; });
  } else {
    throw new Error('E2E: unknown CHECK ' + CHECK);
  }
}
