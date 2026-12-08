# Tarifs par période

Décision du gérant du 08/12/2026 (plan et maquette : `docs/rapports/tarifs-par-periode.html`). Remplace,
pour les voyages, les prix par défaut + prix par départ (`docs/tarifs-par-depart.md`) et la rubrique
« Périodes tarifaires » du 05/12. L'Omra n'est pas concernée.

## Règles

1. **On crée les périodes** d'un voyage : nom, dates JJ/MM (passage d'année possible), supplément par
   personne facultatif (vol de Noël…). Voyage vendu au prix par personne (aucun prix par chambre) : la
   période porte le **prix par personne**.
2. **Dans chaque période** : les packages (formules) proposés, les hôtels proposés de chaque package et
   leurs prix. Un package peut être propre à une période (« + Nouveau package pour cette période »).
3. **Un départ prend tout de sa période** : celle qui contient sa date de début ; si plusieurs la
   contiennent, **la plus courte l'emporte** (Noël dans « Toute l'année »).
4. **Pas de période = pas de vente** : le départ est « sans tarif », fermé à la réservation, absent des
   prochains départs du site.
5. Aucun prix par départ (plus d'exception) ; le libellé et le supplément d'un départ sont ceux de sa période.
6. Prix « à partir de » du voyage : calculé à l'enregistrement, le plus bas des départs en vente.

## Données (`products.data.data`)

```
tariffPeriods: [{
  id, name, from: "JJ/MM", to: "JJ/MM", supplement?, pricePerPerson?,
  formules: { [id du package]: { open, hotels: { [id de la ligne d'hôtel]: { open, cols } } } }
}]
```

`cols` a la forme de `hotel.cols` (prix aux positions des chambres ; `null` = colonne de texte gardée).
Circuit : le prix du circuit est posé sur toutes ses étapes (le prix de la formule est leur maximum).
`tariffPeriods` présent = voyage à périodes ; absent = ancien modèle (inchangé, pour les voyages pas
encore convertis).

## Code

- API : `api/src/reservations/tariffs.ts` — `soldPackage(pkg, départ)` rend le voyage tel que vendu ce
  jour-là (forme de l'ancien modèle, déjà calculée) ; réservation (`stay.ts`, `booking.service.ts`), prix
  serveur et prix « dès » (`pricing.ts`), disponibilités et prochains départs (`finance.service.ts`), devis
  et catalogue de l'app, assistant, PDF, prix en masse passent par lui. Tests : `api/test/tariffs.test.ts`.
- Site / dashboard : `src/services/tariffPeriods.js` (miroir, mêmes résultats — `tariffPeriods.test.js`),
  `src/pages/editor/TariffPeriods.jsx` (panneau dans Hôtels & Formules), fiche publique (`PackagePage.jsx` :
  hôtels et prix de la période du départ choisi).
- Conversion : `api/src/cli/convert-tariffs.ts` (à blanc, puis `--apply`) — « Toute l'année » + une période
  courte par suite de départs à part ; écrit un voyage seulement si chaque prix de réservation est identique.
