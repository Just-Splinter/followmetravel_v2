import { useMemo } from "react";
import { useParams, Navigate, useNavigate } from "react-router-dom";
import Header from "./Header";
import { Footer } from "./Sections";
import { usePageMeta } from "./usePageMeta";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useAgency } from "../services/useAgency";
import { CGV_EFFECTIVE_LABEL, CGV_SECTIONS } from "./cgvContent";
import "./marketing.css";

// Pages légales du site. CGV : texte fourni par l'agence (cgvContent.js).
// Confidentialité et cookies : texte de départ, numéro CNDP encore [À COMPLÉTER].
const LEGAL_CONTENT = {
  cgv: {
    title: "Conditions générales de vente",
    // Texte d'ASFARI VOYAGE (src/marketing/cgvContent.js), repris par le PDF des dossiers.
    sections: CGV_SECTIONS,
  },
  confidentialite: {
    title: "Politique de confidentialité",
    sections: [
      {
        heading: "1. Données collectées",
        body: [
          "Dans le cadre de l'utilisation du site et de la création d'une réservation, l'Agence collecte : identité et coordonnées (nom, email, téléphone), informations de réservation (destination, dates, participants), et des données de navigation à des fins statistiques (pages consultées, appareil, provenance).",
        ],
      },
      {
        heading: "2. Finalités du traitement",
        body: [
          "Ces données sont utilisées pour : traiter les demandes de réservation, assurer le suivi client (confirmation, facturation, communication liée au voyage), et améliorer le service via des statistiques de navigation anonymisées.",
          "Aucune donnée n'est vendue à des tiers. Elle peut être partagée avec les prestataires strictement nécessaires à l'exécution du voyage réservé (hôtel, transporteur).",
        ],
      },
      {
        heading: "3. Conservation",
        body: [
          "Les données sont conservées pendant la durée nécessaire à la gestion de la relation commerciale, augmentée des délais légaux de conservation applicables (comptabilité, garanties).",
        ],
      },
      {
        heading: "4. Droits du Client",
        body: [
          "Conformément à la loi 09-08 relative à la protection des personnes physiques à l'égard du traitement des données à caractère personnel, le Client dispose d'un droit d'accès, de rectification et de suppression de ses données, exerçable en écrivant à contact@asfari.ma.",
          "Le traitement des données d'ASFARI VOYAGE (Follow Me Travel) est déclaré auprès de la Commission Nationale de contrôle de la protection des Données à caractère Personnel (CNDP) sous le numéro [À COMPLÉTER].",
        ],
      },
      {
        heading: "5. Sécurité",
        body: [
          "L'Agence met en œuvre les mesures techniques raisonnables (accès restreint, hébergement sécurisé) pour protéger les données contre l'accès non autorisé, la perte ou l'altération.",
        ],
      },
      {
        heading: "6. Notifications push",
        body: [
          "Avec votre accord explicite (bouton « Me prévenir » ou « Activer sur cet appareil »), le site peut vous envoyer des notifications sur votre téléphone ou votre ordinateur : nouveaux départs, ouverture des inscriptions, offres, et pour les clients connectés, le suivi de leurs dossiers (confirmation, documents, échéances, messages).",
          "Données conservées : l'adresse technique d'abonnement fournie par votre navigateur, la langue, les sujets choisis (destinations, Omra), la date et le texte du consentement. Aucune donnée personnelle sensible n'apparaît dans les notifications.",
          "Désinscription à tout moment, en un clic : bouton « Se désabonner » de la notification, page Notifications du site, espace client, ou réglages du navigateur. Les abonnements inactifs sont supprimés automatiquement.",
        ],
      },
    ],
  },
  cookies: {
    title: "Politique des cookies",
    sections: [
      {
        heading: "1. Qu'est-ce qu'un cookie ?",
        body: [
          "Un cookie est un petit fichier déposé sur votre appareil lors de la navigation, permettant au site de fonctionner correctement ou de mesurer sa fréquentation.",
        ],
      },
      {
        heading: "2. Cookies utilisés sur ce site",
        body: [
          "Cookies essentiels : nécessaires à la navigation et à la session (connexion, panier de réservation en cours). Ils ne peuvent pas être désactivés sans altérer le fonctionnement du site.",
          "Cookies de mesure d'audience : utilisés pour comprendre l'usage du site (pages consultées, parcours, appareil) afin d'améliorer l'expérience proposée. Ces données sont utilisées à des fins internes et ne sont pas partagées à des fins publicitaires par l'Agence.",
        ],
      },
      {
        heading: "3. Gestion des cookies",
        body: [
          "Vous pouvez à tout moment configurer votre navigateur pour refuser les cookies ou être averti avant leur dépôt. Le refus des cookies non essentiels n'empêche pas la navigation ou la réservation sur le site.",
        ],
      },
    ],
  },
};

export default function LegalPage() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const content = LEGAL_CONTENT[slug];
  const agency = useAgency();
  // CGV saisies dans Paramètres → Agence : elles remplacent le texte par défaut.
  const customCgv = slug === "cgv" && agency.cgvText?.trim();

  const updatedLabel = useMemo(
    () => new Date().toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" }),
    []
  );

  usePageMeta(content?.title);

  if (!content) return <Navigate to="/" replace />;

  return (
    <div className="mk">
      <Header />
      <main style={{ minHeight: "60vh" }}>
        <div className="mk-wrap mk-page-head" style={{ paddingBottom: 28 }}>
          <span className="mk-eyebrow">Follow Me Travel</span>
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
