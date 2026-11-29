// Emails du compte client (confirmation d'adresse, mot de passe oublié) dans
// la langue du site au moment de la demande (fr par défaut). {agency} : nom
// commercial de la Fiche agence (repli DEFAULT_AGENCY_NAME).

export const DEFAULT_AGENCY_NAME = "Asfari Voyage";

export type AuthLocale = "fr" | "en" | "ar";

export function authLocale(value: unknown): AuthLocale {
  return value === "en" || value === "ar" ? value : "fr";
}

const esc = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const TEXT = {
  fr: {
    hello: (name: string) => `Bonjour${name ? " " + name : ""},`,
    verifySubject: "Confirmez votre adresse email — {agency}",
    verifyBody: "Bienvenue chez {agency}. Pour confirmer votre adresse email et retrouver vos dossiers dans votre espace client, cliquez sur le lien ci-dessous (valable 48 heures) :",
    verifyCta: "Confirmer mon adresse email",
    verifyIgnore: "Si vous n'avez pas créé de compte, ignorez cet email.",
    recoverySubject: "Réinitialisation de votre mot de passe — {agency}",
    recoveryBody: "Pour choisir un nouveau mot de passe, cliquez sur le lien ci-dessous (valable 1 heure) :",
    recoveryCta: "Réinitialiser mon mot de passe",
    recoveryIgnore: "Si vous n'êtes pas à l'origine de cette demande, ignorez cet email.",
  },
  en: {
    hello: (name: string) => `Hello${name ? " " + name : ""},`,
    verifySubject: "Confirm your email address — {agency}",
    verifyBody: "Welcome to {agency}. To confirm your email address and find your bookings in your account, click the link below (valid for 48 hours):",
    verifyCta: "Confirm my email address",
    verifyIgnore: "If you did not create an account, you can ignore this email.",
    recoverySubject: "Reset your password — {agency}",
    recoveryBody: "To choose a new password, click the link below (valid for 1 hour):",
    recoveryCta: "Reset my password",
    recoveryIgnore: "If you did not request this, you can ignore this email.",
  },
  ar: {
    hello: (name: string) => `مرحبًا${name ? " " + name : ""}،`,
    verifySubject: "تأكيد بريدك الإلكتروني — {agency}",
    verifyBody: "مرحبًا بك في {agency}. لتأكيد بريدك الإلكتروني والعثور على ملفاتك في حسابك، اضغط على الرابط أدناه (صالح لمدة 48 ساعة):",
    verifyCta: "تأكيد بريدي الإلكتروني",
    verifyIgnore: "إذا لم تقم بإنشاء حساب، تجاهل هذه الرسالة.",
    recoverySubject: "إعادة تعيين كلمة المرور — {agency}",
    recoveryBody: "لاختيار كلمة مرور جديدة، اضغط على الرابط أدناه (صالح لمدة ساعة واحدة):",
    recoveryCta: "إعادة تعيين كلمة المرور",
    recoveryIgnore: "إذا لم تطلب ذلك، تجاهل هذه الرسالة.",
  },
} as const;

/** {agency} remplacé par le nom de l'agence (Fiche agence), repli DEFAULT_AGENCY_NAME. */
const withAgency = (text: string, agency?: string | null) => text.replace(/\{agency\}/g, (agency || "").trim() || DEFAULT_AGENCY_NAME);

function render(locale: AuthLocale, name: string, body: string, cta: string, link: string, ignore: string) {
  const t = TEXT[locale];
  const dir = locale === "ar" ? ' dir="rtl"' : "";
  return `<div${dir}>
<p>${esc(t.hello(name))}</p>
<p>${esc(body)}</p>
<p><a href="${esc(link)}">${esc(cta)}</a></p>
<p>${esc(ignore)}</p>
</div>`;
}

export function verificationEmail(locale: AuthLocale, name: string, link: string, agency?: string | null) {
  const t = TEXT[locale];
  return {
    subject: withAgency(t.verifySubject, agency),
    html: render(locale, name, withAgency(t.verifyBody, agency), t.verifyCta, link, t.verifyIgnore),
  };
}

export function recoveryEmail(locale: AuthLocale, name: string, link: string, agency?: string | null) {
  const t = TEXT[locale];
  return {
    subject: withAgency(t.recoverySubject, agency),
    html: render(locale, name, withAgency(t.recoveryBody, agency), t.recoveryCta, link, t.recoveryIgnore),
  };
}
