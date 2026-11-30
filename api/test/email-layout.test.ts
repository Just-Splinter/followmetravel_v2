import { describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES, rebrandTemplateFields, unwrapLegacyCard } from "../src/mail/default-templates";
import { LAYOUT_MARK, flattenEmailHtml, unifyEmailHtml } from "../src/mail/email-layout";
import { renderTemplate } from "../src/mail/templates";

const SITE = "https://www.asfari.ma";

/** HTML d'un modèle enregistré avec l'ancienne mise en page « carte ». */
const LEGACY = `<div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e7dfd3;border-radius:12px;overflow:hidden">
  <div style="background:#f9871d;padding:22px 30px;color:#ffffff">
    <div style="font-size:13px;letter-spacing:1px;opacity:.85">{{agency_name}}</div>
    <h1 style="margin:6px 0 0;font-size:21px">Votre offre est prête</h1>
  </div>
  <div style="padding:26px 30px;color:#2d261d;font-size:15px;line-height:1.6">
    <p>Bonjour {{client_name}}, texte modifié par l'agence.</p>
    <div style="white-space:pre-line;background:#faf6f0;border-radius:8px;padding:12px 14px;margin:12px 0">{{offer_note}}</div>
    <p style="margin:26px 0 6px"><a href="{{dossier_url}}" style="background:#f9871d;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;display:inline-block;font-weight:600">Voir l'offre</a></p>
    <p style="margin:24px 0 0">À très bientôt,<br>L'équipe {{agency_name}}</p>
  </div>
  <div style="background:#faf6f0;padding:14px 30px;color:#8c7d68;font-size:12px">{{agency_name}} · {{agency_phone}} · {{agency_email}}<br><a href="{{unsubscribe_url}}" style="color:#8c7d68">Ne plus recevoir nos e-mails</a></div>
</div>`;

describe("mise en page commune des emails", () => {
  it("retire couleurs, fonds, bordures et polices, et transforme les boutons en liens", () => {
    const out = flattenEmailHtml(LEGACY);
    expect(out).not.toMatch(/background|border(?!-collapse)|color:#f9871d|#ffffff|font-family|border-radius|box-shadow/i);
    expect(out).toContain('max-width:600px');
    expect(out).toMatch(/<a href="\{\{dossier_url\}\}" style="font-weight:600;color:#111111;text-decoration:underline">/);
  });

  it("enlève les attributs de présentation (bgcolor, color, border)", () => {
    const out = flattenEmailHtml(`<table bgcolor="#eee" border="1"><tr><td><font color="red" face="Comic Sans">x</font></td></tr></table>`);
    expect(out).toBe(`<table><tr><td><font>x</font></td></tr></table>`);
  });

  it("garde le texte d'aperçu invisible et en tête du message", () => {
    const { html } = renderTemplate({ preheader: "Aperçu", html: "<p>Corps</p>" }, {});
    const out = unifyEmailHtml(html, { siteUrl: SITE });
    expect(out.indexOf("Aperçu")).toBeLessThan(out.indexOf("logo-asfari.png"));
    expect(out).toMatch(/<div style="display:none;max-height:0;overflow:hidden;opacity:0">Aperçu<\/div>/);
  });

  it("ajoute le logo, le pied de page de l'agence, et ne double pas la mise en page", () => {
    const once = unifyEmailHtml("<p>Bonjour</p>", { siteUrl: SITE + "/", agencyName: "Asfari Voyage", footer: ["+212 664 586 425", "contact@asfari.ma", ""] });
    expect(once).toContain(LAYOUT_MARK);
    expect(once).toContain(`<img src="${SITE}/logo-asfari.png" alt="Asfari Voyage"`);
    expect(once).toContain("Asfari Voyage · +212 664 586 425 · contact@asfari.ma · <a href=\"https://www.asfari.ma\"");
    expect(once).not.toMatch(/background/i);
    expect(unifyEmailHtml(once, { siteUrl: SITE })).toBe(once);
  });

  it("échappe le nom de l'agence et passe en rtl pour l'arabe", () => {
    const out = unifyEmailHtml('<div dir="rtl"><p>مرحبًا</p></div>', { siteUrl: SITE, agencyName: "<b>X</b>" });
    expect(out).toContain('dir="rtl"');
    expect(out).toContain("text-align:right");
    expect(out).toContain("&lt;b&gt;X&lt;/b&gt;");
  });
});

describe("modèles par défaut", () => {
  it("n'ont plus ni cadre, ni bandeau, ni couleur", () => {
    for (const [key, t] of Object.entries(DEFAULT_TEMPLATES)) {
      expect(t.html, key).not.toMatch(/background|border-radius|border:|#[0-9a-f]{6}/i);
      expect(t.html, key).toMatch(/^<h1 /);
    }
  });
});

describe("ancienne mise en page « carte » d'un modèle enregistré", () => {
  it("est ramenée au contenu, texte modifié et lien de désinscription gardés", () => {
    const out = unwrapLegacyCard(LEGACY)!;
    expect(out).toMatch(/^<h1 style="margin:0 0 18px;font-size:22px;line-height:1.3">Votre offre est prête<\/h1>/);
    expect(out).toContain("texte modifié par l'agence");
    expect(out).toContain("{{offer_note}}");
    expect(out).toContain('<a href="{{unsubscribe_url}}"');
    expect(out).not.toContain("overflow:hidden");
    expect(out).not.toContain("{{agency_phone}}");
    expect(unwrapLegacyCard(out)).toBeNull();
  });

  it("variante du script de données de départ : bandeau et pied « Follow Me Travel » écrits en dur retirés", () => {
    const seed = `<div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
  <div style="background:#0f766e;padding:24px 32px;color:#ffffff">
    <div style="font-size:13px;letter-spacing:2px;text-transform:uppercase;opacity:.8">Follow Me Travel</div>
    <h1 style="margin:8px 0 0;font-size:22px">Merci, votre paiement est enregistré</h1>
  </div>
  <div style="padding:28px 32px;color:#334155;font-size:15px;line-height:1.6">
    <p>Bonjour {{client_name}},<br>Nous avons bien reçu votre règlement de <b>{{reservation_paid}} DH</b>.</p>
    <p style="margin:28px 0 8px"><a href="{{client_space_url}}" style="background:#0f766e;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;display:inline-block;font-weight:600">Voir ma réservation</a></p>
  </div>
  <div style="background:#f8fafc;padding:16px 32px;color:#94a3b8;font-size:12px">
    Follow Me Travel · 0664 586 425 · 0608 800 854 · www.followmetravel.ma
  </div>
</div>`;
    const out = unwrapLegacyCard(seed)!;
    expect(out).toMatch(/^<h1 [^>]*>Merci, votre paiement est enregistré<\/h1>/);
    expect(out).toContain("{{reservation_paid}} DH");
    expect(out).toContain('<p style="margin:24px 0"><a href="{{client_space_url}}"');
    expect(out).not.toMatch(/Follow Me Travel|followmetravel|overflow:hidden/i);
  });

  it("laisse tel quel un HTML qui n'a pas cette structure", () => {
    expect(unwrapLegacyCard("<p>Simple</p>")).toBeNull();
    expect(unwrapLegacyCard('<div style="border-radius:12px;overflow:hidden"><p>refait à la main</p></div>')).toBeNull();
  });
});

describe("ancien nom dans les modèles enregistrés", () => {
  it("remplace le nom, les adresses et le site ; ne renvoie que les champs modifiés", () => {
    const out = rebrandTemplateFields({
      subject: "Votre voyage avec Follow Me Travel",
      fromName: "FOLLOW ME TRAVEL",
      replyTo: "admin@followmetravel.ma",
      html: "<p>Écrivez à info@followmetravel.ma ou visitez https://www.followmetravel.ma</p>",
      preheader: "Rien à changer",
      name: "Follow Me Travel (nom interne)",
    });
    expect(out).toEqual({
      subject: "Votre voyage avec Asfari Voyage",
      fromName: "Asfari Voyage",
      replyTo: "contact@asfari.ma",
      html: "<p>Écrivez à contact@asfari.ma ou visitez https://www.asfari.ma</p>",
    });
    expect(rebrandTemplateFields({ subject: "Asfari Voyage", html: "<p>ok</p>" })).toBeNull();
  });
});
