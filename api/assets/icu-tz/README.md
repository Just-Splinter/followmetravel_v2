# Fuseaux horaires ICU à jour (tzdata 2026c)

Le Maroc est passé à l'heure GMT permanente (UTC+0) le 20 septembre 2026 (décret n° 2.26.530).
Le changement est dans la base IANA depuis la version **2026c**. Node 22.20 embarque ICU 77.1
avec tzdata **2025b**, qui place encore `Africa/Casablanca` à UTC+1. Résultat : de 23 h à minuit,
l'API comptait le lendemain (jour de caisse, échéances, « J-x » des départs, tâches du matin).

ICU lit ces fichiers à la place des siens quand `ICU_TIMEZONE_FILES_DIR` désigne ce dossier
(voir `api/Dockerfile`). Le test `test/icu-tz.test.ts` vérifie qu'ils sont bien pris en compte.

Source : <https://github.com/unicode-org/icu-data/tree/main/tzdata/icunew/2026c/44/le>
(format 44, little-endian, compatible avec ICU 77).

| Fichier | SHA-256 |
|---|---|
| metaZones.res | 5b484c7f02c99d5164208ce84e18fba67c6314d77cf60503e2b19f708b66c6da |
| timezoneTypes.res | 0bcae5adb34aed6e06c839dd5f516667e721e899deebf573ca29fb3b903ddb74 |
| windowsZones.res | b8c3a7adb94fd659f8203ee4af4dc72a4e6b14566baac1855c493096f337184b |
| zoneinfo64.res | d8811abef074193b1f2785eda79b8d9c4b816f352a3234e8df457ae80814588d |

Mise à jour : remplacer les quatre fichiers par ceux de la nouvelle version
(`tzdata/icunew/<version>/44/le/`), puis mettre à jour ce tableau et le test. Quand l'image passe à
un Node dont `process.versions.tz` est au moins aussi récent, ce dossier peut être retiré.
