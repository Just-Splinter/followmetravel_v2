// E-11: the dossier is cancelled with the fee of its tier (30 % at J-20, agency scale of the recette).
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
output.status = dossier.reservation.status;
// The fee percent appears in the activity line written by the API at cancellation.
const line = (dossier.activity || []).map(function (a) { return a.message; }).join(' ');
const m = /(\d+)\s?%/.exec(line);
output.feePercent = m ? Number(m[1]) : null;
