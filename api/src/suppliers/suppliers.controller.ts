import { Body, Controller, Delete, Get, Header, Param, Post, Put, Query, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { toCaller } from "../auth/users";
import { ADMIN, EDITORS, hasRole, type Caller, type Role } from "../collections/policies";
import { forbidden, unauthorized } from "../common/errors";
import { SuppliersService } from "./suppliers.service";

function staff(req: Request, roles: readonly Role[]): Caller {
  const caller = toCaller(req.user);
  if (!caller) throw unauthorized();
  if (!hasRole(caller, roles)) throw forbidden();
  return caller;
}

/**
 * Console › Fournisseurs (Follow Me Traveller, revente) : fournisseurs et accès
 * chiffrés, taux de change et règles de revente (gérant) ; file « à mapper »,
 * recherche de test et journal (gérant et conseillers). Aucune réponse ne
 * contient d'accès (au plus leurs 4 derniers caractères).
 */
@Controller("v1/suppliers")
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  list(@Req() req: Request) {
    staff(req, ADMIN);
    return this.suppliers.list();
  }

  @Put("item/:id")
  save(@Param("id") id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.suppliers.save(id, body ?? {}, staff(req, ADMIN));
  }

  @Delete("item/:id")
  remove(@Param("id") id: string, @Req() req: Request) {
    return this.suppliers.remove(id, staff(req, ADMIN));
  }

  @Put("item/:id/credentials")
  @Header("Cache-Control", "private, no-store")
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  credentials(@Param("id") id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.suppliers.setCredentials(id, body ?? {}, staff(req, ADMIN));
  }

  @Post("item/:id/test")
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  test(@Param("id") id: string, @Req() req: Request) {
    return this.suppliers.test(id, staff(req, ADMIN));
  }

  @Get("pricing")
  pricing(@Req() req: Request) {
    staff(req, ADMIN);
    return this.suppliers.pricing();
  }

  @Put("pricing/fx/:currency")
  saveFx(@Param("currency") currency: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.suppliers.saveFx(currency, body ?? {}, staff(req, ADMIN));
  }

  @Post("pricing/markups")
  addMarkup(@Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.suppliers.saveMarkup(null, body ?? {}, staff(req, ADMIN));
  }

  @Put("pricing/markups/:id")
  saveMarkup(@Param("id") id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.suppliers.saveMarkup(id, body ?? {}, staff(req, ADMIN));
  }

  @Delete("pricing/markups/:id")
  deleteMarkup(@Param("id") id: string, @Req() req: Request) {
    return this.suppliers.deleteMarkup(id, staff(req, ADMIN));
  }

  @Get("mappings")
  mappings(@Query() q: Record<string, string>, @Req() req: Request) {
    staff(req, EDITORS);
    return this.suppliers.mappings({ status: q.status, entity: q.entity, supplierId: q.supplier });
  }

  @Put("mappings/:id")
  updateMapping(@Param("id") id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.suppliers.updateMapping(id, body ?? {}, staff(req, EDITORS));
  }

  @Get("catalog-hotels")
  catalogHotels(@Query("q") q: string | undefined, @Req() req: Request) {
    staff(req, EDITORS);
    return this.suppliers.catalogHotels(q ?? "");
  }

  @Post("search/hotels")
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  searchHotels(@Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.suppliers.searchHotels(body ?? {}, staff(req, EDITORS));
  }

  @Get("logs")
  logs(@Query("supplier") supplier: string | undefined, @Req() req: Request) {
    staff(req, EDITORS);
    return this.suppliers.logs(supplier);
  }
}
