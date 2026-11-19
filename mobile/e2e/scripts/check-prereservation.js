// E-23: the pre-reservation's step as the API sees it (GET /v1/mobile/dossiers/:id › booking),
// after the offer sent from the app. Never on the production API.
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
const booking = dossier.booking || {};
output.step = booking.step || null;
output.offerVersion = booking.offer ? booking.offer.version : null;
output.offerNote = booking.offer ? booking.offer.note : null;
output.acceptBy = booking.offer ? booking.offer.acceptBy : null;
