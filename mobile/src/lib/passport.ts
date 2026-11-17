/**
 * Passport validity (spec M5, U-PASS-01): valid at least N months (agency setting, 6 by default)
 * after the return. Shown to help; the API checks again (passport_expiry).
 */
export type PassportIssue = 'missing' | 'expired' | 'too_short' | null;

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(d, last));
  return date.toISOString().slice(0, 10);
}

export function passportIssue(o: { number?: string | null; expiry?: string | null; travelEnd?: string | null; today: string; months?: number }): PassportIssue {
  if (!o.number?.trim() || !o.expiry || !ISO.test(o.expiry)) return 'missing';
  if (o.expiry < o.today) return 'expired';
  const limit = addMonths(o.travelEnd && ISO.test(o.travelEnd) ? o.travelEnd : o.today, o.months ?? 6);
  return o.expiry < limit ? 'too_short' : null;
}

/** Typed passport numbers: letters and digits only, upper case (OCR and keyboards add spaces). */
export const cleanPassportNumber = (v: string) => v.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 20);

/** "VX1234542" → "VX•••••42" (the API's masking, for numbers typed on the phone). */
export function maskPassport(n: string | null | undefined): string | null {
  const v = cleanPassportNumber(n ?? '');
  if (v.length < 5) return v ? '•'.repeat(v.length) : null;
  return `${v.slice(0, 2)}${'•'.repeat(v.length - 4)}${v.slice(-2)}`;
}

/** The crop of a passport photo: the data page is about 125 × 88 mm, centred in the frame. */
export function passportCrop(width: number, height: number) {
  const ratio = 125 / 88;
  let w = Math.round(width * 0.9);
  let h = Math.round(w / ratio);
  if (h > height * 0.9) {
    h = Math.round(height * 0.9);
    w = Math.round(h * ratio);
  }
  return { originX: Math.round((width - w) / 2), originY: Math.round((height - h) / 2), width: w, height: h };
}
