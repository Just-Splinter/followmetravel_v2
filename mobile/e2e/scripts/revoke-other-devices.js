// E-02: revokes, from a second session, every other device of the account (the phone under
// test), like "Équipe & accès" on the web. output.revoked = number of devices revoked.
// Maestro runs each script alone: the helper of api-session.js is repeated here.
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
const devices = json(http.get(API_URL + '/v1/account/devices', { headers: headers }).body);
let revoked = 0;
for (let i = 0; i < devices.length; i++) {
  if (devices[i].current) continue;
  const res = http.request(API_URL + '/v1/account/devices/' + encodeURIComponent(devices[i].id), { method: 'DELETE', headers: headers });
  if (res.status < 300) revoked++;
}
output.revoked = revoked;
