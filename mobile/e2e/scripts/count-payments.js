// E-08: how many payments of AMOUNT were recorded today on DOSSIER_ID, read from the API with a
// second session. The idempotency key must make it exactly one, whatever the network did.
// Reads finance.payments of GET /v1/mobile/dossiers/:id (field listed in README › Écarts).
function apiSession(apiUrl, email, password) {
  if (/api-followmetravel\.oneiro-lego\.com/.test(apiUrl)) throw new Error('E2E: production API refused');
  const res = http.post(apiUrl + '/v1/account/sessions/token', {
    headers: { 'Content-Type': 'application/json', 'X-Fmt-Client': 'mobile', 'X-App-Version': 'e2e' },
    body: JSON.stringify({ email: email, password: password, device: { id: ('e2e-runner-' + email).replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 64), name: 'Maestro E2E', platform: 'android', model: 'runner', appVersion: 'e2e' } }),
  });
  if (res.status !== 201 && res.status !== 200) throw new Error('E2E: sign-in failed (' + res.status + ')');
  return { 'Content-Type': 'application/json', 'X-Fmt-Client': 'mobile', 'X-App-Version': 'e2e', Authorization: 'Bearer ' + json(res.body).token };
}

const headers = apiSession(API_URL, EMAIL, PASSWORD);
const dossier = json(http.get(API_URL + '/v1/mobile/dossiers/' + encodeURIComponent(DOSSIER_ID), { headers: headers }).body);
// The payment's day is the API's (Africa/Casablanca); the JVM running Maestro can disagree on
// Morocco's offset, and a flow can run across midnight: yesterday, today or tomorrow of the runner.
// The seed resets the dossier's payments before every campaign, so no older one can count.
const day = function (d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const now = new Date();
const days = [day(new Date(now.getTime() - 86400000)), day(now), day(new Date(now.getTime() + 86400000))];
const payments = (dossier.finance && dossier.finance.payments) || [];
let n = 0;
for (let i = 0; i < payments.length; i++) if (Number(payments[i].amount) === Number(AMOUNT) && days.indexOf(payments[i].date) >= 0) n++;
output.paymentsOfAmountToday = n;
