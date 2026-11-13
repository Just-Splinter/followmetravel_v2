import { Reveal, SectionHead } from "./ui";
import { useLocale } from "./i18n";

/**
 * FAQ visible d'une page (accordéon natif details/summary : le texte reste
 * dans la page pour les moteurs). Une FAQ ne doit être décrite en données
 * structurées FAQPage QUE si ce bloc est affiché : la page qui l'affiche
 * ajoute faqJsonLd(faq) (src/marketing/destinations.js) à son usePageMeta,
 * comme le snapshot de l'API (showsFaq, api/src/seo/seo.core.ts).
 * Contenus SEO en français (lang="fr"), libellés dans la langue du visiteur.
 */
export default function FaqSection({ faq, eyebrow, title, id = "faq" }) {
  const { t } = useLocale();
  const items = (faq || []).filter((x) => x?.q && x?.a);
  if (!items.length) return null;
  return (
    <section className="mk-section mk-dst-faq" id={id}>
      <div className="mk-wrap mk-dst-faq-grid">
        <SectionHead eyebrow={eyebrow || t("faq_eyebrow")} title={title || t("faq_title")} />
        <Reveal className="mk-dst-faq-list" lang="fr">
          {items.map((item, i) => (
            <details key={i} className="mk-dst-qa" open={i === 0}>
              <summary>
                <span>{item.q}</span>
                <i aria-hidden="true" />
              </summary>
              <p>{item.a}</p>
            </details>
          ))}
        </Reveal>
      </div>
    </section>
  );
}
