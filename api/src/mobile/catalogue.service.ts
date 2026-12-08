import { Inject, Injectable } from "@nestjs/common";
import { AuditService, diff } from "../audit/audit.service";
import type { Row } from "../collections/documents.service";
import type { Caller } from "../collections/policies";
import { badRequest, forbidden, notFound } from "../common/errors";
import { packagePath } from "../common/slug";
import { CONFIG, type Config } from "../config";
import { priceChange } from "../finance/bulk-price";
import { isPackageRow } from "../finance/finance.service";
import { reservationTravel } from "../finance/schedule";
import { isOmraData } from "../reservations/omra";
import { parseJSON, parsePrice } from "../reservations/pricing";
import { addDays, nextOccurrence } from "../reservations/travel-dates";
import { shortCode } from "../social/social.core";
import { DossiersService } from "./dossiers.service";
import { MobileRepo } from "./mobile.repo";
import { OpsRepo } from "./ops.repo";
import { isWithoutTariff } from "../reservations/tariffs";

const PUBLISHED = ["active", "published"];
const SOLD = ["pending", "confirmed", "paid", "completed"];
const SHARE_CHANNELS = ["whatsapp", "link", "story"] as const;

export interface CatalogueItem {
  id: string;
  title: string;
  kind: "package" | "omra";
  status: "published" | "draft";
  lastSeats: boolean;
  fromPrice: number;
  nextDeparture: { from: string; sold: number; capacity: number | null; closed: boolean } | null;
  views30d: number;
  sales30d: number;
}

/** Ligne du catalogue léger (pure : testée). */
export function catalogueItem(p: Row, reservations: Row[], today: string, views: Map<string, number>): CatalogueItem {
  const blob = parseJSON<Record<string, any>>(p.data.data, {});
  const omra = isOmraData(blob as unknown);
  const mine = reservations.filter((r) => r.data.packageId === p.id && SOLD.includes(String(r.data.status ?? "pending")));
  const soldAt = (start: string) => mine.filter((r) => reservationTravel(r.data, r.created_at)?.travelStart === start).reduce((s, r) => s + (Number(r.data.totalPax) || 0), 0);
  const deps: { from: string; capacity: number | null; closed: boolean }[] = omra
    ? (blob.departures ?? []).map((d: Record<string, unknown>) => ({ from: String(d.from ?? "").slice(0, 10), capacity: Number(d.capacity) > 0 ? Number(d.capacity) : null, closed: false }))
    : (blob.departureDates ?? []).map((d: Record<string, unknown>) => {
        const at = nextOccurrence(d.from, new Date(`${today}T00:00:00Z`));
        // Voyage à périodes : un départ sans tarif n'est pas en vente.
        return { from: at ? at.toISOString().slice(0, 10) : "", capacity: Number(d.capacity) > 0 ? Number(d.capacity) : null, closed: d.closed === true || isWithoutTariff(blob, d) };
      });
  const next = deps.filter((d) => d.from && d.from >= today).sort((a, b) => a.from.localeCompare(b.from))[0] ?? null;
  const omraPrices = omra ? (blob.formulas ?? []).filter((f: Record<string, unknown>) => f.closed !== true).flatMap((f: { prices?: Record<string, unknown> }) => Object.values(f.prices ?? {}).map(Number).filter((n) => n > 0)) : [];
  return {
    id: p.id,
    title: String(p.data.title ?? "") || String(blob.text?.fr?.title ?? blob.text?.ar?.title ?? "Omra"),
    kind: omra ? "omra" : "package",
    status: PUBLISHED.includes(String(p.data.status)) ? "published" : "draft",
    lastSeats: p.data.lastSeats === true,
    fromPrice: omra ? (omraPrices.length ? Math.min(...omraPrices) : 0) : Number(p.data.basePrice) || parsePrice(blob.basePrice),
    nextDeparture: next ? { from: next.from, sold: soldAt(next.from), capacity: next.capacity, closed: next.closed } : null,
    views30d: views.get(p.id) ?? 0,
    sales30d: mine.filter((r) => r.created_at.toISOString().slice(0, 10) >= addDays(today, -30)).length,
  };
}

/**
 * Catalogue léger de l'app (lot 3) : publier / dépublier, « dernières
 * places », prix (même calcul que la mise à jour en masse du dashboard),
 * partage par lien court suivi /go/<code> (clics comptés comme ceux des posts).
 */
@Injectable()
export class CatalogueService {
  now = () => Date.now();

  constructor(
    private readonly repo: MobileRepo,
    private readonly ops: OpsRepo,
    private readonly audit: AuditService,
    private readonly dossiers: DossiersService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  private today() {
    return new Date(this.now()).toISOString().slice(0, 10);
  }

  private get site() {
    return (this.config.seo?.siteUrl ?? "https://www.asfari.ma").replace(/\/$/, "");
  }

  private async product(id: string): Promise<Row> {
    const row = await this.repo.findRowOrNull("products", id);
    if (!row || (!isPackageRow(row) && !isOmraData(parseJSON(row.data.data, {})))) throw notFound("document_not_found", "Voyage introuvable.");
    return row;
  }

  async list(filter: unknown) {
    const today = this.today();
    const [products, reservations, views] = await Promise.all([this.repo.products(), this.repo.reservations(), this.ops.packageViews(new Date(Date.parse(`${addDays(today, -30)}T00:00:00Z`)).toISOString())]);
    const items = products.filter((p) => isPackageRow(p) || isOmraData(parseJSON(p.data.data, {}))).map((p) => catalogueItem(p, reservations, today, views));
    const keep = (i: CatalogueItem) => {
      if (filter === "published") return i.status === "published";
      if (filter === "draft") return i.status === "draft";
      if (filter === "lastSeats") return i.lastSeats;
      if (filter === "full") return !!i.nextDeparture && (i.nextDeparture.closed || (i.nextDeparture.capacity !== null && i.nextDeparture.sold >= i.nextDeparture.capacity));
      return true;
    };
    return items.filter(keep).sort((a, b) => (a.nextDeparture?.from ?? "9").localeCompare(b.nextDeparture?.from ?? "9") || a.title.localeCompare(b.title));
  }

  /** Admin : `{ status?, lastSeats? }` ; conseiller : `lastSeats` seulement. */
  async patch(id: string, caller: Caller, body: Record<string, unknown>) {
    const row = await this.product(id);
    const patch: Record<string, unknown> = {};
    if (body.status !== undefined) {
      if (!caller.isAdmin) throw forbidden("Publier ou dépublier : réservé au gérant.");
      if (body.status !== "published" && body.status !== "draft") throw badRequest("status : published ou draft.");
      // Les packages publiés du site ont le statut « active » ; les programmes Omra « published ».
      patch.status = body.status === "draft" ? "draft" : isOmraData(parseJSON(row.data.data, {})) ? "published" : "active";
    }
    if (body.lastSeats !== undefined) {
      if (typeof body.lastSeats !== "boolean") throw badRequest("lastSeats : booléen.");
      patch.lastSeats = body.lastSeats;
    }
    if (!Object.keys(patch).length) throw badRequest("Rien à modifier.");
    await this.repo.patch("products", id, patch);
    await this.audit.record({ caller, collection: "products", documentId: id, action: "update", changes: diff(row.data, patch), message: `Catalogue : ${String(row.data.title ?? id)} modifié depuis l'application mobile` });
    this.dossiers.invalidate();
    return catalogueItem({ ...row, data: { ...row.data, ...patch } }, await this.repo.reservations(), this.today(), new Map());
  }

  /** Admin : `{ newFromPrice? | percent? | amount?, confirm: true }` — prix « dès » et tarifs des chambres. */
  async price(id: string, caller: Caller, body: Record<string, unknown>) {
    const row = await this.product(id);
    if (isOmraData(parseJSON(row.data.data, {}))) throw badRequest("Omra : modifier le prix d'une formule (PATCH /v1/mobile/omra/:id/formulas/:formulaId).", "omra_price");
    if (body.confirm !== true) throw badRequest("Confirmation requise ({ confirm: true }).", "confirm_required");
    const before = Number(row.data.basePrice) || parsePrice(parseJSON<{ basePrice?: unknown }>(row.data.data, {}).basePrice);
    let percent = Number(body.percent) || 0;
    const amount = Number(body.amount) || 0;
    if (body.newFromPrice !== undefined) {
      const target = Number(body.newFromPrice);
      if (!(target > 0) || !(before > 0)) throw badRequest("newFromPrice : prix positif attendu (et prix actuel connu).");
      percent = ((target - before) / before) * 100;
    }
    if (!percent && !amount) throw badRequest("Indiquez newFromPrice, percent ou amount.");
    if (percent <= -100) throw badRequest("Pourcentage invalide.");
    const { patch, top, after } = priceChange(row.data, { percent, amount, roundTo: 10, apply: { base: true, rooms: true, departures: false } });
    await this.repo.patch("products", id, patch);
    await this.audit.record({ caller, collection: "products", documentId: id, action: "update", changes: { ...diff(row.data, top), prix: [before, after] }, message: `Prix modifié depuis l'application mobile : ${before} → ${after} DH (chambres au même %, réservations existantes inchangées)` });
    this.dossiers.invalidate();
    return { id, before, after };
  }

  /** Lien court suivi `/go/<code>` (même comptage que les liens des posts), texte et image à partager. */
  async share(id: string, caller: Caller, body: Record<string, unknown>) {
    const row = await this.product(id);
    const channel = SHARE_CHANNELS.includes(body?.channel as never) ? String(body.channel) : "link";
    const item = catalogueItem(row, await this.repo.reservations(), this.today(), new Map());
    const blob = parseJSON<Record<string, any>>(row.data.data, {});
    const page = isOmraData(blob) ? `/omra` : packagePath(id, item.title);
    const target = new URL(`${this.site}${page}`);
    if (typeof body?.departureFrom === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.departureFrom)) target.searchParams.set("date", body.departureFrom);
    target.searchParams.set("utm_source", "partage");
    target.searchParams.set("utm_medium", channel);
    target.searchParams.set("utm_campaign", `app-${id}`.slice(0, 40));
    let code = "";
    for (let attempt = 0; attempt < 5 && !code; attempt++) {
      const candidate = shortCode();
      if (await this.ops.insertShareLink({ code: candidate, packageId: id, channel, targetUrl: target.toString(), by: caller.id })) code = candidate;
    }
    if (!code) throw badRequest("Lien court indisponible, réessayez.");
    const url = `${this.site}/go/${code}`;
    const dep = item.nextDeparture ? ` · départ le ${item.nextDeparture.from.split("-").reverse().join("/")}` : "";
    await this.audit.record({ caller, collection: "products", documentId: id, action: "share", message: `Lien de partage ${channel} créé : /go/${code}` });
    return { code, url, text: `${item.title} — dès ${Math.round(item.fromPrice).toLocaleString("fr-FR").replace(/ | /g, " ")} DH${dep}\n${url}`, imageUrl: typeof blob.heroBg === "string" && blob.heroBg ? blob.heroBg : null };
  }

  async shareStats(code: string) {
    return { code, clicks: await this.ops.shareClicks(code) };
  }
}
