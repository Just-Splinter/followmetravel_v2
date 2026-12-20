// Dossier d'une pré-réservation, côté équipe (docs/parcours-reservation.md §9) :
// étape, compte à rebours, motif d'annulation, et actions — valider et envoyer
// l'offre, proposer une alternative, refuser, enregistrer le paiement, valider
// ou refuser le reçu, renvoyer un message.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import db, { Collections } from "../../services/database";
import { useAgency } from "../../services/useAgency";
import { declinePrereservation, rejectPaymentProof, resendBookingEmail, sendOffer } from "../../services/booking";
import {
  CANCEL_REASON_LABELS,
  STEP_LABELS,
  asObject,
  countdownParts,
  formatCountdown,
  formatDeadline,
  isPrereservationFlow,
  needsList,
  offerDefaults,
  paymentProofsOf,
  resendTriggers,
  reviewOverdue,
  stepDeadline,
} from "../../services/bookingLogic";
import { EMAIL_TRIGGERS } from "../../services/emailSettings";

const triggerLabel = (key) => EMAIL_TRIGGERS.find((t) => t.key === key)?.label || key;
const parseList = (v) => {
  if (Array.isArray(v)) return v;
  try {
    const o = JSON.parse(v);
    return Array.isArray(o) ? o : [];
  } catch {
    return [];
  }
};

function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** Fenêtre de saisie (même gabarit que les modales du dossier). */
function Dialog({ title, onClose, children, width = 520 }) {
  useEffect(() => {
    const h = (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [onClose]);
  return createPortal(
    <div className="res-modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="res-modal" role="dialog" aria-modal="true" aria-label={title} style={{ maxWidth: width }}>
        <div className="res-modal-header">
          <span className="res-modal-title">{title}</span>
          <button type="button" className="res-modal-close" onClick={onClose} aria-label="Fermer"><X size={18} /></button>
        </div>
        <div className="res-modal-body">{children}</div>
      </div>
    </div>,
    document.body
  );
}

/** Compte à rebours de l'étape (offre ou acompte). */
export function StepCountdown({ iso, compact = false }) {
  const now = useNow();
  const parts = countdownParts(iso, now);
  if (!parts) return null;
  const left = parts.expired ? "délai dépassé" : `reste ${formatCountdown(parts)}`;
  const color = parts.expired ? "#64748b" : parts.urgent ? "#b91c1c" : "#92400e";
  if (compact) return <span role="timer" style={{ color, fontSize: 11.5, fontWeight: 600 }} title={formatDeadline(iso)}>{left}</span>;
  return (
    <span role="timer" aria-live="polite" style={{ color, fontWeight: 600 }}>
      {formatDeadline(iso)} · {left}
    </span>
  );
}

/** Badge d'étape (liste et en-tête du dossier). */
export function StepBadge({ res }) {
  if (!res) return null;
  const cancel = asObject(res.cancellation);
  if (res.status === "cancelled" && CANCEL_REASON_LABELS[cancel?.reason]) {
    return <span className="res-step-badge is-bad">{CANCEL_REASON_LABELS[cancel.reason]}</span>;
  }
  if (res.status !== "pending" || !STEP_LABELS[res.bookingStep]) return null;
  return <span className={`res-step-badge is-${res.bookingStep}`}>{STEP_LABELS[res.bookingStep]}</span>;
}

/** Hôtels du voyage (formules) pour une alternative : [{ hotelId, name, label }]. */
function packageHotels(pkgDoc) {
  let data = pkgDoc?.data;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      data = null;
    }
  }
  const out = [];
  for (const cat of data?.hotelCategories || []) {
    for (const h of cat.hotels || []) if (h.hotelId) out.push({ hotelId: String(h.hotelId), name: h.name || "", label: `${h.name || "Hôtel"}${cat.label ? ` — ${cat.label}` : ""}` });
  }
  return out;
}

// datetime-local (heure du Maroc, UTC+0 depuis le 20/09/2026) → ISO avec fuseau.
const localToIso = (v) => (v ? `${v}:00+00:00` : "");

function OfferDialog({ res, pkgDoc, alternative, onClose, onDone, notify }) {
  const agency = useAgency();
  const defaults = offerDefaults(agency);
  const requested = parseList(res.hotels)[0] || {};
  const hotels = packageHotels(pkgDoc);
  const [form, setForm] = useState(() => ({
    acceptHours: defaults.acceptHours,
    payHours: defaults.payHours,
    supplierOptionUntil: "",
    note: "",
    hotelId: requested.hotelId || "",
    // Chambre familiale sur devis : le prix est à saisir (le total estimé ne compte que les options).
    total: res.familyRoom === true ? 0 : Number(res.totalEstimate) || 0,
    rooms: (requested.rooms || []).map((r) => ({ type: r.type, qty: r.qty })),
  }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const priceNeeded = res.familyRoom === true && !alternative;
  const setRoom = (i, k, v) => set("rooms", form.rooms.map((r, n) => (n === i ? { ...r, [k]: v } : r)));
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await sendOffer(res.$id, {
        acceptHours: form.acceptHours,
        payHours: form.payHours,
        supplierOptionUntil: localToIso(form.supplierOptionUntil),
        note: form.note,
        ...(alternative ? { rooms: form.rooms, hotelId: form.hotelId !== requested.hotelId ? form.hotelId : undefined, total: form.total } : {}),
        ...(priceNeeded ? { total: form.total } : {}),
      });
      notify(alternative ? "Alternative envoyée au client" : "Offre envoyée au client");
      onDone();
    } catch (e2) {
      setErr(e2?.message || "Envoi impossible.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={alternative ? "Proposer une alternative" : "Valider et envoyer l'offre"} onClose={onClose} width={alternative ? 620 : 520}>
      <form onSubmit={submit}>
        <p className="res-modal-message" style={{ marginTop: 0 }}>
          {alternative
            ? "Modifiez les chambres, l'hôtel ou le prix : le client verra ce qui change par rapport à sa demande."
            : priceNeeded
              ? "Chambre familiale demandée : indiquez le prix que vous proposez. Le client reçoit la fiche, les conditions et le bouton « Accepter »."
              : "L'offre reprend la demande du client. Il reçoit la fiche, les conditions et le bouton « Accepter »."}
          {" "}Délais comptés en heures d'ouverture de l'agence.
        </p>
        {alternative && (
          <>
            {hotels.length > 0 && (
              <div className="res-field">
                <label className="res-label" htmlFor="of-hotel">Hôtel</label>
                <select id="of-hotel" className="res-input" value={form.hotelId} onChange={(e) => set("hotelId", e.target.value)}>
                  {!hotels.some((h) => h.hotelId === form.hotelId) && <option value={form.hotelId}>{requested.name || "Hôtel demandé"}</option>}
                  {hotels.map((h) => <option key={h.hotelId} value={h.hotelId}>{h.label}</option>)}
                </select>
              </div>
            )}
            <div className="res-field">
              <span className="res-label">Chambres</span>
              {form.rooms.map((r, i) => (
                <div key={i} className="res-field-row" style={{ alignItems: "center" }}>
                  <input className="res-input" aria-label={`Type de la chambre ${i + 1}`} value={r.type} onChange={(e) => setRoom(i, "type", e.target.value)} placeholder="Double, Triple…" />
                  <input className="res-input" aria-label={`Nombre de chambres ${r.type || i + 1}`} type="number" min="0" value={r.qty} onChange={(e) => setRoom(i, "qty", Number(e.target.value))} style={{ maxWidth: 90 }} />
                  <button type="button" className="res-btn small ghost" onClick={() => set("rooms", form.rooms.filter((_, n) => n !== i))} aria-label={`Retirer la chambre ${i + 1}`}>Retirer</button>
                </div>
              ))}
              <button type="button" className="res-link-btn" onClick={() => set("rooms", [...form.rooms, { type: "", qty: 1 }])}>Ajouter une chambre</button>
            </div>
            <div className="res-field">
              <label className="res-label" htmlFor="of-total">Prix total proposé (DH)</label>
              <input id="of-total" className="res-input" type="number" min="0" step="100" value={form.total} onChange={(e) => set("total", Number(e.target.value))} />
            </div>
          </>
        )}
        {priceNeeded && (
          <div className="res-field">
            <label className="res-label" htmlFor="of-total-family">Prix total de l'offre (DH)</label>
            <input id="of-total-family" className="res-input" type="number" min="0" step="100" required value={form.total || ""} onChange={(e) => set("total", Number(e.target.value))} />
            <span className="res-help">Chambre familiale et options comprises{Number(res.totalEstimate) > 0 ? ` (options déjà choisies : ${Number(res.totalEstimate).toLocaleString("fr-FR")} DH)` : ""}.</span>
          </div>
        )}
        <div className="res-field-row">
          <div className="res-field">
            <label className="res-label" htmlFor="of-accept">Délai d'acceptation (h)</label>
            <input id="of-accept" className="res-input" type="number" min="1" value={form.acceptHours} onChange={(e) => set("acceptHours", Number(e.target.value))} />
          </div>
          <div className="res-field">
            <label className="res-label" htmlFor="of-pay">Délai de paiement (h)</label>
            <input id="of-pay" className="res-input" type="number" min="1" value={form.payHours} onChange={(e) => set("payHours", Number(e.target.value))} />
          </div>
        </div>
        <div className="res-field">
          <label className="res-label" htmlFor="of-supplier">Option fournisseur jusqu'au (facultatif)</label>
          <input id="of-supplier" className="res-input" type="datetime-local" value={form.supplierOptionUntil} onChange={(e) => set("supplierOptionUntil", e.target.value)} />
          <span className="res-help">Échéance tenue par l'hôtel ou la compagnie : la plus proche des deux s'applique.</span>
        </div>
        <div className="res-field">
          <label className="res-label" htmlFor="of-note">Note au client (facultatif)</label>
          <textarea id="of-note" className="res-input" rows={3} value={form.note} onChange={(e) => set("note", e.target.value)} />
        </div>
        {err && <p className="res-error" role="alert">{err}</p>}
        <div className="res-modal-actions">
          <button type="button" className="res-btn ghost" onClick={onClose} disabled={busy}>Annuler</button>
          <button type="submit" className="res-btn primary" disabled={busy || (priceNeeded && !(form.total > 0)) || (alternative && (!form.rooms.some((r) => r.type && r.qty > 0) || !(form.total > 0)))}>
            {busy ? "Envoi…" : alternative ? "Envoyer l'alternative" : "Envoyer l'offre"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function ReasonDialog({ title, help, confirmLabel, withHours, onClose, onSubmit }) {
  const agency = useAgency();
  const [reason, setReason] = useState("");
  const [hours, setHours] = useState(() => offerDefaults(agency).payHours);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await onSubmit({ reason, payHours: withHours ? hours : undefined });
    } catch (e2) {
      setErr(e2?.message || "Action impossible.");
      setBusy(false);
    }
  };
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={submit}>
        {help && <p className="res-modal-message" style={{ marginTop: 0 }}>{help}</p>}
        <div className="res-field">
          <label className="res-label" htmlFor="rd-reason">Motif (envoyé au client)</label>
          <textarea id="rd-reason" className="res-input" rows={3} required value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        {withHours && (
          <div className="res-field">
            <label className="res-label" htmlFor="rd-hours">Nouveau délai de paiement (h d'ouverture)</label>
            <input id="rd-hours" className="res-input" type="number" min="1" value={hours} onChange={(e) => setHours(Number(e.target.value))} />
          </div>
        )}
        {err && <p className="res-error" role="alert">{err}</p>}
        <div className="res-modal-actions">
          <button type="button" className="res-btn ghost" onClick={onClose} disabled={busy}>Annuler</button>
          <button type="submit" className="res-btn danger" disabled={busy || !reason.trim()}>{busy ? "En cours…" : confirmLabel}</button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Bloc en tête du dossier pour les pré-réservations. `onUpdated(doc)` reçoit
 * le dossier relu après une action ; `onRecordPayment()` ouvre le formulaire
 * de paiement existant.
 */
export default function BookingStepPanel({ res, pkgDoc, onUpdated, onRecordPayment, notify }) {
  const agency = useAgency();
  const now = useNow(60_000);
  const [dialog, setDialog] = useState(null); // offer | alternative | decline | proof:<id>
  const [resendKey, setResendKey] = useState("");
  const [resending, setResending] = useState(false);
  if (!res || !isPrereservationFlow(res)) return null;

  const cancel = asObject(res.cancellation);
  const offer = asObject(res.offer);
  const deadline = stepDeadline(res);
  const proofs = paymentProofsOf(res).filter((p) => (p.status || "pending") === "pending");
  const triggers = resendTriggers(res);
  const trigger = triggers.includes(resendKey) ? resendKey : triggers[0] || "";
  const alertHours = Number(agency.reviewAlertHours) > 0 ? Number(agency.reviewAlertHours) : 2;
  const ageMin = Math.max(0, Math.round((now - Date.parse(res.$createdAt)) / 60000));
  const reviewLate = res.status === "pending" && res.bookingStep === "review" && reviewOverdue(res, ageMin, alertHours, now);

  const refresh = async () => {
    setDialog(null);
    try {
      onUpdated(await db.get(Collections.RESERVATIONS, res.$id));
    } catch {
      /* la liste se mettra à jour au prochain chargement */
    }
  };
  const resend = async () => {
    if (!trigger) return;
    setResending(true);
    try {
      await resendBookingEmail(res.$id, trigger);
      notify(`« ${triggerLabel(trigger)} » renvoyé`);
    } catch (e) {
      notify(e?.message || "Renvoi impossible", "error");
    } finally {
      setResending(false);
    }
  };

  return (
    <section className="res-block res-booking-step" aria-label="Pré-réservation">
      <div className="res-block-head">
        <h3 className="res-h3">Pré-réservation <StepBadge res={res} /></h3>
        {res.status === "pending" && res.bookingStep === "review" && (
          <span style={{ fontSize: 12.5, fontWeight: 600, color: reviewLate ? "#b91c1c" : "#64748b" }}>
            Reçue il y a {ageMin < 60 ? `${ageMin} min` : `${Math.floor(ageMin / 60)} h ${String(ageMin % 60).padStart(2, "0")}`}
            {reviewLate ? ` · au-delà du délai d'alerte (${alertHours} h d'ouverture)` : ""}
          </span>
        )}
      </div>

      {reviewLate && (
        <p className="res-review-late" role="status" style={{ margin: "6px 0 10px", padding: "10px 12px", borderRadius: 8, fontSize: 13.5, lineHeight: 1.45, background: "var(--adm-danger-bg, #fef2f2)", border: "1px solid var(--adm-danger-line, #fecaca)", color: "var(--adm-danger-fg, #b91c1c)" }}>
          <b>Délai d'étude dépassé.</b> Cette demande bloque {Number(res.totalPax) || 0} place{Number(res.totalPax) > 1 ? "s" : ""}
          {res.travelStart || res.dateFrom ? ` sur le départ du ${res.travelStart ? new Date(`${res.travelStart}T00:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "long" }) : res.dateFrom}` : ""}.
          {" "}Rien n'est libéré automatiquement : envoyez l'offre, ou refusez la demande pour libérer les places.
        </p>
      )}

      {res.familyRoom === true && res.bookingStep === "review" && (
        <p className="res-help"><b>Chambre familiale demandée — prix à chiffrer.</b> Mettez le prix dans l'offre (ou proposez une alternative en chambres à prix fixe).</p>
      )}
      {(needsList(res.needs).length > 0 || String(res.notes || "").trim()) && (
        <div className="res-client-request" style={{ margin: "4px 0 10px", fontSize: 13.5 }}>
          {needsList(res.needs).length > 0 && (
            <p style={{ margin: "0 0 6px", display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
              <b>Besoins de la famille :</b>
              {needsList(res.needs).map((n) => (
                <span key={n.key} className="res-step-badge is-review">{n.label}</span>
              ))}
            </p>
          )}
          {String(res.notes || "").trim() && (
            <p style={{ margin: 0, whiteSpace: "pre-wrap" }}><b>Précision du client :</b> {String(res.notes).trim()}</p>
          )}
        </div>
      )}

      {deadline && (
        <p style={{ margin: "4px 0 10px", fontSize: 13.5 }}>
          {res.bookingStep === "offer" ? "Acceptation attendue avant le " : "Acompte attendu avant le "}
          <StepCountdown iso={deadline} />
        </p>
      )}
      {offer?.version > 1 && <p className="res-help">Alternative envoyée (version {offer.version}).</p>}
      {res.status === "cancelled" && cancel && (
        <p style={{ margin: "4px 0 10px", fontSize: 13.5 }}>
          <b>{CANCEL_REASON_LABELS[cancel.reason] || "Annulée"}</b>
          {cancel.note || cancel.message ? ` — ${cancel.note || cancel.message}` : ""}
        </p>
      )}

      {proofs.length > 0 && (
        <div style={{ display: "grid", gap: 8, margin: "8px 0 12px" }}>
          {proofs.map((p, i) => (
            <div key={p.id || i} className="res-proof">
              <span>
                <b>Reçu déposé par le client</b>
                {p.amount ? ` · ${Number(p.amount).toLocaleString("fr-FR")} DH` : ""}
                {p.method ? ` · ${p.method}` : ""}
                {p.uploadedAt ? ` · ${new Date(p.uploadedAt).toLocaleString("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}` : ""}
                {p.url && <> · <a href={p.url} target="_blank" rel="noreferrer">Voir le reçu</a></>}
              </span>
              <span style={{ display: "flex", gap: 6 }}>
                <button type="button" className="res-btn small primary" onClick={onRecordPayment} title="Enregistrez le paiement : l'acompte atteint confirme le dossier">Valider le reçu</button>
                <button type="button" className="res-btn small danger" onClick={() => setDialog(`proof:${p.id}`)}>Refuser le reçu</button>
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="res-booking-actions">
        {res.status === "pending" && res.bookingStep === "review" && (
          <>
            <button type="button" className="res-btn small primary" onClick={() => setDialog("offer")}>Valider et envoyer l'offre</button>
            <button type="button" className="res-btn small" onClick={() => setDialog("alternative")}>Proposer une alternative</button>
            <button type="button" className="res-btn small danger" onClick={() => setDialog("decline")}>{reviewLate ? "Refuser et libérer les places" : "Refuser"}</button>
          </>
        )}
        {res.status === "pending" && (res.bookingStep === "payment" || res.bookingStep === "payment_review") && (
          <button type="button" className="res-btn small primary" onClick={onRecordPayment}>Enregistrer le paiement</button>
        )}
        {triggers.length > 0 && (
          <span className="res-resend">
            {triggers.length > 1 && (
              <select className="res-input" aria-label="Message à renvoyer" value={trigger} onChange={(e) => setResendKey(e.target.value)} style={{ height: 32, width: "auto" }}>
                {triggers.map((k) => <option key={k} value={k}>{triggerLabel(k)}</option>)}
              </select>
            )}
            <button type="button" className="res-btn small ghost" onClick={resend} disabled={resending}>
              {resending ? "Envoi…" : triggers.length > 1 ? "Renvoyer" : `Renvoyer « ${triggerLabel(trigger)} »`}
            </button>
          </span>
        )}
      </div>

      {(dialog === "offer" || dialog === "alternative") && (
        <OfferDialog res={res} pkgDoc={pkgDoc} alternative={dialog === "alternative"} onClose={() => setDialog(null)} onDone={refresh} notify={notify} />
      )}
      {dialog === "decline" && (
        <ReasonDialog
          title="Refuser la pré-réservation"
          help="Le dossier est annulé (motif « refusée par l'agence »), les chambres sont libérées et le client est prévenu."
          confirmLabel="Refuser"
          onClose={() => setDialog(null)}
          onSubmit={async ({ reason }) => {
            await declinePrereservation(res.$id, reason);
            notify("Pré-réservation refusée");
            await refresh();
          }}
        />
      )}
      {dialog?.startsWith("proof:") && (
        <ReasonDialog
          title="Refuser le reçu"
          help="Le dossier revient en attente d'acompte avec un nouveau délai ; le client est prévenu avec le motif."
          confirmLabel="Refuser le reçu"
          withHours
          onClose={() => setDialog(null)}
          onSubmit={async ({ reason, payHours }) => {
            await rejectPaymentProof(res.$id, dialog.slice(6), { reason, payHours });
            notify("Reçu refusé, client prévenu");
            await refresh();
          }}
        />
      )}
    </section>
  );
}
