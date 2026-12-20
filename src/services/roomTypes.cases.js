// Table partagée : libellé de colonne de prix → [type canonique, lits].
// Lue par src/services/roomTypes.test.js (site) ET api/test/room-canonical.test.ts
// (API) : canonicalRoomType() existe des deux côtés et doit rendre la même chose.
export const ROOM_LABEL_CASES = [
  ["Single", "single", 1],
  ["single", "single", 1],
  ["SGL", "single", 1],
  ["SGL / pers.", "single", 1],
  ["Individuelle", "single", 1],
  ["Double", "double", 2],
  ["DBL / pers.", "double", 2],
  ["DBL", "double", 2],
  ["Prix chambre double", "double", 2],
  ["Twin", "twin", 2],
  ["twin / pers.", "twin", 2],
  ["TWN", "twin", 2],
  ["Triple", "triple", 3],
  ["TRPL / pers.", "triple", 3],
  ["TRPL", "triple", 3],
  ["TPL", "triple", 3],
  ["Quad", "quad", 4],
  ["Quadruple", "quad", 4],
  ["QDPL / pers.", "quad", 4],
  ["2–5 ans", null, null],
  ["Enfant 6-11 ans", null, null],
  ["Baby 1-2", null, null],
  ["Cat.", null, null],
  ["Nouveau", null, null],
  ["", null, null],
];

// Table partagée : libellé de colonne → colonne bébé (isInfantColumn), site ET API.
export const INFANT_COLUMN_CASES = [
  ["bebe", true],
  ["Bébé", true],
  ["BB 0-1,99", true],
  ["Baby 1-2", true],
  ["Infant", true],
  ["-12 ans", false],
  ["Double", false],
  ["Bébé confort", true],
  ["Bebe-12", true],
  ["Bébés", true],
  ["BBQ", false],
  ["Infantile", false],
];

// Table partagée : libellé de colonne → tranche d'âge enfant (childBand), site ET API.
export const CHILD_BAND_CASES = [
  ["2–5 ans", { min: 2, max: 5 }],
  ["Enfant 6-11 ans", { min: 6, max: 11 }],
  ["Enfant 2 à 11,99 ans", { min: 2, max: 11 }],
  ["ENF 2-4,99", { min: 2, max: 4 }],
  ["ENF 5-11,99", { min: 5, max: 11 }],
  ["CHD 2-11.99", { min: 2, max: 11 }],
  ["Child 2-11", { min: 2, max: 11 }],
  ["Enfants (6-12)", { min: 6, max: 12 }],
  ["Baby 1-2", null],
  ["-5 Ans ", { min: 0, max: 4 }],
  ["-12 ans", { min: 0, max: 11 }],
  ["Moins de 12 ans", { min: 0, max: 11 }],
  ["Enfant (< 6 ans)", { min: 0, max: 5 }],
  ["bebe", null],
  ["Single -5%", null],
  ["Double", null],
  ["TRIPLE (avec extra bed)", null],
  ["DBL / pers.", null],
  ["", null],
];
