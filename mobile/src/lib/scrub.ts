/**
 * What leaves the phone for Sentry carries no personal data (spec §8): names, phones, e-mails,
 * amounts, dossier references and passport data are filtered before sending. Pure (unit-tested);
 * src/lib/sentry.ts plugs it into beforeSend / beforeBreadcrumb.
 */
export const FILTERED = '[Filtered]';

const SENSITIVE_KEY = /^(name|fullName|clientName|contactName|firstName|lastName|userName|byName|author|who|requestedBy|createdBy|phone|phones|email|emails|to|amount|total|paid|remaining|overdue|refund|refundAmount|fee|credit|creditAmount|collected|sales|price|fromPrice|budget|ref|reference|passport|passportNumber|passportExpiry|masked|number|birthDate|text|body|message|lastBody|proposedReply|finalReply|transcript|note|notes|reason|signature|token|authorization|cookie|password|q|query|address)$/i;

const PATTERNS: [RegExp, string][] = [
  // e-mails
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]'],
  // dossier and invoice references
  [/\bFMT-\d{4,8}-[A-Z0-9]{2,8}\b/gi, '[ref]'],
  // masked or clear passport numbers (VX•••••42, AB1234567)
  [/\b[A-Z]{1,2}[•*]{2,}\d{0,3}\b/g, '[passport]'],
  [/\b[A-Z]{1,2}\d{6,9}\b/g, '[passport]'],
  // amounts with a currency (13 980 DH, 9980 MAD, 4 000 درهم)
  [/\d[\d\s  .,]*\s?(DH|MAD|dhs?|درهم)/gi, '[amount]'],
  // phone numbers: +212…, 00212…, 06 12 34 56 78, and any long digit run
  [/(\+|00)\d[\d\s.-]{7,}\d/g, '[phone]'],
  [/\b0[5-8](?:[\s.-]?\d{2}){4}\b/g, '[phone]'],
  [/\b\d{8,}\b/g, '[number]'],
  // "Prénom Nom" (two capitalised words, Latin or with accents)
  [/\b[A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ'’-]+(?:\s+(?:[A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ'’-]+|El|Ben|Ait))+\b/g, '[name]'],
  // Arabic words (names typed in Arabic)
  [/[؀-ۿ]+(?:\s+[؀-ۿ]+)*/g, '[ar]'],
];

export function scrubText(text: string): string {
  let out = text;
  for (const [re, by] of PATTERNS) out = out.replace(re, by);
  return out;
}

/** A URL without its query string (searches carry names and phones) nor fragment. */
export const scrubUrl = (url: string) => url.split(/[?#]/)[0];

export function scrubValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return FILTERED;
  if (typeof value === 'string') return scrubText(value);
  if (Array.isArray(value)) return value.map((v) => scrubValue(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = SENSITIVE_KEY.test(k) ? FILTERED : k === 'url' && typeof v === 'string' ? scrubUrl(v) : scrubValue(v, depth + 1);
    return out;
  }
  return value;
}

type EventLike = {
  message?: string;
  user?: Record<string, unknown> | null;
  request?: { url?: string; data?: unknown; query_string?: unknown; cookies?: unknown; headers?: Record<string, string> } | null;
  exception?: { values?: { value?: string; type?: string }[] } | null;
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  breadcrumbs?: BreadcrumbLike[];
  [k: string]: unknown;
};
type BreadcrumbLike = { category?: string; message?: string; data?: Record<string, unknown>; [k: string]: unknown };

/** beforeSend: the user reduced to its id; request body, query, cookies and auth removed; texts scrubbed. */
export function scrubEvent<T extends EventLike>(event: T): T {
  const e = { ...event } as EventLike;
  if (e.message) e.message = scrubText(e.message);
  if (e.user) e.user = typeof e.user.id === 'string' ? { id: e.user.id } : null;
  if (e.request) {
    const { headers } = e.request;
    e.request = { url: e.request.url ? scrubUrl(e.request.url) : undefined, headers: headers ? Object.fromEntries(Object.entries(headers).filter(([k]) => !/authorization|cookie|x-idempotency-key/i.test(k))) : undefined };
  }
  if (e.exception?.values) e.exception = { values: e.exception.values.map((v) => ({ ...v, value: v.value ? scrubText(v.value) : v.value })) };
  if (e.extra) e.extra = scrubValue(e.extra) as Record<string, unknown>;
  if (e.contexts) e.contexts = scrubValue(e.contexts) as Record<string, unknown>;
  if (e.tags) e.tags = scrubValue(e.tags) as Record<string, unknown>;
  if (e.breadcrumbs) e.breadcrumbs = e.breadcrumbs.map(scrubBreadcrumb).filter((b): b is BreadcrumbLike => !!b);
  return e as T;
}

/**
 * beforeBreadcrumb: touches name what was pressed (accessibility labels hold client names): kept
 * without message; network crumbs keep method, status and path only; console crumbs are dropped.
 */
export function scrubBreadcrumb<T extends BreadcrumbLike>(crumb: T): T | null {
  if (crumb.category === 'console') return null;
  const b = { ...crumb } as BreadcrumbLike;
  if (b.category === 'touch' || b.category === 'ui.click') {
    delete b.message;
    b.data = b.data?.target && typeof b.data.target === 'string' ? { target: scrubText(b.data.target) } : undefined;
    return b as T;
  }
  if (b.category === 'xhr' || b.category === 'fetch' || b.category === 'http') {
    const d = b.data ?? {};
    b.data = { method: d.method, status_code: d.status_code, url: typeof d.url === 'string' ? scrubUrl(d.url) : undefined };
    if (b.message) b.message = scrubText(b.message);
    return b as T;
  }
  if (b.message) b.message = scrubText(b.message);
  if (b.data) b.data = scrubValue(b.data) as Record<string, unknown>;
  return b as T;
}
