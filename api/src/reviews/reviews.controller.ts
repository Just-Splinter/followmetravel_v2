import { Controller, Get, Header } from "@nestjs/common";
import { GoogleReviewsService } from "./google-reviews.service";

/** Avis publics affichés sur le site (page d'accueil). */
@Controller("v1/reviews")
export class ReviewsController {
  constructor(private readonly google: GoogleReviewsService) {}

  @Get("google")
  @Header("Cache-Control", "public, max-age=3600")
  googleReviews() {
    return this.google.get();
  }
}
