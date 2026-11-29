#!/bin/bash
# Mise en ligne du site et du dashboard (build Vite) sur un compte cPanel, par l'API cPanel.
# Voir docs/deploiement-web-cpanel.md. Le jeton est lu dans un fichier, jamais affiché.
#
#   CPANEL_USER=<compte> scripts/deploy-cpanel.sh            # build + mise en ligne
#   CPANEL_USER=<compte> DRY_RUN=1 scripts/deploy-cpanel.sh  # build + archive, sans rien envoyer
#
# Variables :
#   CPANEL_USER        compte cPanel (obligatoire)
#   CPANEL_URL         https://asfari.ma:2083 par défaut ; tant que le certificat du service cPanel
#                      d'asfari.ma est expiré : https://host.belsemtech.com:2083 (nom du serveur)
#   CPANEL_TOKEN_FILE  ~/.ssh/cpanel_token_asfari.txt par défaut (cPanel › Sécurité › Gérer les jetons d'API)
#   SITE_URL           https://www.asfari.ma par défaut (contrôle de version.json à la fin)
#   SKIP_BUILD=1       réutiliser dist/ tel quel
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
: "${CPANEL_USER:?CPANEL_USER manquant (compte cPanel)}"
CPANEL_URL="${CPANEL_URL:-https://asfari.ma:2083}"
CPANEL_TOKEN_FILE="${CPANEL_TOKEN_FILE:-$HOME/.ssh/cpanel_token_asfari.txt}"
SITE_URL="${SITE_URL:-https://www.asfari.ma}"
HOME_DIR="/home/$CPANEL_USER"
STAMP="$(date +%Y%m%d-%H%M)"
BK="$HOME_DIR/backups/front-$STAMP"
ZIP="front-$STAMP.zip"

# 1. Build (vite + prérendu) et contrôles de dist/.
if [ "${SKIP_BUILD:-}" != "1" ]; then
  npm run build 2>&1 | tail -2
fi
for f in index.html .htaccess seo.php seo-config.php version.json sw.js manifest.webmanifest; do
  [ -f "dist/$f" ] || { echo "dist/$f manquant : arrêt"; exit 1; }
done
if grep -rlqE "sk-[A-Za-z0-9]{20,}" dist; then echo "clé secrète trouvée dans dist/ : arrêt"; exit 1; fi
grep -q "asfari.ma" dist/seo-config.php || echo "attention : seo-config.php ne cite pas asfari.ma ($(tr -d '\n' < dist/seo-config.php | cut -c1-160))"

# 2. Archive du contenu de dist/ (sans les vidéos non suivies de public/).
python -I - "$ZIP" <<'PY'
import os, sys, zipfile
out = sys.argv[1]; n = 0
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for d, _, files in os.walk("dist"):
        for f in files:
            p = os.path.join(d, f); rel = os.path.relpath(p, "dist").replace(os.sep, "/")
            if rel.lower().endswith(".mp4") and rel.startswith("WhatsApp Video"):
                continue
            z.write(p, rel); n += 1
print(out, n, "fichiers")
PY
if [ "${DRY_RUN:-}" = "1" ]; then echo "DRY_RUN : archive $ZIP prête, rien n'a été envoyé"; exit 0; fi

# 3. API cPanel (jeton jamais affiché).
[ -f "$CPANEL_TOKEN_FILE" ] || { echo "jeton introuvable : $CPANEL_TOKEN_FILE"; exit 1; }
T="$(tr -d '\r\n ' < "$CPANEL_TOKEN_FILE")"
H="Authorization: cpanel $CPANEL_USER:$T"
api2() { curl -sS -H "$H" "$CPANEL_URL/json-api/cpanel?cpanel_jsonapi_user=$CPANEL_USER&cpanel_jsonapi_apiversion=2&cpanel_jsonapi_module=Fileman&$1"; }
uapi() { curl -sS -H "$H" "$CPANEL_URL/execute/$1"; }
# Python sous Windows écrit des fins de ligne CRLF : les \r sont retirés (sinon URL mal formées).
res() { python -I -c "import sys,json; print((json.load(sys.stdin)['cpanelresult'].get('data') or [{}])[0].get('result'))" | tr -d '\r'; }
files_in() { uapi "Fileman/list_files?dir=$1" | python -I -c "import sys,json; d=json.load(sys.stdin); [print(f['file']) for f in (d.get('data') or []) if f.get('type')=='file']" | tr -d '\r'; }

uapi "Fileman/list_files?dir=public_html" | python -I -c "import sys,json; d=json.load(sys.stdin); sys.exit(0 if d.get('status')==1 else 1)" \
  || { echo "accès cPanel refusé (compte, jeton ou URL) : arrêt"; exit 1; }

# 4. Sauvegarde de l'existant (compte neuf : rien à sauvegarder).
EXISTING="$(files_in public_html)"
api2 "cpanel_jsonapi_func=mkdir&path=$HOME_DIR&name=backups" >/dev/null || true
api2 "cpanel_jsonapi_func=mkdir&path=$HOME_DIR/backups&name=front-$STAMP" >/dev/null
api2 "cpanel_jsonapi_func=mkdir&path=$HOME_DIR&name=deploy" >/dev/null || true
saved=0; wanted=0
for f in index.html .htaccess seo.php seo-config.php version.json sw.js app.html sitemap.xml; do
  echo "$EXISTING" | grep -qxF "$f" || continue
  wanted=$((wanted + 1))
  r="$(api2 "cpanel_jsonapi_func=fileop&op=copy&sourcefiles=$HOME_DIR/public_html/$f&destfiles=$BK/$f&doubledecode=0" | res)"
  [ "$r" = "1" ] && saved=$((saved + 1))
done
echo "sauvegarde : $saved/$wanted fichiers dans $BK"
[ "$saved" = "$wanted" ] || { echo "sauvegarde incomplète : arrêt"; exit 1; }

# 5. Envoi et extraction par-dessus public_html.
uapi_upload="$(curl -sS -H "$H" -F "dir=deploy" -F "overwrite=1" -F "file-1=@$ZIP" "$CPANEL_URL/execute/Fileman/upload_files")"
echo "$uapi_upload" | python -I -c "import sys,json; d=json.load(sys.stdin); print('envoi', d.get('status')); sys.exit(0 if d.get('status')==1 else 1)"
api2 "cpanel_jsonapi_func=fileop&op=extract&sourcefiles=$HOME_DIR/deploy/$ZIP&destfiles=$HOME_DIR/public_html&doubledecode=0" \
  | python -I -c "import sys,json; r=json.load(sys.stdin)['cpanelresult']; d=(r.get('data') or [{}])[0]; print('extraction', d.get('result'), '· fichiers :', (d.get('output') or '').count('inflating'))"

# 6. Anciens assets versionnés → sauvegarde (des onglets ouverts peuvent encore les demander).
OLD="$(comm -23 <(files_in public_html/assets | sort) <(ls dist/assets | tr -d '\r' | sort))"
if [ -n "$OLD" ]; then
  api2 "cpanel_jsonapi_func=mkdir&path=$BK&name=assets-old" >/dev/null
  moved=0
  for f in $OLD; do
    r="$(api2 "cpanel_jsonapi_func=fileop&op=move&sourcefiles=$HOME_DIR/public_html/assets/$f&destfiles=$BK/assets-old/$f&doubledecode=0" | res)"
    [ "$r" = "1" ] && moved=$((moved + 1))
  done
  echo "anciens assets déplacés : $moved"
fi

# 7. Ménage et contrôle de la version en ligne.
api2 "cpanel_jsonapi_func=fileop&op=unlink&sourcefiles=$HOME_DIR/deploy/$ZIP&doubledecode=0" >/dev/null
rm -f "$ZIP"
echo "build local  : $(cat dist/version.json)"
echo "build en ligne : $(curl -sS "$SITE_URL/version.json?n=$RANDOM" || echo 'injoignable')"
echo "sauvegarde : $BK"
