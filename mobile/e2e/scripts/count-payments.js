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
const now = new Date();
const today = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
const payments = (dossier.finance && dossier.finance.payments) || [];
let n = 0;
for (let i = 0; i < payments.length; i++) if (Number(payments[i].amount) === Number(AMOUNT) && payments[i].date === today) n++;
output.paymentsOfAmountToday = n;
