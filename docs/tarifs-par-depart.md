# Tarifs des hôtels par départ — haute saison, Noël, été

Validé avec le gérant le 22/11/2026. Concerne les **voyages** (packages) seulement,
pas l'Omra.

## 1. Le problème

Les prix des hôtels sont saisis une fois par package, dans **Hôtels & Formules** : une grille par
formule, un prix par personne pour chaque hôtel et chaque type de chambre (DBL, TRPL, SGL…).
C'est le **prix par défaut**.

Chaque départ peut déjà avoir un **supplément par personne** (ou une réduction). Mais ce supplément
est **le même pour tous les hôtels**. À Noël ou en été, les hôtels n'augmentent pas tous de la même
façon : le Grand Ons peut prendre +800 DH en double et le Wyndham +1 500 DH. Aujourd'hui, on ne peut
pas le saisir.

## 2. Décisions

| Question | Décision |
|---|---|
| Approche | **Un supplément par hôtel, saisi sur chaque départ concerné** (pas de « périodes ») |
| Détail | **Par type de chambre** : un montant pour la double, un pour la triple, un pour la single… |
| Affichage au client | Un **libellé** du départ (« Haute saison · Noël »), **affiché ou non selon un réglage du package** |
| Périmètre | Voyages seulement pour le moment |

## 3. Règle de calcul

Pour un départ donné, le prix par personne d'une chambre est :

> **prix de la grille** (Hôtels & Formules)
> \+ **supplément de l'hôtel pour ce départ et ce type de chambre** (nouveau, 0 si vide)
> \+ **supplément du départ** (existant, le même pour tous les hôtels : vol de Noël, par exemple)

Exemple, départ du 20/12, formule Économique :

| Hôtel | Chambre | Grille | Supplément hôtel (20/12) | Supplément du départ | Prix / pers. |
|---|---|---|---|---|---|
| Grand Ons | DBL | 7 600 | +800 | +500 | **8 900** |
| Grand Ons | SGL | 9 400 | +1 500 | +500 | **11 400** |
| Grand Ant | DBL | 7 650 | +600 | +500 | **8 750** |

- Une case vide vaut 0 : l'hôtel garde son prix de base pour ce type de chambre.
- Un montant **négatif** est une réduction, comme le supplément du départ aujourd'hui (basse saison).
  Le prix d'une chambre ne descend jamais sous 0.
- **Circuit** (plusieurs hôtels à la suite) : les suppléments de chaque étape s'additionnent.
- Les colonnes propres à une formule (Twin, tranches d'âge enfant) ont aussi leur supplément.

## 4. Où c'est saisi (dashboard)

Dans l'éditeur du package, étape **Dates de départ**, chaque ligne de départ reçoit :

- un champ **Libellé** facultatif (« Haute saison · Noël », « Été ») ;
- un bouton **Tarifs des hôtels**. Il ouvre un tableau : les hôtels, groupés par formule, en lignes ;
  les types de chambre de chaque formule en colonnes. On saisit le supplément par personne. Sous
  chaque case, le prix qui en résulte (« 7 600 → 8 400 »).

L'approche choisie demande une saisie par départ. Pour éviter la double saisie, et surtout **l'oubli**
(un départ de Noël ajouté plus tard serait vendu au prix de base) :

- **« Copier depuis le départ… »** : reprend tous les suppléments et le libellé d'un autre départ ;
- **« Appliquer aussi à… »** : recopie les suppléments saisis sur plusieurs départs cochés ;
- la liste des départs indique, pour chacun, **« Tarifs hôtels : 8 hôtels »** ou rien. Un départ sans
  supplément au milieu de départs qui en ont se voit tout de suite.

Un réglage du package, dans la même étape : **« Afficher le libellé des départs sur le site »**
(désactivé par défaut).

La **mise à jour des prix en masse** (finance) fait déjà évoluer les suppléments de départ quand
on le demande. Elle fera évoluer de la même façon les suppléments par hôtel.

## 5. Ce que voit le client

- **Packages disponibles** (réservation) : chaque hôtel affiche son prix pour la date choisie,
  supplément compris. Changer de date change les prix.
- **Fiche voyage et réservation, cartes de départ** : si le réglage est activé et que le départ a un
  libellé, un badge **« Haute saison · Noël »** s'ajoute aux badges existants.
- Le **« à partir de »** de la fiche reste le prix le plus bas (prix de base).
- Quand la carte affiche « dès … DH », le badge « +X DH / pers. » du supplément du départ disparaît :
  il est déjà compris dans ce prix.
- Départ **sans** supplément par hôtel : « dès » = prix « à partir de » du package + supplément du
  départ, exactement comme les prochains départs de l'accueil aujourd'hui.
- **Agent IA, devis de l'app mobile, devis et fiche PDF** : ils utilisent tous le même calcul côté
  serveur. Ils donnent donc automatiquement le prix du départ.

## 6. Dossiers, devis et factures

- Le supplément est **enregistré dans le dossier au moment de la réservation**, comme les prix
  aujourd'hui. Modifier un supplément plus tard ne change pas les dossiers existants.
- Le devis et la facture montrent une **ligne à part**, pour que le client comprenne le prix :
  « Supplément départ du 20/12 — Grand Ons (2 × DBL) », en plus de la ligne « Forfait ».
- Les dossiers déjà enregistrés se relisent comme avant (pas de supplément par hôtel).

## 7. Données (pour l'équipe technique)

Champs facultatifs : les packages existants ne changent pas.

Sur chaque départ (`departureDates[]`) :

```json
{
  "from": "20/12", "to": "27/12", "supplement": 500,
  "label": "Haute saison · Noël",
  "hotelSupplements": [
    { "category": "Package Economique Trip", "hotelId": "hôtel du catalogue (sinon le nom)", "name": "GRAND ONS HOTEL",
      "rooms": { "DBL": 800, "TRPL": 700, "SGL": 1500 } }
  ]
}
```

Sur le package : `showDepartureLabels: true | false`.

- L'hôtel est reconnu comme aujourd'hui (`matchHotel`) : son id du catalogue, sinon son nom. La formule
  (`category`) est gardée, car un même hôtel peut figurer dans deux formules à des prix différents.
- Les clés de `rooms` sont les libellés des colonnes de la formule (comme les lignes de réservation).

Code concerné : `api/src/reservations/pricing.ts` (calcul unique et lignes de devis/facture),
`api/src/booking/stay.ts` (packages disponibles), `api/src/finance/bulk-price.ts` (mise à jour en
masse), `src/pages/PackageeditorPage.jsx` (saisie), `src/marketing/DepartureCard.jsx` (badge). Le devis
mobile (`mobile/quote.core.ts`) et l'agent IA (`chat/agent.tools.ts`) suivent le calcul de `pricing.ts`
sans changement propre. Tests : calcul (DBL, SGL, circuit, case vide, réduction), dossier figé,
lignes du devis, mise à jour en masse, copie entre départs.

## 8. Hors périmètre (pour plus tard)

- Omra (modèle de départs et de prix différent).
- Saisons partagées au niveau de la fiche hôtel du Catalogue.
- Suppléments en pourcentage.

## 9. Points tranchés (22/11/2026)

1. **Réductions** : autorisées. Un supplément négatif réduit le prix de l'hôtel pour ce départ,
   jamais sous 0, comme le supplément du départ.
2. **Prix sur les cartes de départ** : oui. Chaque carte affiche **« dès … DH »**, le prix par
   personne le plus bas de ce départ (fiche voyage et réservation).
3. **Libellé sur le devis** : toujours. La ligne du devis et de la facture reprend le libellé
   (« Supplément Haute saison · Noël — Grand Ons (2 × DBL) »), même si son affichage sur le site
   est désactivé. Sans libellé : « Supplément départ du 20/12 — Grand Ons (2 × DBL) ».

## 10. Périodes tarifaires (05/12/2026)

Demande du gérant : saisir Noël, l'été… **une fois par voyage** au lieu de départ par départ, et
choisir **les formules proposées** pendant la période (pas forcément les mêmes d'une période à l'autre).
Choix retenu : **option A**, la période *remplit* les départs ; le calcul des prix ne change pas.

**Saisie** : éditeur du voyage, rubrique **Périodes tarifaires**. Une période a un nom (« Noël »), deux
dates JJ/MM (à cheval sur l'année possible), des cases à cocher « Formules proposées » et, pour chaque
formule proposée, la même grille de prix par hôtel que l'onglet « Par date de départ ».

**Règle** (`src/services/pricePeriods.js`, appliquée par l'éditeur à chaque modification des départs
ou des périodes) : un départ dont la **date de début** tombe dans la période en reçoit :

| Champ du départ | Valeur |
|---|---|
| `periodId` | l'id de la période |
| `label` | le nom de la période (champ verrouillé dans le panneau du départ) |
| `hotelSupplements` | la grille de la période (écart au prix par défaut), **sauf** `periodOwn` |
| `closedFormules` | les formules décochées (libellés) |

- **Priorité** : prix saisis à la main sur un départ (`periodOwn: true`, posé dès qu'on modifie ses prix
  dans « Par date de départ ») > période > prix par défaut. Bouton « Reprendre les prix de la période ».
- Un départ ajouté plus tard dans la période la prend automatiquement ; un départ qui en sort (période
  supprimée ou dates changées) revient aux prix par défaut (ses prix propres sont gardés).
- Périodes qui se chevauchent : la première de la liste l'emporte (avertissement dans la rubrique).
- Prix par défaut modifié dans la grille, ou mise à jour des prix en masse (finance) : les prix des
  périodes évoluent comme ceux des départs.

**Formules fermées** (`closedFormules`, seul champ nouveau pour l'API) : la réservation ne propose pas
la formule pour ce départ (`hotelCards`), le prix serveur la refuse (« non proposée pour ce départ »),
les devis de l'app aussi, le prix « dès » du départ l'ignore et l'assistant reçoit
`formulas_not_offered` sur les prochains départs. Tests : `api/test/price-periods.test.ts`,
`src/services/pricePeriods.test.js`, `src/pages/editor/PricePeriods.test.jsx`.
