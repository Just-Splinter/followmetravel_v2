// E-23: a NEW [TEST] pre-reservation, sent as the public site does (POST /v1/prereservations,
// no account; the recette runs with RECAPTCHA_DISABLED=true). The trip, date and room come from
// GET /v1/packages/:id/stay-options, so the flow follows the recette's catalogue. Never on the
// production API. output.reservationId is then used by the flow.
if (typeof API_URL === 'undefined' || !API_URL) throw new Error('E2E: API_URL missing — run e2e/run.sh');
if (/api-followmetravel\.oneiro-lego\.com/.test(API_URL)) throw new Error('E2E: production API refused');
if (typeof PACKAGE_ID === 'undefined' || !PACKAGE_ID || typeof DATE === 'undefined' || !/^\d{4}-\d{2}-\d{2}$/.test(DATE)) throw new Error('E2E: PACKAGE_ID / DATE (AAAA-MM-JJ) missing — run e2e/run.sh');

const headers = { 'Content-Type': 'application/json', 'X-Fmt-Client': 'e2e', 'X-App-Version': 'e2e' };
const stay = http.get(API_URL + '/v1/packages/' + encodeURIComponent(PACKAGE_ID) + '/stay-options?date=' + DATE + '&adults=2', { headers: headers });
if (stay.status !== 200) throw new Error('E2E: stay-options ' + stay.status + ' for ' + PACKAGE_ID + ' on ' + DATE);
const options = json(stay.body);
const hotel = (options.hotels || []).find(function (h) { return (h.options || []).length > 0; });
if (!hotel) throw new Error('E2E: no bookable room on ' + PACKAGE_ID + ' for 2 adults on ' + DATE);
const option = hotel.options.find(function (o) { return !o.onRequest; }) || hotel.options[0];

const res = http.post(API_URL + '/v1/prereservations', {
  headers: headers,
  body: JSON.stringify({
    packageId: PACKAGE_ID,
    date: DATE,
    adults: 2,
    children: [],
    hotelId: hotel.hotelId,
    optionKey: option.key,
    supplements: [],
    contact: { name: '[TEST] Pré-réservation E23', phone: '+212600000023', email: 'e2e-preresa@test.followmetravel.ma' },
    whatsappConsent: false,
    notes: '[TEST] E-23 : offre envoyée depuis l’app',
    recaptchaToken: 'e2e',
    clientTotal: option.total,
  }),
});
if (res.status !== 201 && res.status !== 200) throw new Error('E2E: pre-reservation refused (' + res.status + ') ' + res.body);
output.reservationId = json(res.body).id;
