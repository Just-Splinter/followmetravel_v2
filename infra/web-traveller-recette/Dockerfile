# Image de Follow Me Traveller (recette) : nginx non privilégié, build Vite déjà fait.
# Construction (depuis la racine du dépôt) : voir infra/web-traveller-recette/README.md.
FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY infra/web-traveller-recette/nginx.conf /etc/nginx/conf.d/default.conf
COPY dist-traveller/ /usr/share/nginx/html/
EXPOSE 8080
