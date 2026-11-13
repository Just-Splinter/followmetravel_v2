/** « 1 voyageur », « 3 voyageurs » dans la langue courante (`t` de useLocale). */
export const travelersLabel = (t, n) => `${n} ${t(Number(n) === 1 ? "bk_traveler" : "bk_travelers")}`;
