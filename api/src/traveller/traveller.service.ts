import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { createHash } from "node:crypto";
import { AgencyService } from "../agency/agency";
import { AuditService } from "../audit/audit.service";
import { clientDocumentTypes } from "../booking/dossier";
import type { Caller } from "../collections/policies";
import { ApiError, badRequest, notFound } from "../common/errors";
import { uniqueId } from "../common/ids";
import { CONFIG, type Config } from "../config";
import { DbService } from "../db/db.service";
import { EmailsService } from "../mail/emails.service";
import { participantsOf } from "../mobile/dossiers.core";
import { DOCUMENT_LABELS, PdfService, type DocumentType } from "../pdf/pdf.service";
import { PushService } from "../push/push.service";
import { parseJSON } from "../reservations/pricing";
import { verifyRecaptcha } from "../reservations/recaptcha";
import {
  cleanEmergency, isReservationId, isStale, passToken, passUrl, programDays, summarizeReports, tripPhase, validPassToken,
  validateAlert, validateCountry, validateReport, type ReportRow,
} from "./traveller.core";

/** Documents utiles en voyage, montrés dans le Pass (rien de financier : le lien peut être partagé). */
export const PASS_DOCUMENTS: readonly DocumentType[] = ["programme", "voucher", "contrat", "cgv"];
const REPORTS_PER_HOUR = 5;

interface CountryRow {
  code: string;
  slug: string;
  name: Record<string, string>;
  region: string;
  entry_status: string;
  max_stay_days: number | null;
  requirements: Record<string, string>[];
  notes: Record<string, string>;
  summary: Record<string, string>;
  cities: string[];
  source_url: string;
  hero_image: string;
  hero_credit: string;
  from_price_mad: number | null;
  published: boolean;
  verified_at: Date | null;
  verified_by: string | null;
  updated_at: Date;
}

interface PassRow {
  reservation_id: string;
  active: boolean;
  advisor: string;
  emergency: { label: string; phone: string }[];
  activated_at: Date;
  activated_by: string | null;
}

interface AlertRow {
  id: string;
  level: string;
  title: string;
  body: string;
  created_by: string | null;
  created_at: Date;
  read_at: Date | null;
}

const COUNTRY_COLUMNS = `code, slug, name, region, entry_status, max_stay_days, requirements, notes, summary, cities, source_url,
  hero_image, hero_credit, from_price_mad, published, verified_at, verified_by, updated_at`;

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

@Injectable()
export class TravellerService {
  private readonly logger = new Logger("Traveller");

  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly agencies: AgencyService,
    @Inject(CONFIG) private readonly config: Config,
    @Optional() private readonly pdf?: PdfService,
    @Optional() private readonly push?: PushService,
    @Optional() private readonly emails?: EmailsService,
  ) {}

  /** Horloge injectable (tests). */
  now = () => new Date();

  private get secret() {
    return this.config.dossierLinkSecret;
  }

  private get siteUrl() {
    return this.config.traveller?.siteUrl ?? "https://www.followmetravel.ma";
  }

  /* ── Pays (public) ─────────────────────────────────────────────────── */

  private countryView(r: CountryRow, extra: Record<string, unknown> = {}) {
    return {
      code: r.code,
      slug: r.slug,
      name: r.name,
      region: r.region,
      entryStatus: r.entry_status,
      maxStayDays: r.max_stay_days,
      requirements: r.requirements,
      notes: r.notes,
      summary: r.summary,
      cities: r.cities,
      sourceUrl: r.source_url,
      heroImage: r.hero_image,
      heroCredit: r.hero_credit,
      fromPriceMad: r.from_price_mad,
      verifiedAt: iso(r.verified_at),
      stale: isStale(r.verified_at, this.now()),
      ...extra,
    };
  }

  private async approvedReports(codes: string[]) {
    if (!codes.length) return new Map<string, ReportRow[]>();
    const { rows } = await this.db.query<ReportRow & { country_code: string }>(
      `SELECT country_code, kind, city, days, created_at FROM traveller_reports
        WHERE status = 'approved' AND country_code = ANY($1::text[]) AND created_at >= now() - interval '30 days'`,
      [codes],
    );
    const out = new Map<string, ReportRow[]>();
    for (const r of rows) out.set(r.country_code, [...(out.get(r.country_code) ?? []), r]);
    return out;
  }

  /** Contacts publics de l'agence (boutons « Écrire à un conseiller ») : rien d'interne. */
  private async contact() {
    const a = await this.agencies.get();
    return { name: a.tradeName, whatsapp: a.whatsapp, phones: a.phones, email: a.email };
  }

  async publicCountries() {
    const { rows } = await this.db.query<CountryRow>(`SELECT ${COUNTRY_COLUMNS} FROM traveller_countries WHERE published ORDER BY name->>'fr'`);
    const [reports, contact] = await Promise.all([this.approvedReports(rows.map((r) => r.code)), this.contact()]);
    const now = this.now();
    return { countries: rows.map((r) => this.countryView(r, { reports: summarizeReports(reports.get(r.code) ?? [], now) })), contact };
  }

  async publicCountry(slug: string) {
    const { rows } = await this.db.query<CountryRow>(`SELECT ${COUNTRY_COLUMNS} FROM traveller_countries WHERE published AND slug = $1`, [String(slug).slice(0, 60)]);
    const r = rows[0];
    if (!r) throw notFound("traveller_country_not_found", "Destination introuvable.");
    const reports = await this.approvedReports([r.code]);
    const { rows: recent } = await this.db.query<{ kind: string; city: string; days: number | null; text: string; lang: string; created_at: Date }>(
      `SELECT kind, city, days, text, lang, created_at FROM traveller_reports
        WHERE status = 'approved' AND country_code = $1 AND text <> '' ORDER BY created_at DESC LIMIT 6`,
      [r.code],
    );
    return {
      country: this.countryView(r, {
        reports: summarizeReports(reports.get(r.code) ?? [], this.now()),
        recentReports: recent.map((x) => ({ kind: x.kind, city: x.city, days: x.days, text: x.text, lang: x.lang, at: iso(x.created_at) })),
      }),
      contact: await this.contact(),
    };
  }

  /* ── Signalements (public) ─────────────────────────────────────────── */

  private ipHash(ip: string) {
    return createHash("sha256").update(`${this.secret}:${ip}`).digest("hex").slice(0, 32);
  }

  async createReport(body: Record<string, unknown>, ip: string) {
    await verifyRecaptcha(this.config, body.recaptchaToken);
    const checked = validateReport(body);
    if ("error" in checked) throw badRequest(checked.error);
    const input = checked.value;
    const { rows } = await this.db.query<{ code: string }>("SELECT code FROM traveller_countries WHERE published AND slug = $1", [input.countrySlug]);
    if (!rows[0]) throw notFound("traveller_country_not_found", "Destination introuvable.");
    const hash = this.ipHash(ip || "?");
    const { rows: recent } = await this.db.query<{ n: string }>(
      "SELECT count(*) AS n FROM traveller_reports WHERE ip_hash = $1 AND created_at >= now() - interval '1 hour'",
      [hash],
    );
    if (Number(recent[0]?.n ?? 0) >= REPORTS_PER_HOUR) throw new ApiError(429, "general_rate_limit_exceeded", "Trop de signalements envoyés. Réessayez plus tard.");
    const id = uniqueId();
    await this.db.query(
      `INSERT INTO traveller_reports (id, country_code, kind, city, days, text, lang, ip_hash) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, rows[0].code, input.kind, input.city, input.days, input.text, input.lang, hash],
    );
    return { id, status: "pending" };
  }

  /* ── Pays et signalements (équipe) ─────────────────────────────────── */

  async adminCountries() {
    const { rows } = await this.db.query<CountryRow & { pending: string }>(
      `SELECT ${COUNTRY_COLUMNS.split(",").map((c) => `c.${c.trim()}`).join(", ")},
              (SELECT count(*) FROM traveller_reports r WHERE r.country_code = c.code AND r.status = 'pending') AS pending
         FROM traveller_countries c ORDER BY c.name->>'fr'`,
    );
    return { countries: rows.map((r) => this.countryView(r, { published: r.published, verifiedBy: r.verified_by, updatedAt: iso(r.updated_at), pendingReports: Number(r.pending) })) };
  }

  async saveCountry(code: string, body: Record<string, unknown>, caller: Caller) {
    const checked = validateCountry(code, body);
    if ("error" in checked) throw badRequest(checked.error);
    const c = checked.value;
    const clash = await this.db.query<{ code: string }>("SELECT code FROM traveller_countries WHERE slug = $1 AND code <> $2", [c.slug, c.code]);
    if (clash.rows[0]) throw badRequest(`L'adresse « ${c.slug} » est déjà prise par un autre pays.`);
    const json = JSON.stringify;
    const { rows } = await this.db.query<CountryRow>(
      `INSERT INTO traveller_countries (code, slug, name, region, entry_status, max_stay_days, requirements, notes, summary, cities, source_url, hero_image, hero_credit, from_price_mad)
       VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10::jsonb, $11, $12, $13, $14)
       ON CONFLICT (code) DO UPDATE SET slug = EXCLUDED.slug, name = EXCLUDED.name, region = EXCLUDED.region,
         entry_status = EXCLUDED.entry_status, max_stay_days = EXCLUDED.max_stay_days, requirements = EXCLUDED.requirements,
         notes = EXCLUDED.notes, summary = EXCLUDED.summary, cities = EXCLUDED.cities, source_url = EXCLUDED.source_url,
         hero_image = EXCLUDED.hero_image, hero_credit = EXCLUDED.hero_credit, from_price_mad = EXCLUDED.from_price_mad, updated_at = now()
       RETURNING ${COUNTRY_COLUMNS}`,
      [c.code, c.slug, json(c.name), c.region, c.entryStatus, c.maxStayDays, json(c.requirements), json(c.notes), json(c.summary), json(c.cities), c.sourceUrl, c.heroImage, c.heroCredit, c.fromPriceMad],
    );
    await this.audit.record({ caller, collection: "traveller_countries", documentId: c.code, action: "update", changes: c, message: `Pays ${c.name.fr} enregistré (Follow Me Traveller)` });
    return { country: this.countryView(rows[0], { published: rows[0].published }) };
  }

  /** Publier exige une règle vérifiée au moins une fois et un statut connu : on n'affiche jamais une règle non contrôlée. */
  async setPublished(code: string, published: boolean, caller: Caller) {
    const row = await this.countryRow(code);
    if (published && (!row.verified_at || row.entry_status === "unknown")) {
      throw badRequest("Avant de publier : renseignez le statut d'entrée et marquez la règle comme vérifiée.");
    }
    await this.db.query("UPDATE traveller_countries SET published = $2, updated_at = now() WHERE code = $1", [row.code, published]);
    await this.audit.record({ caller, collection: "traveller_countries", documentId: row.code, action: "update", changes: { published }, message: `${row.name.fr ?? row.code} ${published ? "publié" : "retiré"} (Follow Me Traveller)` });
    return { code: row.code, published };
  }

  async verify(code: string, caller: Caller) {
    const row = await this.countryRow(code);
    if (row.entry_status === "unknown") throw badRequest("Choisissez d'abord le statut d'entrée vérifié.");
    const by = caller.name || caller.id;
    const { rows } = await this.db.query<CountryRow>(
      `UPDATE traveller_countries SET verified_at = now(), verified_by = $2, updated_at = now() WHERE code = $1 RETURNING ${COUNTRY_COLUMNS}`,
      [row.code, by],
    );
    await this.audit.record({ caller, collection: "traveller_countries", documentId: row.code, action: "update", message: `Règle d'entrée de ${row.name.fr ?? row.code} vérifiée` });
    return { country: this.countryView(rows[0], { published: rows[0].published }) };
  }

  async deleteCountry(code: string, caller: Caller) {
    const row = await this.countryRow(code);
    await this.db.query("DELETE FROM traveller_countries WHERE code = $1", [row.code]);
    await this.audit.record({ caller, collection: "traveller_countries", documentId: row.code, action: "delete", message: `Pays ${row.name.fr ?? row.code} supprimé (Follow Me Traveller)` });
    return { deleted: row.code };
  }

  private async countryRow(code: string) {
    const { rows } = await this.db.query<CountryRow>(`SELECT ${COUNTRY_COLUMNS} FROM traveller_countries WHERE code = $1`, [String(code).toUpperCase().slice(0, 2)]);
    if (!rows[0]) throw notFound("traveller_country_not_found", "Pays introuvable.");
    return rows[0];
  }

  async reports(status: string) {
    const s = ["pending", "approved", "rejected"].includes(status) ? status : "pending";
    const { rows } = await this.db.query<{ id: string; country_code: string; name: Record<string, string>; kind: string; city: string; days: number | null; text: string; lang: string; status: string; created_at: Date; moderated_by: string | null }>(
      `SELECT r.id, r.country_code, c.name, r.kind, r.city, r.days, r.text, r.lang, r.status, r.created_at, r.moderated_by
         FROM traveller_reports r JOIN traveller_countries c ON c.code = r.country_code
        WHERE r.status = $1 ORDER BY r.created_at DESC LIMIT 200`,
      [s],
    );
    return { reports: rows.map((r) => ({ id: r.id, country: r.country_code, countryName: r.name, kind: r.kind, city: r.city, days: r.days, text: r.text, lang: r.lang, status: r.status, at: iso(r.created_at), moderatedBy: r.moderated_by })) };
  }

  async moderate(id: string, status: unknown, caller: Caller) {
    if (status !== "approved" && status !== "rejected") throw badRequest("Décision attendue : approved ou rejected.");
    const { rows } = await this.db.query<{ id: string; country_code: string }>(
      "UPDATE traveller_reports SET status = $2, moderated_by = $3, moderated_at = now() WHERE id = $1 RETURNING id, country_code",
      [String(id).slice(0, 40), status, caller.name || caller.id],
    );
    if (!rows[0]) throw notFound("traveller_report_not_found", "Signalement introuvable.");
    await this.audit.record({ caller, collection: "traveller_reports", documentId: rows[0].id, action: "update", changes: { status }, message: `Signalement ${status === "approved" ? "approuvé" : "rejeté"} (${rows[0].country_code})` });
    return { id: rows[0].id, status };
  }

  /* ── Follow Me Pass ────────────────────────────────────────────────── */

  private async reservation(id: string) {
    if (!isReservationId(id)) return null;
    const { rows } = await this.db.query<{ id: string; data: Record<string, unknown>; created_at: Date }>(
      "SELECT id, data, created_at FROM documents WHERE collection = 'reservations' AND id = $1",
      [id],
    );
    return rows[0] ?? null;
  }

  private async passRow(id: string) {
    const { rows } = await this.db.query<PassRow>("SELECT reservation_id, active, advisor, emergency, activated_at, activated_by FROM traveller_passes WHERE reservation_id = $1", [id]);
    return rows[0] ?? null;
  }

  private async alerts(id: string) {
    const { rows } = await this.db.query<AlertRow>(
      "SELECT id, level, title, body, created_by, created_at, read_at FROM traveller_pass_alerts WHERE reservation_id = $1 ORDER BY created_at DESC LIMIT 50",
      [id],
    );
    return rows.map((a) => ({ id: a.id, level: a.level, title: a.title, body: a.body, createdBy: a.created_by, at: iso(a.created_at), read: !!a.read_at }));
  }

  /** Le Pass n'existe pour le client que si le jeton est bon ET le Pass actif : sinon 404, sans dire lequel. */
  private async openPass(id: string, token: unknown) {
    const missing = notFound("traveller_pass_not_found", "Pass introuvable ou désactivé.");
    if (!validPassToken(id, token, this.secret)) throw missing;
    const [pass, row] = await Promise.all([this.passRow(id), this.reservation(id)]);
    if (!pass?.active || !row || row.data.status === "cancelled") throw missing;
    return { pass, row };
  }

  private async packageOf(packageId: unknown) {
    if (typeof packageId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(packageId)) return null;
    const { rows } = await this.db.query<{ data: Record<string, unknown> }>("SELECT data FROM documents WHERE collection = 'products' AND id = $1", [packageId]);
    if (!rows[0]) return null;
    return { row: rows[0].data, blob: parseJSON<Record<string, unknown>>(rows[0].data.data, {}) ?? {} };
  }

  async pass(id: string, token: unknown) {
    const { pass, row } = await this.openPass(id, token);
    const d = row.data;
    const [agency, pkg, alerts] = await Promise.all([this.agencies.get(), this.packageOf(d.packageId), this.alerts(id)]);
    const t = passToken(id, this.secret);
    const base = `${this.config.apiPublicUrl}/v1/traveller/pass/${encodeURIComponent(id)}`;
    const types = clientDocumentTypes(d).filter((x) => PASS_DOCUMENTS.includes(x));
    const hotels = (parseJSON<Record<string, unknown>[]>(d.hotels, []) ?? []).map((h) => ({ name: String(h?.name ?? h?.hotelName ?? ""), city: String(h?.city ?? "") })).filter((h) => h.name);
    // Prénoms seulement : le lien du Pass peut être montré ou partagé sur place.
    const travelers = participantsOf(d).map((p) => String(p.fullName ?? "").trim().split(/\s+/)[0]).filter(Boolean);
    return {
      id,
      ref: d.ref ?? null,
      title: d.packageTitle ?? pkg?.row.title ?? "",
      kind: d.kind === "omra" ? "omra" : "trip",
      country: String(pkg?.row.country ?? d.country ?? ""),
      start: d.travelStart ?? null,
      end: d.travelEnd ?? null,
      phase: tripPhase(d.travelStart, d.travelEnd, this.now().toISOString().slice(0, 10)),
      pax: Number(d.totalPax) || travelers.length || null,
      travelers,
      hotels,
      itineraryTitle: String(pkg?.blob.itineraryTitle ?? ""),
      program: programDays(pkg?.blob.days),
      documents: types.map((type) => ({ type, label: DOCUMENT_LABELS[type], url: `${base}/documents/${type}?t=${t}` })),
      alerts,
      advisor: pass.advisor,
      emergency: pass.emergency,
      agency: { name: agency.tradeName, phones: agency.phones, whatsapp: agency.whatsapp, email: agency.email },
    };
  }

  async passDocument(id: string, type: string, token: unknown) {
    const { row } = await this.openPass(id, token);
    const t = type as DocumentType;
    if (!PASS_DOCUMENTS.includes(t) || !clientDocumentTypes(row.data).includes(t) || !this.pdf) throw notFound("document_not_found", "Document indisponible.");
    return this.pdf.render(t, id);
  }

  async readAlert(id: string, alertId: string, token: unknown) {
    await this.openPass(id, token);
    await this.db.query("UPDATE traveller_pass_alerts SET read_at = coalesce(read_at, now()) WHERE id = $1 AND reservation_id = $2", [String(alertId).slice(0, 40), id]);
    return { ok: true };
  }

  /* ── Follow Me Pass (équipe) ───────────────────────────────────────── */

  private async staffReservation(id: string) {
    const row = await this.reservation(id);
    if (!row) throw notFound("document_not_found", "Réservation introuvable.");
    return row;
  }

  async adminPass(id: string) {
    await this.staffReservation(id);
    const pass = await this.passRow(id);
    return {
      pass: pass ? { active: pass.active, advisor: pass.advisor, emergency: pass.emergency, activatedAt: iso(pass.activated_at), activatedBy: pass.activated_by } : null,
      url: pass ? passUrl(this.siteUrl, id, this.secret) : null,
      alerts: pass ? await this.alerts(id) : [],
    };
  }

  async savePass(id: string, body: Record<string, unknown>, caller: Caller) {
    const row = await this.staffReservation(id);
    const active = body.active !== false;
    const advisor = String(body.advisor ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
    const emergency = cleanEmergency(body.emergency);
    await this.db.query(
      `INSERT INTO traveller_passes (reservation_id, active, advisor, emergency, activated_by) VALUES ($1, $2, $3, $4::jsonb, $5)
       ON CONFLICT (reservation_id) DO UPDATE SET active = EXCLUDED.active, advisor = EXCLUDED.advisor, emergency = EXCLUDED.emergency, updated_at = now()`,
      [id, active, advisor, JSON.stringify(emergency), caller.name || caller.id],
    );
    await this.audit.record({ caller, collection: "reservations", documentId: id, action: "update", changes: { pass: { active, advisor, emergency } }, message: `Follow Me Pass ${active ? "activé" : "désactivé"} (${row.data.ref ?? id})` });
    return this.adminPass(id);
  }

  async addAlert(id: string, body: Record<string, unknown>, caller: Caller) {
    const row = await this.staffReservation(id);
    const pass = await this.passRow(id);
    if (!pass?.active) throw badRequest("Activez d'abord le Follow Me Pass sur ce dossier.");
    const checked = validateAlert(body);
    if ("error" in checked) throw badRequest(checked.error);
    const a = checked.value;
    const alertId = uniqueId();
    await this.db.query(
      "INSERT INTO traveller_pass_alerts (id, reservation_id, level, title, body, created_by) VALUES ($1, $2, $3, $4, $5, $6)",
      [alertId, id, a.level, a.title, a.body, caller.name || caller.id],
    );
    await this.audit.record({ caller, collection: "reservations", documentId: id, action: "update", changes: { passAlert: a }, message: `Alerte Follow Me Pass : ${a.title}` });
    const d = row.data;
    void this.push
      ?.notifyClient(typeof d.userId === "string" ? d.userId : null, "client_agency_message", { reservationId: id, packageTitle: String(d.packageTitle ?? ""), travelStart: String(d.travelStart ?? ""), dedupeKey: `pass-alert:${alertId}` })
      .catch((e: Error) => this.logger.warn(`push de l'alerte ${alertId} : ${e.message}`));
    let emailed = false;
    if (a.email && this.emails) {
      const link = passUrl(this.siteUrl, id, this.secret);
      try {
        await this.emails.sendClientMessage(id, caller, `Follow Me Pass · ${a.title}`, `${a.body ? `${a.body}\n\n` : ""}Votre Follow Me Pass : ${link}`);
        emailed = true;
      } catch (e) {
        this.logger.warn(`e-mail de l'alerte ${alertId} non envoyé : ${(e as Error).message}`);
      }
    }
    return { id: alertId, emailed, ...(await this.adminPass(id)) };
  }
}
