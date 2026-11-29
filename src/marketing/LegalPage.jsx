import { useParams, Navigate, useNavigate } from "react-router-dom";
import Header from "./Header";
import { Footer } from "./Sections";
import { usePageMeta } from "./usePageMeta";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useAgency } from "../services/useAgency";
import { CGV_EFFECTIVE_LABEL } from "./cgvContent";
import { LEGAL_CONTENT, LEGAL_UPDATED_LABEL } from "./legalContent";
import "./marketing.css";

// Pages légales du site : textes dans legalContent.js (partagés avec le prérendu
// statique, scripts/prerender.mjs). CGV : texte d'ASFARI VOYAGE (cgvContent.js).

export default function LegalPage() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const content = LEGAL_CONTENT[slug];
  const agency = useAgency();
  // CGV saisies dans Paramètres → Agence : elles remplacent le texte par défaut.
  const customCgv = slug === "cgv" && agency.cgvText?.trim();

  // Date réelle de la dernière révision du texte (plus la date du jour).
  const updatedLabel = LEGAL_UPDATED_LABEL;

  usePageMeta(content?.title);

  if (!content) return <Navigate to="/" replace />;

  return (
    <div className="mk">
      <Header />
      <main style={{ minHeight: "60vh" }}>
        <div className="mk-wrap mk-page-head" style={{ paddingBottom: 28 }}>
          <span className="mk-eyebrow">Asfari Voyage</span>
          <h1 className="mk-h2" style={{ marginTop: 16 }}>{content.title}</h1>
        </div>

        {/* Documents + sommaire à gauche, texte à droite */}
        <div className="mk-wrap mk-legal-wrap">
          <aside className="mk-legal-side">
            <nav className="mk-legal-docs" aria-label="Documents">
              {Object.entries(LEGAL_CONTENT).map(([key, doc]) => (
                <a
                  key={key}
                  href={`/legal/${key}`}
                  className={key === slug ? "is-active" : ""}
                  aria-current={key === slug ? "page" : undefined}
                  onClick={(e) => { e.preventDefault(); navigate(`/legal/${key}`); }}
                >
                  {doc.title}
                </a>
              ))}
            </nav>
            {!customCgv && content.sections.length > 1 && (
              <nav className="mk-legal-toc" aria-label="Sommaire">
                <em>Sommaire</em>
                {content.sections.map((s, i) => (
                  <a key={s.heading} href={`#legal-${i}`}>{s.heading}</a>
                ))}
              </nav>
            )}
          </aside>

          <div className="mk-legal">
            <p className="mk-legal-notice">
              {slug === "cgv" && !customCgv ? (
                <>En vigueur depuis le {CGV_EFFECTIVE_LABEL}. Pour toute question sur ces conditions, contactez-nous à{" "}
                  <a href={`mailto:${agency.email}`}>{agency.email}</a>.</>
              ) : (
                <>Dernière mise à jour : {updatedLabel}. Ce document est fourni à titre indicatif — pour toute question,
                  contactez-nous à <a href={`mailto:${agency.email}`}>{agency.email}</a>.</>
              )}
            </p>

            {customCgv ? (
              <section className="mk-legal-section">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{customCgv}</ReactMarkdown>
              </section>
            ) : (
              content.sections.map((s, i) => (
                <section key={s.heading} id={`legal-${i}`} className="mk-legal-section">
                  <h2>{s.heading}</h2>
                  {s.body.map((p, j) =>
                    typeof p === "string" ? <p key={j}>{p}</p>
                    : p.sub ? <h3 key={j}>{p.sub}</h3>
                    : <ul key={j}>{p.list.map((li, k) => <li key={k}>{li}</li>)}</ul>
                  )}
                </section>
              ))
            )}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
