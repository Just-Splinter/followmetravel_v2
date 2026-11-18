import { Injectable, Optional } from "@nestjs/common";
import { isCswOpen } from "../chat/chat.core";
import { ChatService } from "../chat/chat.service";
import { EDITORS, hasRole, type Caller } from "../collections/policies";
import { badRequest, forbidden } from "../common/errors";
import { PushCampaignService } from "../push/push.campaigns";
import { SocialService } from "../social/social.service";
import { ChangesService } from "./changes.service";
import { MobileRepo } from "./mobile.repo";
import { TodayService } from "./overview.service";

export const APPROVAL_TABS = ["replies", "posts", "campaigns", "requests"] as const;
export type ApprovalTab = (typeof APPROVAL_TABS)[number];
export const APPROVAL_KINDS = ["reply", "post", "campaign", "request"] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

/** Onglets visibles selon le rôle (SPECS §2 : le conseiller ne valide que les réponses de l'assistant). */
export function tabsFor(caller: Caller): ApprovalTab[] {
  if (caller.isAdmin) return [...APPROVAL_TABS];
  if (hasRole(caller, EDITORS)) return ["replies"];
  return [];
}

/**
 * « À valider » : réponses de l'assistant (chat / WhatsApp), posts des
 * réseaux, campagnes push, demandes de remise ou d'annulation. Les décisions
 * passent par les services existants (mêmes contrôles que le dashboard).
 */
@Injectable()
export class ApprovalsService {
  now = () => Date.now();

  constructor(
    private readonly repo: MobileRepo,
    private readonly changes: ChangesService,
    @Optional() private readonly chat?: ChatService,
    @Optional() private readonly social?: SocialService,
    @Optional() private readonly campaigns?: PushCampaignService,
    @Optional() private readonly today?: TodayService,
  ) {}

  async list(caller: Caller, tabRaw: unknown) {
    const tabs = tabsFor(caller);
    if (!tabs.length) throw forbidden("Validations : gérant et conseillers.");
    const tab = (APPROVAL_TABS.includes(tabRaw as ApprovalTab) ? tabRaw : tabs[0]) as ApprovalTab;
    if (!tabs.includes(tab)) throw forbidden("Cet onglet est réservé au gérant.");
    const pending = await this.repo.pendingCounts();
    const counts = Object.fromEntries(tabs.map((t) => [t, pending[t]]));
    const now = new Date(this.now());
    let items: Record<string, unknown>[] = [];
    if (tab === "replies") {
      items = (await this.repo.pendingReplies()).map((r) => {
        const v = (r.validator ?? {}) as { ok?: boolean; issues?: unknown[] };
        return {
          kind: "reply", id: r.id, conversationId: r.conversation_id, channel: r.channel, contactName: r.contact_name || r.phone || (r.channel === "web" ? "Visiteur du site" : "Contact WhatsApp"),
          text: r.proposed_reply ?? "", intent: r.intent, blocked: r.decision === "blocked", pricesVerified: v.ok !== false, issues: v.issues ?? [],
          windowOpen: isCswOpen({ channel: r.channel, csw_expires_at: r.csw_expires_at }, now), assignedTo: r.assigned_to, reservationId: r.reservation_id, createdAt: r.created_at.toISOString(),
          // Message du client auquel l'assistant répond (contexte de la validation).
          incoming: r.incoming_text ? { text: r.incoming_text, channel: r.channel, at: r.incoming_at ? new Date(r.incoming_at).toISOString() : null } : null,
        };
      });
    } else if (tab === "posts") {
      items = (await this.repo.pendingPosts()).map((p) => ({ kind: "post", id: p.id, title: p.title, networks: p.networks ?? [], media: (p.media ?? []).slice(0, 4), scheduledAt: p.scheduled_at?.toISOString() ?? null, createdBy: p.created_by_name, createdAt: p.created_at.toISOString() }));
    } else if (tab === "campaigns") {
      items = (await this.repo.pendingCampaigns()).map((c) => ({ kind: "campaign", id: c.id, title: c.title, body: c.body, segment: c.segment, scheduledAt: c.scheduled_at?.toISOString() ?? null, createdBy: c.created_by_name, createdAt: c.created_at.toISOString() }));
    } else {
      items = (await this.repo.approvals("pending")).map((a) => ({ kind: "request", id: a.id, type: a.kind, reservationId: a.reservation_id, payload: a.payload, requestedBy: a.requested_by_name, createdAt: a.created_at.toISOString() }));
    }
    return { tab, tabs, counts, items };
  }

  /** `{ decision: "approve" | "reject" | "edit", text? }` */
  async decide(kindRaw: string, id: string, caller: Caller, body: Record<string, unknown>) {
    const kind = kindRaw as ApprovalKind;
    if (!APPROVAL_KINDS.includes(kind)) throw badRequest("Type de validation inconnu (reply, post, campaign, request).");
    const decision = body?.decision;
    if (decision !== "approve" && decision !== "reject" && decision !== "edit") throw badRequest("decision : approve, reject ou edit.");
    const text = typeof body?.text === "string" ? body.text : undefined;
    let result: unknown;
    if (kind === "reply") {
      if (!hasRole(caller, EDITORS)) throw forbidden("Réponses de l'assistant : gérant et conseillers.");
      if (!this.chat) throw badRequest("Messagerie indisponible.");
      if (decision === "edit" && !text?.trim()) throw badRequest("Texte modifié obligatoire.");
      result = decision === "reject" ? await this.chat.rejectSuggestion(id, caller, text) : await this.chat.approve(id, caller, decision === "edit" ? text : undefined);
    } else {
      if (!caller.isAdmin) throw forbidden("Validation réservée au gérant.");
      if (decision === "edit") throw badRequest("Modification : à faire dans le dashboard web (seules approve / reject ici).");
      if (kind === "post") {
        if (!this.social) throw badRequest("Module Réseaux indisponible.");
        result = decision === "approve" ? await this.social.approve(id, caller) : await this.social.reject(id, text, caller);
      } else if (kind === "campaign") {
        if (!this.campaigns) throw badRequest("Campagnes indisponibles.");
        result = decision === "approve" ? await this.campaigns.approve(id, {}, caller) : await this.campaigns.cancel(id, caller);
      } else {
        result = await this.changes.decide(id, caller, decision, text?.trim() || null);
      }
    }
    this.today?.invalidate();
    return { kind, id, decision, result };
  }
}
