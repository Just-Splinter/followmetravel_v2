// Polices et icônes du back-office, chargées seulement quand un écran de
// l'équipe s'ouvre (import à effet de bord dans Layout et LoginPage) : le site
// public ne télécharge plus ces feuilles de style bloquantes.
// Interface : Geist + Geist Mono seulement (les icônes sont lucide, en SVG). Les titres de page
// utilisent Fraunces, la police de la charte, déjà hébergée avec le site (styles/fonts.css).
const STYLESHEETS = [
  "https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500&display=swap",
];

if (typeof document !== "undefined") {
  for (const href of STYLESHEETS) {
    if (!document.head.querySelector(`link[href="${href}"]`)) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      document.head.appendChild(link);
    }
  }
}
