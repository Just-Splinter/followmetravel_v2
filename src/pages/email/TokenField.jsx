// Champ d'une ligne (objet, préheader) où les variables {{key}} s'affichent en étiquettes.
// Non contrôlé côté DOM : le contenu n'est réécrit que si `value` change de l'extérieur
// (sinon le curseur sauterait à chaque frappe). Entrée ignorée, collage en texte brut.
import { useLayoutEffect, useRef } from "react";
import { caretAfterTrigger, makePill, pillify, serializeLine, splitTokens } from "./variableTokens";

export default function TokenField({ fieldRef, value, onChange, onFocus, onTrigger, placeholder, ariaLabel, id }) {
  const localRef = useRef(null);
  const ref = fieldRef || localRef;
  const emitted = useRef(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || value === emitted.current) return;
    emitted.current = value;
    const doc = el.ownerDocument;
    el.replaceChildren(...splitTokens(value).map((t) => (t.key ? makePill(doc, t.key) : doc.createTextNode(t.text))));
  }, [value, ref]);

  const emit = () => {
    const el = ref.current;
    const v = serializeLine(el);
    if (!v) el.replaceChildren(); // garde le champ vide (placeholder) après effacement
    emitted.current = v;
    onChange(v);
  };

  return (
    <div
      ref={ref}
      id={id}
      className="mm-input mm-tokfield"
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-label={ariaLabel}
      aria-multiline="false"
      data-placeholder={placeholder}
      spellCheck
      onFocus={onFocus}
      onInput={(e) => {
        emit();
        if (e.nativeEvent?.data === "{" && caretAfterTrigger(ref.current)) onTrigger?.();
      }}
      onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
      onPaste={(e) => {
        e.preventDefault();
        const text = (e.clipboardData?.getData("text/plain") || "").replace(/[\r\n]+/g, " ");
        document.execCommand("insertText", false, text);
        // Variables collées en code : affichées en étiquettes (curseur en fin de champ).
        if (/\{\{\w+\}\}/.test(text)) {
          pillify(ref.current);
          const r = document.createRange();
          r.selectNodeContents(ref.current);
          r.collapse(false);
          const sel = document.getSelection();
          sel.removeAllRanges();
          sel.addRange(r);
          emit();
        }
      }}
    />
  );
}
