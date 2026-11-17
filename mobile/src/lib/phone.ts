/**
 * Moroccan phone numbers (spec M3, U-SEARCH-01): "0612345678", "612345678", "+212 612 345 678",
 * "00212612345678" and "212612345678" are the same number, +212612345678 (E.164). The API
 * normalises the same way; the app sends the normalised form so both sides agree.
 */
const SEPARATORS = /[\s  .\-()/]/g;
const ARABIC_DIGITS = /[٠-٩]/g;

const digitsOf = (input: string) => input.replace(ARABIC_DIGITS, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(SEPARATORS, '');

/** E.164 form of a Moroccan number, or null when the text is not one. */
export function normalizeMoroccanPhone(input: string | null | undefined): string | null {
  if (!input) return null;
  let s = digitsOf(input);
  if (s.startsWith('+')) s = `00${s.slice(1)}`;
  if (!/^\d+$/.test(s)) return null;
  let national: string | null = null;
  if (s.startsWith('00212')) national = s.slice(5);
  else if (s.startsWith('212') && s.length === 12) national = s.slice(3);
  else if (s.startsWith('0') && s.length === 10) national = s.slice(1);
  else if (s.length === 9) national = s;
  // National significant numbers: 9 digits, mobiles 6/7, landlines 5 (8 for some services).
  if (!national || national.startsWith('0')) return null;
  if (!/^[5-8]\d{8}$/.test(national)) return null;
  return `+212${national}`;
}

/** Whether a search looks like a phone number (digits, +, spaces) rather than a name or reference. */
export function looksLikePhone(input: string): boolean {
  const s = digitsOf(input.trim());
  return /^\+?\d{4,}$/.test(s);
}

/**
 * What the search sends: a full Moroccan number in E.164; a partial number as digits only
 * ("06 61" → "0661"); anything else trimmed.
 */
export function searchQuery(input: string): string {
  const trimmed = input.trim();
  if (!looksLikePhone(trimmed)) return trimmed.replace(/\s+/g, ' ');
  return normalizeMoroccanPhone(trimmed) ?? digitsOf(trimmed);
}

/** "+212612345678" → "06 12 34 56 78" (national display); other numbers are returned as given. */
export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return '';
  const n = normalizeMoroccanPhone(e164);
  if (!n) return e164;
  const national = `0${n.slice(4)}`;
  return national.replace(/(\d{2})(?=\d)/g, '$1 ').trim();
}

/** "+212612345618" → "06 •• •• •• 18": enough to recognise, not to copy (search results). */
export function maskPhone(e164: string | null | undefined): string {
  const display = formatPhone(e164);
  if (!display || !/^0\d( \d{2}){4}$/.test(display)) return display;
  const parts = display.split(' ');
  return [parts[0], '••', '••', '••', parts[4]].join(' ');
}

/** Digits for wa.me links: "+212612345678" → "212612345678". */
export function whatsappDigits(phone: string | null | undefined): string | null {
  const n = normalizeMoroccanPhone(phone ?? '');
  if (n) return n.slice(1);
  const digits = digitsOf(phone ?? '').replace(/^\+/, '').replace(/^00/, '');
  return /^\d{8,15}$/.test(digits) ? digits : null;
}

// ---------------------------------------------------------------- text folding (search highlight)

const FOLD: Record<string, string> = {
  à: 'a', â: 'a', ä: 'a', á: 'a', ã: 'a', å: 'a', ç: 'c', é: 'e', è: 'e', ê: 'e', ë: 'e', í: 'i', ì: 'i', î: 'i', ï: 'i',
  ñ: 'n', ó: 'o', ò: 'o', ô: 'o', ö: 'o', õ: 'o', ú: 'u', ù: 'u', û: 'u', ü: 'u', ý: 'y', ÿ: 'y', œ: 'o', æ: 'a',
  // Arabic: alef variants and taa marbuta, the usual search folds.
  أ: 'ا', إ: 'ا', آ: 'ا', ة: 'ه', ى: 'ي',
};

/**
 * Lower-case, accent-free text of the same length as the input (one character per character),
 * so that a match found in the folded text maps back to the original positions.
 */
export function fold(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const lower = text[i].toLowerCase();
    out += FOLD[lower] ?? (lower.length === 1 ? lower : text[i]);
  }
  return out;
}

/** Splits a text into parts, marking those that match the query (accent- and case-insensitive). */
export function highlight(text: string, query: string): { text: string; match: boolean }[] {
  const q = fold(query.trim());
  if (q.length < 2) return [{ text, match: false }];
  const folded = fold(text);
  const parts: { text: string; match: boolean }[] = [];
  let from = 0;
  let at = folded.indexOf(q, from);
  while (at !== -1) {
    if (at > from) parts.push({ text: text.slice(from, at), match: false });
    parts.push({ text: text.slice(at, at + q.length), match: true });
    from = at + q.length;
    at = folded.indexOf(q, from);
  }
  if (from < text.length) parts.push({ text: text.slice(from), match: false });
  return parts.length ? parts : [{ text, match: false }];
}
