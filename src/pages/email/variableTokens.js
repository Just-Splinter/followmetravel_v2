// Variables {{key}} des templates d'e-mail affichées en étiquettes lisibles dans l'éditeur
// (« Nom du client ») : le texte enregistré garde le code {{key}}, remplacé à l'envoi par l'API.
// Une étiquette est un <span class="mm-v" contenteditable="false" data-var="key">.
import { EMAIL_VARIABLE_GROUPS, EMAIL_VARIABLE_INDEX } from "../../services/emailVariables";

const VAR_RE = /\{\{(\w+)\}\}/g;

/** Nom affiché d'une variable (le code pour une variable personnalisée). */
export const varLabel = (key) => EMAIL_VARIABLE_INDEX[key]?.label || key;

/** « Nouvelle {{reservation_ref}} » → [{ text: "Nouvelle " }, { key: "reservation_ref" }]. */
export function splitTokens(text) {
  const out = [];
  const s = String(text ?? "");
  let last = 0;
  for (const m of s.matchAll(VAR_RE)) {
    if (m.index > last) out.push({ text: s.slice(last, m.index) });
    out.push({ key: m[1] });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}

/** Nom saisi pour une variable personnalisée → clé valide (« date retour » → date_retour). */
export function normalizeKey(s) {
  return String(s ?? "").trim().replace(/[{}]/g, "").replace(/\s+/g, "_").replace(/[^\w]/g, "");
}

const fold = (s) => String(s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Rubriques et variables correspondant à la recherche (nom, code, description, rubrique ;
 * accents ignorés) et à la rubrique choisie (`group` = son libellé, null = toutes).
 */
export function searchVariables(query, group = null) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return EMAIL_VARIABLE_GROUPS
    .filter((g) => !group || g.label === group)
    .map((g) => ({
      label: g.label,
      variables: g.variables.filter((v) => {
        const hay = fold(`${v.label} ${v.key} ${v.description} ${g.label}`);
        return words.every((w) => hay.includes(w));
      }),
    }))
    .filter((g) => g.variables.length);
}

// ─── DOM (navigateur) ────────────────────────────────────────────────────────

/** Étiquette non modifiable d'une variable. */
export function makePill(doc, key) {
  const span = doc.createElement("span");
  span.className = EMAIL_VARIABLE_INDEX[key] ? "mm-v" : "mm-v is-custom";
  span.contentEditable = "false";
  span.dataset.var = key;
  span.textContent = varLabel(key);
  span.title = `{{${key}}}${EMAIL_VARIABLE_INDEX[key] ? ` — ${EMAIL_VARIABLE_INDEX[key].description}` : " — variable personnalisée"}`;
  return span;
}

const SKIP = new Set(["STYLE", "SCRIPT", "TITLE", "TEXTAREA"]);

/** Remplace les {{key}} des nœuds texte de `root` par des étiquettes (attributs, href… intacts). */
export function pillify(root) {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const hits = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.data.includes("{{")) continue;
    let p = n.parentNode;
    let skip = false;
    while (p && p !== root) {
      if (SKIP.has(p.nodeName) || p.dataset?.var) { skip = true; break; }
      p = p.parentNode;
    }
    if (!skip && /\{\{\w+\}\}/.test(n.data)) hits.push(n);
  }
  for (const n of hits) {
    const frag = doc.createDocumentFragment();
    for (const t of splitTokens(n.data)) frag.append(t.key ? makePill(doc, t.key) : doc.createTextNode(t.text));
    n.replaceWith(frag);
  }
}

/** HTML de l'éditeur → HTML enregistré (étiquettes → {{key}}). */
export function serializeHtml(root) {
  const clone = root.cloneNode(true);
  clone.querySelectorAll("[data-var]").forEach((el) => el.replaceWith(`{{${el.dataset.var}}}`));
  return clone.innerHTML;
}

/** Champ d'une ligne (objet, préheader) → texte enregistré. */
export function serializeLine(root) {
  let out = "";
  const walk = (node) => {
    for (const c of node.childNodes) {
      if (c.nodeType === 3) out += c.data;
      else if (c.dataset?.var) out += `{{${c.dataset.var}}}`;
      else if (c.nodeName !== "BR") walk(c);
    }
  };
  walk(root);
  // Espaces insécables (ajoutés par le navigateur) et retours à la ligne → espace simple.
  return out.replace(/\s/g, " ");
}

/**
 * Insère l'étiquette de `key` à la position `range` (dernière position du curseur dans
 * `root`, sinon à la fin). `trigger` : retire le « {{ » tapé juste avant le curseur.
 * Place ensuite le curseur juste après l'étiquette.
 */
export function insertPill(root, range, key, { trigger = false } = {}) {
  const doc = root.ownerDocument;
  let r = range && root.contains(range.startContainer) ? range.cloneRange() : null;
  if (!r) {
    r = doc.createRange();
    r.selectNodeContents(root);
    r.collapse(false);
  }
  if (trigger && r.collapsed && r.startContainer.nodeType === 3 && r.startOffset >= 2) {
    const t = r.startContainer;
    if (t.data.slice(r.startOffset - 2, r.startOffset) === "{{") r.setStart(t, r.startOffset - 2);
  }
  r.deleteContents();
  const pill = makePill(doc, key);
  r.insertNode(pill);
  // Nœud texte après l'étiquette : le curseur peut s'y placer (sinon il saute en fin de ligne).
  let after = pill.nextSibling;
  if (!after || after.nodeType !== 3) {
    after = doc.createTextNode("");
    pill.after(after);
  }
  const sel = doc.getSelection();
  const caret = doc.createRange();
  caret.setStart(after, 0);
  caret.collapse(true);
  root.focus();
  sel.removeAllRanges();
  sel.addRange(caret);
  return caret;
}

/** Le curseur suit-il un « {{ » qui vient d'être tapé ? */
export function caretAfterTrigger(root) {
  const sel = root.ownerDocument.getSelection();
  if (!sel?.rangeCount) return false;
  const r = sel.getRangeAt(0);
  if (!r.collapsed || !root.contains(r.startContainer) || r.startContainer.nodeType !== 3) return false;
  return r.startContainer.data.slice(Math.max(0, r.startOffset - 2), r.startOffset) === "{{";
}
