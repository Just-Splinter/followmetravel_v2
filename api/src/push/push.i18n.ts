import { buildDigest, buildStaffNotification, scrub, type NotificationContent, type StaffEvent, type StaffEventPayload } from "./push.core";

/**
 * Notifications de l'équipe en arabe (appareils de l'app mobile réglés en
 * arabe) : mêmes règles que le français (aucune donnée personnelle), même lien.
 * Chiffres latins conservés (montants, références, dates).
 */
export type StaffLang = "fr" | "ar";
export const staffLangOf = (v: unknown): StaffLang => (String(v ?? "").toLowerCase().startsWith("ar") ? "ar" : "fr");

const clip = (v: unknown, n: number) => {
  const s = scrub(String(v ?? "")).replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;
};
const join = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" · ");
const date = (iso?: string | null) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split("-").reverse().slice(0, 2).join("/") : "");
const travelers = (n: number) => (n === 1 ? "مسافر واحد" : n === 2 ? "مسافران" : `${n} مسافرين`);
const INCIDENTS: Record<string, string> = { flight_delay: "تأخر الرحلة", baggage: "أمتعة", health: "صحة", hotel: "فندق", other: "أخرى" };

function arabic(event: StaffEvent, p: StaffEventPayload): { title: string; body: string } {
  const trip = clip(p.packageTitle, 60) || "رحلة";
  const pax = Number(p.pax) > 0 ? travelers(Number(p.pax)) : "";
  const dossier = p.ref ? `ملف ${clip(p.ref, 24)}` : "";
  const via = p.channel === "web" ? "دردشة الموقع" : "واتساب";
  switch (event) {
    case "reservation_new":
      return { title: p.source === "dashboard" ? "حجز جديد (لوحة التحكم)" : "حجز جديد", body: join(trip, pax, p.travelStart && `المغادرة ${date(p.travelStart)}`) };
    case "reservation_cancelled":
      return { title: "ألغى العميل الحجز", body: join(trip, pax, dossier) };
    case "reservation_validated":
      return { title: "صادق العميل على استمارة الحجز", body: join(trip, dossier) };
    case "payment_recorded":
      return { title: p.settled ? "تم تسجيل دفعة — الملف مسدد بالكامل" : "تم تسجيل دفعة", body: join(trip, dossier) };
    case "installment_overdue":
      return { title: "قسط متأخر", body: join(trip, Number(p.daysLate) > 0 ? `متأخر ${Number(p.daysLate)} يوم` : "متأخر", dossier) };
    case "lead_new":
      return p.leadKind === "quote"
        ? { title: "طلب عرض سعر جديد", body: join(clip(p.destination, 50) || "رحلة حسب الطلب", clip(p.travelers, 20) && `${clip(p.travelers, 20)} مسافرين`) }
        : { title: "رسالة تواصل جديدة", body: "من نموذج التواصل في الموقع" };
    case "client_message":
      return { title: `رسالة من عميل (${via})`, body: join(trip, dossier) || "رسالة جديدة" };
    case "wa_message_new":
      return p.reason === "suggestion" ? { title: `رد بانتظار المصادقة (${via})`, body: "أعدّ المساعد ردًا" } : { title: `رسالة جديدة (${via})`, body: "افتح المحادثة" };
    case "wa_handoff":
      return { title: `محادثة يجب استلامها (${via})`, body: clip(p.reason, 80) || "المساعد يسلّم المحادثة" };
    case "wa_sla_breach":
      return { title: "عميل دون رد", body: `${via}${Number(p.minutes) > 0 ? ` · منذ ${Number(p.minutes)} دقيقة` : ""}` };
    case "wa_template_rejected":
      return { title: "تم رفض نموذج واتساب", body: clip(p.templateName, 60) || "تم رفض نموذج" };
    case "wa_quality_drop":
      return { title: "انخفاض جودة واتساب", body: clip(p.templateName, 60) || "تقييم الجودة باللون الأحمر" };
    case "wa_link_down":
      return { title: "توقف واتساب ويب", body: clip(p.reason, 80) || "تم إيقاف إرسال رسائل واتساب" };
    case "social_post_pending":
      return { title: "منشور بانتظار المصادقة", body: clip(p.postTitle, 80) || "منشور ينتظر مصادقتك" };
    case "social_drafts_ready":
      return { title: "منشورات مقترحة للمصادقة", body: Number(p.count) > 0 ? `${Number(p.count)} مسودات اقترحها وكيل الشبكات` : "مسودات الأسبوع من وكيل الشبكات" };
    case "social_publish_failed":
      return { title: "فشل النشر", body: join(clip(p.postTitle, 70) || "منشور", p.network && clip(p.network, 20)) };
    case "approval_requested":
      return { title: p.requestKind === "cancel" ? "إلغاء بانتظار المصادقة" : "تخفيض بانتظار المصادقة", body: join(trip, dossier) || "طلب ينتظر مصادقتك" };
    case "omra_visa_refused":
      return { title: "رفض تأشيرة العمرة", body: join(trip, dossier) || "يتعلق الأمر بمعتمر" };
    case "trip_incident":
      return { title: "حادث أثناء الرحلة", body: join(trip, INCIDENTS[String(p.incidentKind)] ?? "", p.travelStart && `مغادرة ${date(p.travelStart)}`) || "مجموعة تبلغ عن حادث" };
    case "dossier_assigned":
      return { title: p.assignKind === "conversation" ? "محادثة أسندت إليك" : "ملف أسند إليك", body: join(trip, dossier) || "افتح لاستلامه" };
    case "prereservation_overdue":
      return { title: "حجز مسبق في الانتظار", body: join(trip, pax, dossier) || "طلب ينتظر عرضًا" };
    case "payment_proof_received":
      return { title: "إيصال دفع للتحقق", body: join(trip, dossier) || "أودع عميل إيصالًا" };
  }
}

/** Notification d'un événement dans la langue de l'appareil (lien et regroupement identiques). */
export function staffNotification(event: StaffEvent, p: StaffEventPayload, lang: StaffLang): NotificationContent {
  const fr = buildStaffNotification(event, p);
  return lang === "ar" ? { ...fr, ...arabic(event, p) } : fr;
}

export function staffDigest(event: StaffEvent, payloads: StaffEventPayload[], lang: StaffLang): NotificationContent {
  const fr = buildDigest(event, payloads);
  if (lang === "fr" || payloads.length === 1) return payloads.length === 1 ? staffNotification(event, payloads[0], lang) : fr;
  const n = payloads.length;
  if (event === "installment_overdue") return { ...fr, title: `${n} أقساط متأخرة`, body: "للتذكير : انظر جدول الأقساط" };
  return { ...fr, title: `${arabic(event, payloads[0]).title} (${n})`, body: "افتح التطبيق" };
}
