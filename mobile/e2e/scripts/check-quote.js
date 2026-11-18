// E-05: the prospect's last quote was sent, and its booking link is prefilled
// (bookingUrl = /reserver/:id?depart=&formule=&hotel=&adults=&quote=).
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
const prospect = json(http.get(API_URL + '/v1/mobile/prospects/' + encodeURIComponent(PROSPECT_ID), { headers: headers }).body);
const last = (prospect.quotes || [])[0];
output.sent = !!(last && last.sentAt);
if (last) {
  const quote = json(http.get(API_URL + '/v1/quotes/' + encodeURIComponent(last.id), { headers: headers }).body);
  output.prefilled = /depart=/.test(quote.bookingUrl) && /adults=/.test(quote.bookingUrl) && /quote=/.test(quote.bookingUrl);
} else {
  output.prefilled = false;
}
