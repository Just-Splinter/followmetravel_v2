import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AUTH_TEXT } from "./authText";
import { authErrorMessage, fill } from "./authHelpers";

vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: null, loading: false, loginWithEmail() {}, register() {}, loginWithGoogle() {} }),
}));
vi.mock("../context/EventsContext", () => ({ useEvents: () => ({ trackAuth() {}, setUserId() {} }) }));
vi.mock("./usePageMeta", () => ({ usePageMeta() {} }));
vi.mock("./i18n", () => ({ useLocale: () => ({ t: (k) => AUTH_TEXT.fr[k] ?? k, locale: "fr" }) }));

const { default: AuthPage } = await import("./AuthPage");

const render = (url) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[url]}>
      <Routes><Route path="/connexion" element={<AuthPage />} /></Routes>
    </MemoryRouter>
  );

describe("AuthPage (/connexion)", () => {
  it("connexion : email, mot de passe, « Se souvenir de moi » coché, mot de passe oublié, Google", () => {
    const html = render("/connexion");
    expect(html).toContain("Bon retour");
    expect(html).toContain('autoComplete="current-password"');
    expect(html).toMatch(/type="checkbox" checked=""/);
    expect(html).toContain("Se souvenir de moi");
    expect(html).toContain("Mot de passe oublié ?");
    expect(html).toContain("Continuer avec Google");
    expect(html).toContain('aria-selected="true" class="is-on">Se connecter');
    expect(html).toContain('href="/login"');
  });

  it("inscription : nom, email, mot de passe (8 caractères), conditions de vente", () => {
    const html = render("/connexion?mode=inscription");
    expect(html).toContain("Créer votre compte");
    expect(html).toContain('autoComplete="name"');
    expect(html).toContain('autoComplete="new-password"');
    expect(html).toContain("8 caractères minimum.");
    expect(html).toContain('href="/legal/cgv"');
    expect(html).toContain('href="/legal/confidentialite"');
    expect(html).toContain('aria-selected="true" class="is-on">Créer un compte');
  });

  it("mot de passe oublié : un seul champ email", () => {
    const html = render("/connexion?mode=oubli");
    expect(html).toContain("Mot de passe oublié</h1>");
    expect(html).toContain("Envoyer le lien");
    expect(html).not.toContain('type="password"');
  });
});

describe("textes et erreurs du compte", () => {
  it("mêmes clés en français, anglais et arabe", () => {
    const fr = Object.keys(AUTH_TEXT.fr).sort();
    expect(Object.keys(AUTH_TEXT.en).sort()).toEqual(fr);
    expect(Object.keys(AUTH_TEXT.ar).sort()).toEqual(fr);
  });

  it("erreurs de l'API traduites", () => {
    const t = (k) => AUTH_TEXT.en[k];
    expect(authErrorMessage({ type: "user_invalid_credentials", code: 401 }, t, "en")).toBe("Incorrect email or password.");
    expect(authErrorMessage({ type: "user_already_exists", code: 409 }, t, "en")).toBe("An account already exists with this email.");
    expect(authErrorMessage({ type: "general_unknown", code: 429 }, t, "en")).toBe("Too many attempts. Try again in a minute.");
    expect(authErrorMessage({ type: "network_error", code: 0 }, t, "en")).toBe("Server unreachable. Check your connection.");
    // Message du serveur (français) : gardé en français seulement.
    const tf = (k) => AUTH_TEXT.fr[k];
    expect(authErrorMessage({ type: "general_argument_invalid", code: 400, message: "Indiquez votre nom." }, tf, "fr")).toBe("Indiquez votre nom.");
    expect(authErrorMessage({ type: "general_argument_invalid", code: 400, message: "Indiquez votre nom." }, t, "en")).toBe("Something went wrong. Please try again.");
    expect(authErrorMessage({ code: 500, message: "boom" }, tf, "fr")).toBe("Une erreur est survenue. Réessayez.");
  });

  it("fill", () => {
    expect(fill("Bonjour {name}, {email}", { name: "Sara", email: "s@x.ma" })).toBe("Bonjour Sara, s@x.ma");
  });
});
