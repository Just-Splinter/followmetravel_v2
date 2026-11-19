# Image du site + dashboard de recette : nginx non privilégié, build Vite déjà fait.
# Construction (depuis la racine du dépôt) : voir infra/web-recette/README.md.
FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY infra/web-recette/nginx.conf /etc/nginx/conf.d/default.conf
COPY dist-recette/ /usr/share/nginx/html/
EXPOSE 8080
