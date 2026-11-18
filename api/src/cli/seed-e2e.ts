// Données de test des parcours E2E de l'app mobile (Maestro, SPECS §9) —
// base de RECETTE uniquement. Tout est préfixé « [TEST] » (ids « test-… »).
//
//   E2E_SEED=1 E2E_PASSWORD='…' DATABASE_URL=… node dist/cli/seed-e2e.js seed
//   E2E_SEED=1 DATABASE_URL=… node dist/cli/seed-e2e.js create-reservation   → affiche l'id créé (SEED_CMD)
//   E2E_SEED=1 DATABASE_URL=… node dist/cli/seed-e2e.js purge
//
// seed : idempotent (rejoué, il remet les données dans leur état de départ) —
// comptes admin / conseiller / comptable / client, 3 voyages avec départs,
// 1 programme Omra, 8 réservations et 3 prospects couvrant toutes les étapes.
// create-reservation : réservation « comme le site » (ReservationsService :
// notifications push de l'équipe, emails) — E-03, E-20.
// Refus : NODE_ENV=production, base de production, ou E2E_SEED absent.
import * as argon2 from "argon2";
import { Pool } from "pg";
import { addDays, todayIso } from "../reservations/travel-dates";

export const TEST_PREFIX = "[TEST]";
export const TEST_EMAIL_DOMAIN = "test.followmetravel.ma";
/** Hôte de la base de production (infra/k8s/README.md). */
const PRODUCTION_HOSTS = ["postgres.followmetravel.svc.cluster.local", "postgres.followmetravel.svc", "postgres.followmetravel"];

/** Rôles PostgreSQL de la production : jamais utilisés pour les données E2E. */
const PRODUCTION_ROLES = ["followmetravel", "postgres"];

const isSharedServer = (databaseUrl: string) => {
  try {
    return PRODUCTION_HOSTS.includes(new URL(databaseUrl).hostname.toLowerCase());
  } catch {
    return false;
  }
};

/**
 * Lève si la cible ressemble à la production.
 * La recette peut partager le serveur PostgreSQL de la prod (infra/k8s/recette) : c'est accepté
 * seulement avec son propre rôle et son schéma (E2E_SCHEMA), vérifiés ensuite par assertSafeConnection.
 */
export function assertSafeTarget(databaseUrl: string | undefined, env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV === "production") throw new Error("refusé : NODE_ENV=production");
  if (env.E2E_SEED !== "1") throw new Error("refusé : définir E2E_SEED=1 (base de recette uniquement)");
  if (!databaseUrl) throw new Error("DATABASE_URL manquant");
  let host = "";
  let db = "";
  let user = "";
  try {
    const u = new URL(databaseUrl);
    host = u.hostname.toLowerCase();
    db = u.pathname.replace(/^\//, "").toLowerCase();
    user = decodeURIComponent(u.username).toLowerCase();
  } catch {
    throw new Error("DATABASE_URL invalide");
  }
  if (PRODUCTION_HOSTS.includes(host)) {
    const schema = (env.E2E_SCHEMA || "").trim().toLowerCase();
    if (!schema || schema === "public" || PRODUCTION_ROLES.includes(user))
      throw new Error(`refusé : ${host}/${db} est le serveur de production (rôle et schéma de recette exigés, E2E_SCHEMA)`);
    return;
  }
  if (/prod/.test(host) || /prod/.test(db)) throw new Error(`refusé : ${host}/${db} ressemble à la base de production`);
}

type Queryable = { query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }> };

/**
 * Serveur partagé avec la prod : vérifie la connexion réelle — schéma courant = E2E_SCHEMA
 * et aucune table du schéma public (la prod) lisible par ce rôle.
 */
export async function assertSafeConnection(db: Queryable, databaseUrl: string, env: NodeJS.ProcessEnv = process.env) {
  if (!isSharedServer(databaseUrl)) return;
  const { rows } = await db.query(
    `SELECT current_schema() AS schema,
            (SELECT count(*)::int FROM pg_tables t
              WHERE t.schemaname = 'public' AND has_table_privilege(format('%I.%I', t.schemaname, t.tablename), 'SELECT')) AS readable`,
  );
  const schema = String(rows[0]?.schema ?? "");
  const readable = Number(rows[0]?.readable ?? 0);
  if (schema !== (env.E2E_SCHEMA || "").trim().toLowerCase()) throw new Error(`refusé : schéma courant « ${schema} » ≠ E2E_SCHEMA`);
  if (readable > 0) throw new Error(`refusé : ce rôle peut lire ${readable} table(s) de la production (schéma public)`);
}

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Jours relatifs des départs utilisés par les parcours (e2e/run.sh calcule les mêmes dates). */
export const E2E_DAYS = { otherDeparture: 32, cancelDeparture: 20 } as const;

/** Fiche client, contact WhatsApp, conversation hors fenêtre et modèles de E-04 et E-19. */
export const E2E_CLIENT = { id: "test-client-02", phone: "+212600000002", contactId: "test-contact-02", conversationId: "test-conv-02" } as const;
/** E-16 : conversation du chat du site avec une réponse de l'assistant en attente (envoi local, sans WhatsApp). */
export const E2E_REPLY = { contactId: "test-contact-03", conversationId: "test-conv-03", runId: "test-run-03" } as const;
export const E2E_TEMPLATES = [
  { id: "test-tpl-offre", name: "test_offre_e2e", category: "MARKETING", body: "[TEST] Nouvelle offre : {{1}}" },
  { id: "test-tpl-suivi", name: "test_suivi_e2e", category: "UTILITY", body: "[TEST] Votre dossier {{1}} avance." },
] as const;

export const TEST_USERS = [
  { id: "test-user-admin", email: `e2e-admin@${TEST_EMAIL_DOMAIN}`, name: `${TEST_PREFIX} Gérant`, labels: ["admin"] },
  { id: "test-user-agent", email: `e2e-agent@${TEST_EMAIL_DOMAIN}`, name: `${TEST_PREFIX} Conseillère`, labels: ["agent"] },
  { id: "test-user-compta", email: `e2e-compta@${TEST_EMAIL_DOMAIN}`, name: `${TEST_PREFIX} Comptable`, labels: ["accounting"] },
  { id: "test-user-client", email: `e2e-client@${TEST_EMAIL_DOMAIN}`, name: `${TEST_PREFIX} Client`, labels: [] as string[] },
];

export interface SeedDoc {
  collection: string;
  id: string;
  data: Record<string, unknown>;
  createdDaysAgo: number;
}

/** Plan des documents de test, relatif à la date du jour (pur : testé dans test/seed-e2e.test.ts). */
export function seedPlan(today = todayIso()): { docs: SeedDoc[]; quotes: { id: string; prospectId: string; packageId: string; total: number }[] } {
  const d = (n: number) => addDays(today, n);
  const pkg = (id: string, title: string, start: string, capacity: number, price: number, second?: string) => ({
    collection: "products", id, createdDaysAgo: 60,
    data: {
      title: `${TEST_PREFIX} ${title}`, status: "published", basePrice: price, country: "Turquie",
      data: JSON.stringify({
        durationLabel: "8 jours / 7 nuits",
        hotelCategories: [{ label: "Confort", hotels: [{ hotelId: `${id}-h1`, name: "Hôtel Test", city: "Ville", cols: [String(price - 500), String(price), String(price + 2000), "2000"] }] }],
        departureDates: [
          { id: `${id}-d1`, from: ddmm(start), to: ddmm(addDays(start, 7)), capacity, guaranteed: true },
          ...(second ? [{ id: `${id}-d2`, from: ddmm(second), to: ddmm(addDays(second, 7)), capacity, guaranteed: true }] : []),
        ],
      }),
    },
  });
  const docs: SeedDoc[] = [
    pkg("test-pkg-istanbul", "Istanbul 8J/7N", d(10), 20, 6900, d(E2E_DAYS.cancelDeparture)),
    pkg("test-pkg-bali", "Bali 10J/9N", d(25), 16, 14900, d(E2E_DAYS.otherDeparture)),
    pkg("test-pkg-marrakech", "Marrakech 4J/3N", d(50), 30, 2900),
    {
      collection: "products", id: "test-pkg-omra", createdDaysAgo: 60,
      data: {
        title: `${TEST_PREFIX} Omra 15 jours`, status: "published", basePrice: 15000,
        data: JSON.stringify({ kind: "omra", v: 2, year: Number(d(40).slice(0, 4)), departures: [{ from: d(40), to: d(54) }], formulas: [{ id: "test-f1", makkah: { name: "Hôtel Makkah Test" }, madinah: { name: "Hôtel Madinah Test" }, prices: { quad: 15000, triple: 16500, double: 18900 } }], childPrice: 9000 }),
      },
    },
  ];
  const res = (id: string, n: number, o: { pkg: string; title: string; start: string; status: string; total: number; paid?: number; createdDaysAgo?: number; opened?: boolean; assigned?: boolean; passports?: boolean; extra?: Record<string, unknown> }) => {
    const people = [
      { fullName: `${TEST_PREFIX} Voyageur ${n} A`, phone: `+2126000000${String(n).padStart(2, "0")}`, email: `e2e-client@${TEST_EMAIL_DOMAIN}`, ...(o.passports ? { passportNumber: `TT00000${n}1`, passportExpiry: d(900) } : {}) },
      { fullName: `${TEST_PREFIX} Voyageur ${n} B`, ...(o.passports ? { passportNumber: `TT00000${n}2`, passportExpiry: d(900) } : {}) },
    ];
    docs.push({
      collection: "reservations", id, createdDaysAgo: o.createdDaysAgo ?? 5,
      data: {
        ref: `FMT-TEST-${String(n).padStart(2, "0")}`, packageId: o.pkg, packageTitle: `${TEST_PREFIX} ${o.title}`, category: "Confort",
        hotels: JSON.stringify([{ hotelId: `${o.pkg}-h1`, name: "Hôtel Test", rooms: [{ type: "Double", qty: 1 }], subtotal: o.total, pax: 2 }]),
        dateFrom: ddmm(o.start), dateTo: ddmm(addDays(o.start, 7)), travelStart: o.start, travelEnd: addDays(o.start, 7),
        totalPax: 2, totalEstimate: o.total, status: o.status, priceVerified: true,
        userId: "test-user-client", userEmail: `e2e-client@${TEST_EMAIL_DOMAIN}`, userName: `${TEST_PREFIX} Client ${n}`,
        participants: JSON.stringify(people),
        payments: JSON.stringify(o.paid ? [{ id: `${id}-p1`, $id: `${id}-p1`, amount: o.paid, method: "cash", date: d(-1) }] : []),
        ...(o.opened !== false ? { openedAt: new Date(Date.parse(`${today}T08:00:00Z`) - 86_400_000).toISOString(), openedBy: "test-user-admin" } : {}),
        ...(o.assigned ? { assignedTo: "test-user-agent" } : {}),
        ...o.extra,
      },
    });
  };
  res("test-res-01", 1, { pkg: "test-pkg-istanbul", title: "Istanbul 8J/7N", start: d(10), status: "pending", total: 13800, opened: false });
  res("test-res-02", 2, { pkg: "test-pkg-bali", title: "Bali 10J/9N", start: d(25), status: "confirmed", total: 29800, paid: 9000, assigned: true });
  res("test-res-03", 3, { pkg: "test-pkg-marrakech", title: "Marrakech 4J/3N", start: d(50), status: "confirmed", total: 5800, createdDaysAgo: 15, assigned: true });
  res("test-res-04", 4, { pkg: "test-pkg-istanbul", title: "Istanbul 8J/7N", start: d(10), status: "confirmed", total: 13800, paid: 13800, passports: true });
  res("test-res-05", 5, { pkg: "test-pkg-istanbul", title: "Istanbul 8J/7N", start: d(-2), status: "paid", total: 13800, paid: 13800, passports: true, createdDaysAgo: 40 });
  res("test-res-06", 6, { pkg: "test-pkg-bali", title: "Bali 10J/9N", start: d(-30), status: "completed", total: 29800, paid: 29800, passports: true, createdDaysAgo: 90 });
  res("test-res-07", 7, { pkg: "test-pkg-marrakech", title: "Marrakech 4J/3N", start: d(50), status: "cancelled", total: 5800, extra: { cancelledAt: new Date().toISOString() } });
  // E-11 : dossier confirmé, acompte versé, départ à J+20 (palier de 30 % du barème par défaut).
  res("test-res-09", 9, { pkg: "test-pkg-istanbul", title: "Istanbul 8J/7N", start: d(E2E_DAYS.cancelDeparture), status: "confirmed", total: 13800, paid: 4000, passports: true });
  res("test-res-08", 8, { pkg: "test-pkg-omra", title: "Omra 15 jours", start: d(40), status: "pending", total: 37800, opened: false, extra: { category: "test-f1", hotels: JSON.stringify([{ hotelId: "test-f1", name: "Makkah — Hôtel Makkah Test", rooms: [{ type: "Chambre double", qty: 2 }], subtotal: 37800, pax: 2 }]) } });

  const client = (id: string, n: number, extra: Record<string, unknown>) =>
    docs.push({ collection: "clients", id, createdDaysAgo: 2, data: { name: `${TEST_PREFIX} Prospect ${n}`, email: `e2e-prospect${n}@${TEST_EMAIL_DOMAIN}`, phone: `+2126100000${String(n).padStart(2, "0")}`, source: "quote", newsletter: false, request: { destination: "Istanbul", dates: "décembre", pax: "2", budget: "15000", message: "Demande de test", at: new Date().toISOString() }, notes: `[quote — ${today}] Destination : Istanbul · Voyageurs : 2`, ...extra } });
  client("test-cl-1", 1, {});
  client("test-cl-2", 2, { openedAt: new Date().toISOString(), assignedTo: "test-user-agent" });
  client("test-cl-3", 3, { openedAt: new Date().toISOString(), lost: { reason: "prix", at: new Date().toISOString(), by: "test-user-agent" } });
  // E-04, E-19 : la fiche client du dossier test-res-02 (même téléphone que son premier voyageur),
  // inscrite à la newsletter sans demande : une fiche client, pas un prospect du pipeline.
  docs.push({
    collection: "clients", id: E2E_CLIENT.id, createdDaysAgo: 30,
    data: { name: `${TEST_PREFIX} Client 2`, email: `e2e-client2@${TEST_EMAIL_DOMAIN}`, phone: E2E_CLIENT.phone, source: "newsletter", newsletter: true },
  });
  return { docs, quotes: [{ id: "test-quote-1", prospectId: "test-cl-2", packageId: "test-pkg-istanbul", total: 13800 }] };
}

/**
 * Réservations créées par les parcours (`create-reservation`, E-03, E-20, E-22) : supprimées à
 * chaque seed, sinon elles s'accumulent et remplissent le départ d'Istanbul (« départ complet »).
 * Seulement des réservations de test : voyage « test-… » et client du domaine de test.
 */
export async function resetCreatedReservations(pool: Pick<Pool, "query">) {
  const { rows } = await pool.query<{ id: string }>(
    `DELETE FROM documents WHERE collection = 'reservations' AND id NOT LIKE 'test-%'
       AND data->>'packageId' LIKE 'test-%' AND data->>'userEmail' LIKE $1 RETURNING id`,
    [`%@${TEST_EMAIL_DOMAIN}`],
  );
  const ids = rows.map((r) => r.id);
  if (ids.length) {
    await pool.query("DELETE FROM reservation_payments WHERE reservation_id = ANY($1::text[])", [ids]);
    await pool.query("DELETE FROM approval_requests WHERE reservation_id = ANY($1::text[])", [ids]);
  }
  return ids.length;
}

/**
 * Sessions mobiles des comptes de test fermées : chaque parcours repart d'une app réinitialisée
 * (nouvel appareil), la liste « Appareils » du profil s'allongeait de campagne en campagne et
 * repoussait « Se déconnecter » hors d'atteinte (E-22).
 */
export async function closeTestMobileSessions(pool: Pick<Pool, "query">) {
  const res = await pool.query(
    `UPDATE sessions SET revoked_at = now()
     WHERE provider = 'mobile' AND revoked_at IS NULL
       AND user_id IN (SELECT id FROM users WHERE lower(email) LIKE $1)`,
    [`%@${TEST_EMAIL_DOMAIN}`],
  );
  return res.rowCount ?? 0;
}

/**
 * Caisse des comptes de test remise à zéro : dépenses saisies et clôtures (E-09 clôture la journée,
 * le gérant la rouvre ; sans cela les dépenses « [TEST] Timbres E-09 » s'empilaient de campagne en
 * campagne et rendaient les espèces attendues négatives). Seulement ce qu'un compte de test a écrit.
 */
export async function resetTestCash(pool: Pick<Pool, "query">) {
  const testUsers = "SELECT id FROM users WHERE lower(email) LIKE $1";
  const domain = [`%@${TEST_EMAIL_DOMAIN}`];
  const expenses = await pool.query(`DELETE FROM cash_expenses WHERE created_by IN (${testUsers})`, domain);
  // closed_by porte le NOM de qui a clôturé (« [TEST] Comptable »), user_id l'id de la caisse d'un
  // membre ('' = agence). Une campagne interrompue pendant E-09 laissait la journée close : les
  // encaissements de la suivante étaient refusés (E-08).
  const closings = await pool.query(
    `DELETE FROM cash_closings WHERE closed_by IN (SELECT name FROM users WHERE lower(email) LIKE $1)
       OR closed_by IN (${testUsers}) OR user_id IN (${testUsers})`,
    domain,
  );
  return { expenses: expenses.rowCount ?? 0, closings: closings.rowCount ?? 0 };
}

export async function seed(pool: Pool) {
  const password = process.env.E2E_PASSWORD ?? "";
  if (password.length < 8) throw new Error("E2E_PASSWORD (8 caractères au moins) obligatoire pour les comptes de test");
  const hash = await argon2.hash(password);
  for (const u of TEST_USERS) {
    await pool.query(
      `INSERT INTO users (id, email, name, password_hash, labels, password_updated_at, email_verification)
       VALUES ($1, $2, $3, $4, $5, now(), true)
       ON CONFLICT (lower(email)) DO UPDATE SET name = EXCLUDED.name, password_hash = EXCLUDED.password_hash, labels = EXCLUDED.labels, status = true, updated_at = now()`,
      [u.id, u.email, u.name, hash, u.labels],
    );
  }
  const plan = seedPlan();
  for (const doc of plan.docs) {
    await pool.query(
      `INSERT INTO documents (collection, id, data, created_at, updated_at) VALUES ($1, $2, $3::jsonb, now() - make_interval(days => $4), now())
       ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, created_at = EXCLUDED.created_at, updated_at = now()`,
      [doc.collection, doc.id, JSON.stringify(doc.data), doc.createdDaysAgo],
    );
  }
  for (const q of plan.quotes) {
    await pool.query(
      `INSERT INTO quotes (id, prospect_id, package_id, departure_from, total, data, created_by, created_by_name, sent_at, sent_channel)
       VALUES ($1, $2, $3, $4, $5, '{"lines":[]}'::jsonb, 'test-user-agent', $6, now(), 'email')
       ON CONFLICT (id) DO UPDATE SET sent_at = now()`,
      [q.id, q.prospectId, q.packageId, addDays(todayIso(), 10), q.total, `${TEST_PREFIX} Conseillère`],
    );
  }
  const removed = await resetCreatedReservations(pool);
  const closed = await closeTestMobileSessions(pool);
  const cash = await resetTestCash(pool);
  await seedChat(pool);
  // Encaissements et demandes des parcours précédents : remis à zéro.
  await pool.query("DELETE FROM reservation_payments WHERE reservation_id LIKE 'test-%'");
  await pool.query("DELETE FROM approval_requests WHERE reservation_id LIKE 'test-%'");
  console.error(`seed : ${TEST_USERS.length} comptes, ${plan.docs.length} documents, ${plan.quotes.length} devis, ${removed} réservation(s) de parcours supprimée(s), ${closed} session(s) mobile(s) fermée(s), caisse : ${cash.expenses} dépense(s) et ${cash.closings} clôture(s) effacée(s)`);
}

/**
 * Contact WhatsApp du client de test (suivi et offres acceptés), conversation dont la fenêtre de
 * 24 h est fermée (seuls les modèles sont proposés) et deux modèles approuvés. Rejoué, il remet
 * l'accord « offres » que E-19 retire.
 */
export async function seedChat(pool: Pool) {
  const c = E2E_CLIENT;
  await pool.query(
    `INSERT INTO chat_contacts (id, wa_id, phone_e164, profile_name, email, client_id, lang, utility_opt_in_at, utility_opt_in_source,
       marketing_opt_in_at, marketing_opt_in_source, marketing_status, blocked)
     VALUES ($1, $2, $3, $4, $5, $6, 'fr', now() - interval '30 days', 'test', now() - interval '30 days', 'test', 'opted_in', false)
     ON CONFLICT (id) DO UPDATE SET phone_e164 = EXCLUDED.phone_e164, client_id = EXCLUDED.client_id, utility_opt_in_at = EXCLUDED.utility_opt_in_at,
       utility_opt_out_at = NULL, marketing_opt_in_at = EXCLUDED.marketing_opt_in_at, marketing_opt_in_source = 'test', marketing_status = 'opted_in',
       blocked = false, updated_at = now()`,
    [c.contactId, c.phone.replace("+", ""), c.phone, `${TEST_PREFIX} Client 2`, `e2e-client2@${TEST_EMAIL_DOMAIN}`, c.id],
  );
  await pool.query(
    `INSERT INTO chat_conversations (id, channel, contact_id, status, owner, assigned_to, source, reservation_id, last_message_at, last_inbound_at, csw_expires_at, unread, created_at)
     VALUES ($1, 'whatsapp', $2, 'open', 'human', 'test-user-agent', 'whatsapp', 'test-res-02', now() - interval '2 days', now() - interval '2 days', now() - interval '1 day', 0, now() - interval '2 days')
     ON CONFLICT (id) DO UPDATE SET status = 'open', owner = 'human', assigned_to = 'test-user-agent', last_message_at = EXCLUDED.last_message_at,
       last_inbound_at = EXCLUDED.last_inbound_at, csw_expires_at = EXCLUDED.csw_expires_at, unread = 0, updated_at = now()`,
    [c.conversationId, c.contactId],
  );
  await pool.query("DELETE FROM chat_messages WHERE conversation_id = $1", [c.conversationId]);
  await pool.query(
    `INSERT INTO chat_messages (id, conversation_id, channel, direction, type, body, status, origin, created_at)
     VALUES ($1, $2, 'whatsapp', 'in', 'text', $3, 'received', 'contact', now() - interval '2 days')`,
    [`${c.conversationId}-m1`, c.conversationId, `${TEST_PREFIX} Bonjour, des nouvelles de mon voyage à Bali ?`],
  );
  // E-16 : réponse de l'assistant en attente, remise « pending » à chaque seed (l'envoi est rejoué).
  const r = E2E_REPLY;
  await pool.query(
    `INSERT INTO chat_contacts (id, web_visitor_id, profile_name, email, lang) VALUES ($1, $2, $3, $4, 'fr')
     ON CONFLICT (id) DO UPDATE SET profile_name = EXCLUDED.profile_name, updated_at = now()`,
    [r.contactId, "test-visitor-03", `${TEST_PREFIX} Visiteur du site`, `e2e-visiteur@${TEST_EMAIL_DOMAIN}`],
  );
  await pool.query(
    `INSERT INTO chat_conversations (id, channel, contact_id, status, owner, source, last_message_at, last_inbound_at, unread, created_at)
     VALUES ($1, 'web', $2, 'open', 'agent', 'site', now() - interval '5 minutes', now() - interval '5 minutes', 1, now() - interval '5 minutes')
     ON CONFLICT (id) DO UPDATE SET status = 'open', owner = 'agent', assigned_to = NULL, last_message_at = EXCLUDED.last_message_at,
       last_inbound_at = EXCLUDED.last_inbound_at, unread = 1, updated_at = now()`,
    [r.conversationId, r.contactId],
  );
  await pool.query("DELETE FROM chat_messages WHERE conversation_id = $1", [r.conversationId]);
  await pool.query(
    `INSERT INTO chat_messages (id, conversation_id, channel, direction, type, body, status, origin, created_at)
     VALUES ($1, $2, 'web', 'in', 'text', $3, 'received', 'contact', now() - interval '5 minutes')`,
    [`${r.conversationId}-m1`, r.conversationId, `${TEST_PREFIX} Bonjour, le séjour à Istanbul est-il encore disponible ?`],
  );
  await pool.query(
    `INSERT INTO chat_agent_runs (id, conversation_id, channel, mode, proposed_reply, intent, lang, decision, validator, created_at)
     VALUES ($1, $2, 'web', 'suggestion', $3, 'availability', 'fr', 'pending', '{"ok": true, "issues": []}'::jsonb, now() - interval '4 minutes')
     ON CONFLICT (id) DO UPDATE SET decision = 'pending', decided_by = NULL, decided_at = NULL, final_reply = NULL, proposed_reply = EXCLUDED.proposed_reply,
       created_at = EXCLUDED.created_at`,
    [r.runId, r.conversationId, `${TEST_PREFIX} Bonjour ! Oui, il reste des places pour Istanbul. Voulez-vous le lien de réservation ?`],
  );
  for (const t of E2E_TEMPLATES) {
    await pool.query(
      `INSERT INTO wa_templates (id, name, language, category, status, components, mapping, synced_at)
       VALUES ($1, $2, 'fr', $3, 'APPROVED', $4::jsonb, '[]'::jsonb, now())
       ON CONFLICT (name, language) DO UPDATE SET category = EXCLUDED.category, status = 'APPROVED', components = EXCLUDED.components, updated_at = now()`,
      [t.id, t.name, t.category, JSON.stringify([{ type: "BODY", text: t.body }])],
    );
  }
}

export async function purge(pool: Pool) {
  const like = `${TEST_PREFIX}%`;
  const domain = `%@${TEST_EMAIL_DOMAIN}`;
  const res = await pool.query<{ id: string }>(
    `SELECT id FROM documents WHERE collection = 'reservations' AND (id LIKE 'test-%' OR data->>'packageId' LIKE 'test-%' OR data->>'userName' LIKE $1 OR data->>'userEmail' LIKE $2)`,
    [like, domain],
  );
  const ids = res.rows.map((r) => r.id);
  await pool.query("DELETE FROM reservation_payments WHERE reservation_id = ANY($1::text[]) OR reservation_id LIKE 'test-%'", [ids]);
  await pool.query("DELETE FROM approval_requests WHERE reservation_id = ANY($1::text[]) OR reservation_id LIKE 'test-%'", [ids]);
  await pool.query("DELETE FROM quotes WHERE id LIKE 'test-%' OR package_id LIKE 'test-%' OR prospect_id LIKE 'test-%'");
  await pool.query("DELETE FROM chat_contacts WHERE id LIKE 'test-%'"); // conversations, messages et suggestions : ON DELETE CASCADE
  await pool.query("DELETE FROM wa_templates WHERE id LIKE 'test-%'");
  await pool.query("DELETE FROM audit_log WHERE document_id = ANY($1::text[]) OR document_id LIKE 'test-%'", [ids]);
  const docs = await pool.query(
    `DELETE FROM documents WHERE (collection = 'reservations' AND id = ANY($3::text[]))
       OR (collection IN ('products', 'clients') AND (id LIKE 'test-%' OR data->>'title' LIKE $1 OR data->>'name' LIKE $1))
       OR (collection = 'events' AND data->>'label' LIKE $1)
       OR (collection = 'messages' AND data->>'email' LIKE $2)`,
    [like, domain, ids],
  );
  await resetTestCash(pool); // avant les comptes : leurs dépenses et clôtures les désignent
  const users = await pool.query("DELETE FROM users WHERE name LIKE $1 OR email LIKE $2", [like, domain]);
  console.error(`purge : ${docs.rowCount ?? 0} documents, ${users.rowCount ?? 0} comptes supprimés`);
}

/**
 * Voyageur d'une réservation créée par `create-reservation [libellé]` : le libellé (E03, E20…)
 * distingue les réservations des parcours, dont les notifications se ressemblent toutes (le nom
 * du client, lui, vient du compte). Visible dans l'onglet Voyageurs du dossier.
 */
export function e2eTravelerName(label: string | undefined, letter: "A" | "B") {
  const l = String(label ?? "").trim();
  return `${TEST_PREFIX} Voyageur ${/^[A-Za-z0-9-]{1,16}$/.test(l) ? l : "E2E"} ${letter}`;
}

/** Réservation passée par le service du site (notifications de l'équipe comprises). Affiche son id. */
async function createReservation(label?: string) {
  process.env.RECAPTCHA_DISABLED = "true";
  for (const k of ["PUSH_SCHEDULER", "WHATSAPP_SCHEDULER", "SOCIAL_SCHEDULER"]) process.env[k] ??= "off";
  const { NestFactory } = await import("@nestjs/core");
  const { AppModule } = await import("../app.module");
  const { ReservationsService } = await import("../reservations/reservations.service");
  const { AuthService } = await import("../auth/auth.service");
  // Sortie standard réservée à l'id créé (SEED_CMD de Maestro) : les journaux de Nest vont sur stderr.
  const stdout = process.stdout.write.bind(process.stdout);
  process.stdout.write = process.stderr.write.bind(process.stderr) as typeof process.stdout.write;
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error", "warn"] });
  try {
    const user = await app.get(AuthService).findByEmail(`e2e-client@${TEST_EMAIL_DOMAIN}`);
    if (!user) throw new Error("compte client de test absent : lancez d'abord « seed »");
    const start = addDays(todayIso(), 10);
    const out = await app.get(ReservationsService).create({
      packageId: "test-pkg-istanbul", packageTitle: `${TEST_PREFIX} Istanbul 8J/7N`, category: "Confort",
      hotels: [{ hotelId: "test-pkg-istanbul-h1", name: "Hôtel Test", rooms: [{ type: "Double", qty: 1 }] }],
      dateFrom: ddmm(start), dateTo: ddmm(addDays(start, 7)), totalPax: 2, totalEstimate: 13800, userName: `${TEST_PREFIX} Client E2E`,
      participants: JSON.stringify([{ fullName: e2eTravelerName(label, "A"), phone: "+212600000099" }, { fullName: e2eTravelerName(label, "B") }]),
    }, user);
    // Notifications et emails partent sans être attendus : on leur laisse le temps.
    await new Promise((r) => setTimeout(r, 4000));
    stdout(`${out.reservation.$id}\n`);
  } finally {
    await app.close();
  }
}

async function main() {
  const cmd = process.argv[2] ?? "seed";
  assertSafeTarget(process.env.DATABASE_URL);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    await assertSafeConnection(pool, process.env.DATABASE_URL as string);
    if (cmd === "create-reservation") return await createReservation(process.argv[3]);
    if (cmd === "seed") await seed(pool);
    else if (cmd === "purge") await purge(pool);
    else throw new Error("usage : seed-e2e seed | create-reservation [libellé] | purge");
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error((err as Error).message);
    process.exit(1);
  });
}
