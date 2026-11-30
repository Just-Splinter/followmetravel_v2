// Mise en page commune des emails, version navigateur de api/src/mail/email-layout.ts
// (garder les deux identiques) : l'aperçu de l'éditeur et la boîte de réception du
// client montrent l'email tel qu'il est reçu — logo, texte noir, pied de page,
// sans cadre, carte, fond ni couleur.

export const LAYOUT_MARK = "data-asfari-email";
const TEXT_COLOR = "#111111";
const MUTED_COLOR = "#555555";
const LOGO_PATH = "/logo-asfari.png";
const LOGO_WIDTH = 160;
const LOGO_HEIGHT = 60;

const esc = (v) =>
  String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const DROPPED = /^(?:color|background(?:-[a-z-]+)?|border(?:-[a-z-]+)?|outline(?:-[a-z-]+)?|box-shadow|text-shadow|font-family|opacity)$/i;
const DROPPED_ON_LINKS = /^(?:padding(?:-[a-z]+)?|display|text-decoration|border-radius)$/i;
const isPreheader = (style) => /display\s*:\s*none/i.test(style);

function cleanStyle(style, tag) {
  const keepOpacity = isPreheader(style);
  const kept = style
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean)
    .filter((decl) => {
      const prop = decl.split(":")[0].trim();
      if (keepOpacity && /^opacity$/i.test(prop)) return true;
      if (DROPPED.test(prop)) return false;
      if (tag === "a" && DROPPED_ON_LINKS.test(prop)) return false;
      return true;
    });
  if (tag === "a") kept.push(`color:${TEXT_COLOR}`, "text-decoration:underline");
  return kept.join(";");
}

/** Couleurs, fonds, bordures, ombres et polices retirés ; liens en noir souligné. */
export function flattenEmailHtml(html) {
  return String(html ?? "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<([a-z][a-z0-9]*)\b([^>]*)>/gi, (whole, tagName, attrs) => {
      const tag = tagName.toLowerCase();
      let a = attrs
        .replace(/\s(?:bgcolor|background|color|border|bordercolor)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
        .replace(/\sface\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
      let hadStyle = false;
      a = a.replace(/\sstyle\s*=\s*("([^"]*)"|'([^']*)')/i, (_m, _q, dq, sq) => {
        hadStyle = true;
        const cleaned = cleanStyle(dq ?? sq ?? "", tag);
        return cleaned ? ` style="${cleaned.replace(/"/g, "'")}"` : "";
      });
      if (tag === "a" && !hadStyle) a += ` style="${cleanStyle("", "a")}"`;
      return `<${tagName}${a}>`;
    });
}

/**
 * Corps de l'email dans la mise en page commune.
 * @param {string} html
 * @param {{ siteUrl?: string, agencyName?: string, footer?: string[], dir?: "ltr"|"rtl" }} [opts]
 */
export function unifyEmailHtml(html, opts = {}) {
  const raw = String(html ?? "");
  if (raw.includes(LAYOUT_MARK)) return raw;
  const pre = /^\s*(<div style="display:none[^"]*">[\s\S]*?<\/div>)/i.exec(raw);
  const preheader = pre ? pre[1] : "";
  const body = pre ? raw.slice(pre[0].length) : raw;
  const site = String(opts.siteUrl || (typeof window !== "undefined" ? window.location.origin : "https://www.asfari.ma")).replace(/\/$/, "");
  const name = String(opts.agencyName || "").trim() || "Asfari Voyage";
  const dir = opts.dir ?? (/\sdir\s*=\s*["']?rtl/i.test(body) ? "rtl" : "ltr");
  const align = dir === "rtl" ? "right" : "left";
  const footer = (opts.footer ?? []).map((s) => String(s || "").trim()).filter(Boolean);
  const siteLabel = site.replace(/^https?:\/\//, "");
  const footerHtml = [esc(name), ...footer.map(esc), `<a href="${esc(site)}" style="color:${MUTED_COLOR};text-decoration:underline">${esc(siteLabel)}</a>`].join(" · ");
  return `<div ${LAYOUT_MARK}="1" dir="${dir}" style="margin:0;padding:0">${preheader}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">
<tr><td align="center" style="padding:24px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;max-width:600px">
<tr><td style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:${TEXT_COLOR};text-align:${align}">
<a href="${esc(site)}" style="text-decoration:none"><img src="${esc(site + LOGO_PATH)}" alt="${esc(name)}" width="${LOGO_WIDTH}" height="${LOGO_HEIGHT}" style="display:block;width:${LOGO_WIDTH}px;max-width:100%;height:auto;border:0"></a>
<div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>
${flattenEmailHtml(body)}
<p style="margin:36px 0 0;font-size:12px;line-height:1.5;color:${MUTED_COLOR}">${footerHtml}</p>
</td></tr>
</table>
</td></tr>
</table>
</div>`;
}
