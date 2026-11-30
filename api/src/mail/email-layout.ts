/**
 * Mise en page unique de tous les emails envoyés (modèles du dashboard,
 * emails du compte, documents, messages de l'équipe) : logo en haut, texte
 * noir sur fond blanc, pied de page discret. Pas de cadre, de carte, de
 * bandeau ni de couleur — y compris dans un modèle écrit avec ses propres
 * styles : couleurs, fonds, bordures, ombres et polices sont retirés à l'envoi.
 *
 * Même logique côté dashboard (src/services/emailLayout.js) pour que l'aperçu
 * de l'éditeur soit l'email reçu.
 */

/** Marque de la mise en page : un email déjà mis en page n'est pas enveloppé deux fois. */
export const LAYOUT_MARK = "data-asfari-email";
export const TEXT_COLOR = "#111111";
export const MUTED_COLOR = "#555555";
export const LOGO_PATH = "/logo-asfari.png";
/** Logo 685 × 256 affiché sur 160 px de large. */
const LOGO_WIDTH = 160;
const LOGO_HEIGHT = 60;

const esc = (v: string) =>
  v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Propriétés CSS retirées des styles en ligne (cadre, carte, couleur, police). */
const DROPPED = /^(?:color|background(?:-[a-z-]+)?|border(?:-[a-z-]+)?|outline(?:-[a-z-]+)?|box-shadow|text-shadow|font-family|opacity)$/i;
/** Sur les liens (boutons d'action) : en plus, la forme de bouton. */
const DROPPED_ON_LINKS = /^(?:padding(?:-[a-z]+)?|display|text-decoration|border-radius)$/i;
/** Le texte d'aperçu (préheader) reste invisible : sa propriété opacity est gardée. */
const isPreheader = (style: string) => /display\s*:\s*none/i.test(style);

function cleanStyle(style: string, tag: string): string {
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

/**
 * Retire couleurs, fonds, bordures, ombres et polices des styles en ligne
 * et des attributs de présentation (bgcolor, color, border…). Les liens
 * deviennent du texte noir souligné (plus de bouton coloré).
 */
export function flattenEmailHtml(html: string): string {
  return String(html ?? "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<([a-z][a-z0-9]*)\b([^>]*)>/gi, (whole, tagName: string, attrs: string) => {
      const tag = tagName.toLowerCase();
      let a = attrs
        .replace(/\s(?:bgcolor|background|color|border|bordercolor)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
        .replace(/\sface\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
      let hadStyle = false;
      a = a.replace(/\sstyle\s*=\s*("([^"]*)"|'([^']*)')/i, (_m, _q, dq?: string, sq?: string) => {
        hadStyle = true;
        const cleaned = cleanStyle(dq ?? sq ?? "", tag);
        return cleaned ? ` style="${cleaned.replace(/"/g, "'")}"` : "";
      });
      if (tag === "a" && !hadStyle) a += ` style="${cleanStyle("", "a")}"`;
      return `<${tagName}${a}>`;
    });
}

export interface EmailLayoutOptions {
  /** Origine du site (https://www.asfari.ma) : logo et lien du logo. */
  siteUrl: string;
  /** Nom de l'agence (texte alternatif du logo, pied de page). */
  agencyName?: string;
  /** Éléments du pied de page, séparés par « · » (téléphone, email, site…). */
  footer?: string[];
  /** Sens de lecture (arabe : rtl). */
  dir?: "ltr" | "rtl";
}

/** Le corps de l'email, dépouillé de ses styles, dans la mise en page commune. */
export function unifyEmailHtml(html: string, opts: EmailLayoutOptions): string {
  const raw = String(html ?? "");
  if (raw.includes(LAYOUT_MARK)) return raw;
  // Texte d'aperçu (renderTemplate) : en tête du message, sinon la boîte de
  // réception afficherait le texte du logo à sa place.
  const pre = /^\s*(<div style="display:none[^"]*">[\s\S]*?<\/div>)/i.exec(raw);
  const preheader = pre ? pre[1] : "";
  const body = pre ? raw.slice(pre[0].length) : raw;
  const site = opts.siteUrl.replace(/\/$/, "");
  const name = (opts.agencyName || "").trim() || "Asfari Voyage";
  const dir = opts.dir ?? (/\sdir\s*=\s*["']?rtl/i.test(body) ? "rtl" : "ltr");
  const align = dir === "rtl" ? "right" : "left";
  const footer = (opts.footer ?? []).map((s) => s.trim()).filter(Boolean);
  const siteLabel = site.replace(/^https?:\/\//, "");
  const footerHtml = [esc(name), ...footer.map(esc), `<a href="${esc(site)}" style="color:${MUTED_COLOR};text-decoration:underline">${esc(siteLabel)}</a>`]
    .join(" · ");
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
