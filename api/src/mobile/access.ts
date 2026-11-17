import type { Request } from "express";
import { toCaller } from "../auth/users";
import { ADMIN, EDITORS, STAFF, hasRole, type Caller, type Role } from "../collections/policies";
import { forbidden, unauthorized } from "../common/errors";

/**
 * Droits de l'application mobile (SPECS §2), vérifiés par l'API pour chaque
 * route — un bouton masqué dans l'app n'est jamais une sécurité.
 *
 *   staff    : admin, agent, accounting (lecture des dossiers, encaisser)
 *   editors  : admin, agent (prospects, devis, modifications, documents)
 *   admin    : gérant (validations, fermeture des ventes, annulation directe)
 */
export function caller(req: Request): Caller {
  const c = toCaller(req.user);
  if (!c) throw unauthorized();
  return c;
}

export function requireRoles(req: Request, roles: readonly Role[], message = "Action non autorisée pour votre rôle."): Caller {
  const c = caller(req);
  if (!hasRole(c, roles)) throw forbidden(message);
  return c;
}

export const staff = (req: Request) => requireRoles(req, STAFF, "Réservé à l'équipe de l'agence.");
export const editors = (req: Request) => requireRoles(req, EDITORS, "Action réservée au gérant et aux conseillers.");
export const admin = (req: Request) => requireRoles(req, ADMIN, "Action réservée au gérant.");

export const isAgentOnly = (c: Caller) => c.roles.includes("agent") && !c.isAdmin;
