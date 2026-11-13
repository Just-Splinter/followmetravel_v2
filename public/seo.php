<?php
/**
 * SEO dynamique du site public (cPanel / Apache + PHP 7.4+).
 *
 * public/.htaccess envoie ici les pages publiques gérées (/, /search, /omra,
 * /contact, /voyages/*, /voyages-organises/*), /sitemap.xml, le fichier de
 * clé IndexNow (/<clé>.txt) et les liens courts des réseaux sociaux
 * (/go/<code>, jamais en cache). Pour une page, le rendu pour les robots (balises
 * <head> + contenu texte) est demandé à l'API (GET /v1/seo/snapshot) puis
 * injecté dans la coquille SPA app.html, exactement comme scripts/prerender.mjs.
 * React remplace ce contenu au chargement.
 *
 *  - Cache fichier de 5 minutes, hors de public_html (../seo-cache, sinon le
 *    dossier temporaire), nom de fichier = hash du chemin.
 *  - API injoignable : dernier rendu en cache (jusqu'à 24 h), sinon la page
 *    pré-rendue au build, sinon app.html. Jamais de page blanche.
 *  - URL de l'API : seo-config.php, écrit au build par scripts/prerender.mjs.
 */

const SEO_TTL = 300;          // fraîcheur du cache (s)
const SEO_STALE_TTL = 86400;  // rendu périmé accepté si l'API ne répond pas (s)
const SEO_TIMEOUT = 3;        // délai maximal d'un appel à l'API (s)

/* ── Configuration ──────────────────────────────────────────────────── */

function seo_api_url(): string
{
    $file = __DIR__ . '/seo-config.php';
    if (!is_file($file)) {
        return '';
    }
    $config = include $file;
    $url = is_array($config) && isset($config['api']) && is_string($config['api']) ? rtrim($config['api'], '/') : '';
    return preg_match('#^https?://[^\s"\'<>]+$#', $url) ? $url : '';
}

/* ── Cache fichier ──────────────────────────────────────────────────── */

function seo_cache_dir(): ?string
{
    static $dir = false;
    if ($dir !== false) {
        return $dir;
    }
    $candidates = [dirname(__DIR__) . '/seo-cache', rtrim(sys_get_temp_dir(), '/\\') . '/fmt-seo-cache'];
    foreach ($candidates as $candidate) {
        if ((@is_dir($candidate) || @mkdir($candidate, 0700, true)) && @is_writable($candidate)) {
            return $dir = $candidate;
        }
    }
    return $dir = null;
}

/** Nom de fichier : hash de la clé, jamais le chemin demandé lui-même. */
function seo_cache_file(string $key): ?string
{
    $dir = seo_cache_dir();
    return $dir === null ? null : $dir . '/' . hash('sha256', $key) . '.json';
}

/** Valeur en cache plus récente que $maxAge secondes, sinon null. */
function seo_cache_get(string $key, int $maxAge)
{
    $file = seo_cache_file($key);
    if ($file === null || !is_file($file)) {
        return null;
    }
    $raw = @file_get_contents($file);
    $entry = is_string($raw) ? json_decode($raw, true) : null;
    if (!is_array($entry) || !isset($entry['at'], $entry['key']) || $entry['key'] !== $key || !array_key_exists('data', $entry)) {
        return null;
    }
    return time() - (int) $entry['at'] <= $maxAge ? $entry['data'] : null;
}

function seo_cache_put(string $key, $data): void
{
    $file = seo_cache_file($key);
    if ($file === null) {
        return;
    }
    $json = json_encode(['at' => time(), 'key' => $key, 'data' => $data], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if ($json === false) {
        return;
    }
    // Écriture atomique : un lecteur concurrent ne voit jamais un fichier à moitié écrit.
    $tmp = $file . '.' . bin2hex(random_bytes(4)) . '.tmp';
    if (@file_put_contents($tmp, $json, LOCK_EX) !== false) {
        if (!@rename($tmp, $file)) {
            @unlink($tmp);
        }
    }
}

/* ── Appel à l'API ──────────────────────────────────────────────────── */

/**
 * GET → [code HTTP, corps], ou null si l'API ne répond pas (cURL, sinon file_get_contents).
 * $extraHeaders : lignes « Nom: valeur » déjà nettoyées (lien court /go).
 */
function seo_http_get(string $url, array $extraHeaders = []): ?array
{
    $headers = array_merge(['Accept: application/json, application/xml, text/plain', 'X-Seo-Proxy: cpanel'], $extraHeaders);
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        if ($ch === false) {
            return null;
        }
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => SEO_TIMEOUT,
            CURLOPT_TIMEOUT => SEO_TIMEOUT,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_USERAGENT => 'fmt-seo-proxy/1.0',
            CURLOPT_ENCODING => '',
        ]);
        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $failed = curl_errno($ch) !== 0;
        curl_close($ch);
        return ($failed || !is_string($body)) ? null : [$status, $body];
    }
    if (!filter_var(ini_get('allow_url_fopen'), FILTER_VALIDATE_BOOLEAN)) {
        return null;
    }
    $context = stream_context_create(['http' => [
        'method' => 'GET',
        'timeout' => SEO_TIMEOUT,
        'ignore_errors' => true, // corps et code HTTP même pour un 404
        'follow_location' => 0,
        'header' => implode("\r\n", array_merge($headers, ['User-Agent: fmt-seo-proxy/1.0'])) . "\r\n",
    ]]);
    $body = @file_get_contents($url, false, $context);
    if (!is_string($body)) {
        return null;
    }
    $responseHeaders = function_exists('http_get_last_response_headers')
        ? (http_get_last_response_headers() ?: [])
        : ($http_response_header ?? []);
    $status = 0;
    foreach ($responseHeaders as $line) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $line, $m)) {
            $status = (int) $m[1]; // le dernier statut (après une éventuelle redirection)
        }
    }
    return [$status, $body];
}

/**
 * Valeur de l'API, avec cache : frais (5 min), sinon appel, sinon périmé (24 h).
 * $parse(code, corps) renvoie la valeur à mettre en cache, ou null si la réponse est inutilisable.
 */
function seo_fetch(string $key, string $url, callable $parse, string &$source)
{
    $fresh = seo_cache_get($key, SEO_TTL);
    if ($fresh !== null) {
        $source = 'cache';
        return $fresh;
    }
    if ($url !== '') {
        $res = seo_http_get($url);
        $value = $res === null ? null : $parse($res[0], $res[1]);
        if ($value !== null) {
            seo_cache_put($key, $value);
            $source = 'api';
            return $value;
        }
    }
    $stale = seo_cache_get($key, SEO_STALE_TTL);
    if ($stale !== null) {
        $source = 'stale';
        return $stale;
    }
    return null;
}

/* ── Réponses ───────────────────────────────────────────────────────── */

function seo_headers(int $status, string $type, string $source): void
{
    http_response_code($status);
    header('Content-Type: ' . $type);
    header('Cache-Control: no-cache');
    header('X-Seo-Source: ' . $source);
}

/** Coquille SPA (app.html, avec les marqueurs seo:start / #root), ou null. */
function seo_shell(): ?string
{
    $html = @file_get_contents(__DIR__ . '/app.html');
    return is_string($html) && strpos($html, '<!-- seo:start') !== false && strpos($html, '<div id="root"></div>') !== false ? $html : null;
}

/** Fichier pré-rendu au build pour ce chemin (déjà validé), dans public_html uniquement. */
function seo_static_file(string $path): ?string
{
    $rel = $path === '/' ? 'index.html' : ltrim($path, '/') . '.html';
    $root = realpath(__DIR__);
    $real = realpath(__DIR__ . '/' . $rel);
    if ($root === false || $real === false || !is_file($real)) {
        return null;
    }
    return strpos($real, $root . DIRECTORY_SEPARATOR) === 0 ? $real : null;
}

/** Jamais de page blanche : pré-rendu, sinon coquille SPA, sinon page minimale. */
function seo_fallback(string $path, string $reason): void
{
    foreach ([seo_static_file($path), __DIR__ . '/app.html', __DIR__ . '/index.html'] as $file) {
        if ($file !== null && is_file($file)) {
            seo_headers(200, 'text/html; charset=utf-8', $reason);
            readfile($file);
            return;
        }
    }
    seo_headers(503, 'text/html; charset=utf-8', 'none');
    header('Retry-After: 60');
    echo '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        . '<title>Follow Me Travel</title><meta name="robots" content="noindex"></head>'
        . '<body style="font-family:system-ui,sans-serif;max-width:640px;margin:15vh auto;padding:0 20px">'
        . '<h1>Follow Me Travel</h1><p>Le site est momentanément indisponible. Merci de réessayer dans quelques instants.</p></body></html>';
}

/** Rendu de l'API injecté dans la coquille, comme render() de scripts/prerender.mjs. */
function seo_page(string $path, string $api): void
{
    $shell = seo_shell();
    if ($shell === null) {
        seo_fallback($path, 'static');
        return;
    }
    $source = 'none';
    $snap = seo_fetch(
        'snap:' . $path,
        $api === '' ? '' : $api . '/v1/seo/snapshot?path=' . rawurlencode($path),
        static function (int $status, string $body) {
            if ($status !== 200) {
                return null;
            }
            $data = json_decode($body, true);
            $ok = is_array($data) && in_array($data['status'] ?? null, [200, 404], true)
                && is_string($data['head'] ?? null) && is_string($data['body'] ?? null) && $data['head'] !== '';
            return $ok ? ['status' => $data['status'], 'head' => $data['head'], 'body' => $data['body']] : null;
        },
        $source
    );
    if ($snap === null) {
        seo_fallback($path, 'static');
        return;
    }
    $count = 0;
    $html = preg_replace_callback('/<!-- seo:start[\s\S]*?<!-- seo:end -->/', static function () use ($snap) {
        return $snap['head'];
    }, $shell, 1, $count);
    $root = '<div id="root"></div>';
    $at = is_string($html) ? strpos($html, $root) : false;
    if (!$count || $at === false) {
        seo_fallback($path, 'static');
        return;
    }
    $html = substr_replace($html, '<div id="root">' . $snap['body'] . '</div>', $at, strlen($root));
    // 404 : la coquille SPA est servie quand même (React affiche sa page « introuvable »).
    seo_headers($snap['status'] === 404 ? 404 : 200, 'text/html; charset=utf-8', $source);
    echo $html;
}

function seo_sitemap(string $api): void
{
    $source = 'none';
    $xml = seo_fetch('sitemap', $api === '' ? '' : $api . '/v1/seo/sitemap.xml', static function (int $status, string $body) {
        return $status === 200 && strpos($body, '<urlset') !== false ? $body : null;
    }, $source);
    if (is_string($xml)) {
        seo_headers(200, 'application/xml; charset=utf-8', $source);
        echo $xml;
        return;
    }
    $file = __DIR__ . '/sitemap.xml'; // sitemap du build
    if (is_file($file)) {
        seo_headers(200, 'application/xml; charset=utf-8', 'static');
        readfile($file);
        return;
    }
    seo_headers(503, 'text/plain; charset=utf-8', 'none');
    header('Retry-After: 300');
    echo 'Sitemap momentanément indisponible.';
}

function seo_indexnow_key(string $key, string $api): void
{
    $source = 'none';
    $missing = false;
    $value = seo_fetch('indexnow:' . $key, $api === '' ? '' : $api . '/v1/seo/indexnow/' . $key . '.txt', static function (int $status, string $body) use ($key, &$missing) {
        if ($status === 404) {
            $missing = true;
        }
        return $status === 200 && trim($body) === $key ? $key : null;
    }, $source);
    if (is_string($value)) {
        seo_headers(200, 'text/plain; charset=utf-8', $source);
        echo $value;
        return;
    }
    seo_headers($missing ? 404 : 503, 'text/plain; charset=utf-8', 'none');
    echo $missing ? 'Introuvable.' : 'Momentanément indisponible.';
}

/* ── Lien court des réseaux sociaux (/go/<code>) ───────────────────── */

/** Valeur d'en-tête sûre : sans caractère de contrôle (pas d'injection d'en-tête), tronquée. */
function seo_header_value($value, int $max): string
{
    return is_string($value) ? substr((string) preg_replace('/[\x00-\x1F\x7F]/', '', $value), 0, $max) : '';
}

/** Nom d'hôte sans « www. » ni port, en minuscules. */
function seo_bare_host(string $host): string
{
    return preg_replace('#^www\.#', '', strtolower((string) preg_replace('#:\d+$#', '', $host)));
}

/**
 * Destination acceptée : https sur le domaine du site (seo-config.php « site »,
 * sinon l'hôte de la requête). Jamais un autre domaine : le lien court ne
 * doit pas devenir une redirection ouverte, même si l'API répondait mal.
 */
function seo_go_allowed(string $url): bool
{
    if ($url === '' || strlen($url) > 2000 || preg_match('/[\x00-\x20\x7F]/', $url)) {
        return false;
    }
    $parts = parse_url($url);
    if (!is_array($parts) || ($parts['scheme'] ?? '') !== 'https' || !isset($parts['host']) || isset($parts['user']) || isset($parts['pass'])) {
        return false;
    }
    $file = __DIR__ . '/seo-config.php';
    $config = is_file($file) ? include $file : null;
    $site = is_array($config) && is_string($config['site'] ?? null) ? (string) parse_url($config['site'], PHP_URL_HOST) : '';
    if ($site === '') {
        $site = isset($_SERVER['HTTP_HOST']) && is_string($_SERVER['HTTP_HOST']) && preg_match('#^[a-z0-9.-]+(:\d+)?$#i', $_SERVER['HTTP_HOST'])
            ? $_SERVER['HTTP_HOST'] : '';
    }
    return $site !== '' && seo_bare_host($parts['host']) === seo_bare_host($site);
}

/**
 * /go/<code> : l'API compte le clic (IP, navigateur et référent transmis pour
 * être hachés, jamais stockés en clair) et renvoie la page avec ses utm_*.
 * Aucun cache : chaque clic compte. Code inconnu, API injoignable ou réponse
 * douteuse : redirection vers l'accueil.
 */
function seo_go(string $code, string $api): void
{
    $target = null;
    if ($api !== '') {
        $res = seo_http_get($api . '/v1/social/go/' . $code, [
            'X-Go-Ip: ' . seo_header_value($_SERVER['REMOTE_ADDR'] ?? '', 64),
            'X-Go-Ua: ' . seo_header_value($_SERVER['HTTP_USER_AGENT'] ?? '', 400),
            'X-Go-Referer: ' . seo_header_value($_SERVER['HTTP_REFERER'] ?? '', 400),
        ]);
        if ($res !== null && $res[0] === 200) {
            $data = json_decode($res[1], true);
            $url = is_array($data) && is_string($data['url'] ?? null) ? $data['url'] : '';
            if (seo_go_allowed($url)) {
                $target = $url;
            }
        }
    }
    http_response_code(302);
    header('Location: ' . ($target ?? '/'));
    header('Cache-Control: no-store, max-age=0');
    header('X-Robots-Tag: noindex');
    header('X-Seo-Source: ' . ($target === null ? 'go-home' : 'go'));
}

/* ── Aiguillage (liste blanche de chemins) ──────────────────────────── */

function seo_main(): void
{
    $uri = isset($_SERVER['REQUEST_URI']) && is_string($_SERVER['REQUEST_URI']) ? $_SERVER['REQUEST_URI'] : '/';
    $path = parse_url($uri, PHP_URL_PATH);
    $path = is_string($path) && $path !== '' ? rawurldecode($path) : '/';
    if (strlen($path) > 300) {
        $path = '/invalide';
    }
    $api = seo_api_url();

    if (preg_match('#^/(?:search|omra|contact)?$#', $path)
        || preg_match('#^/voyages/[A-Za-z0-9][A-Za-z0-9._-]{0,63}(?:/[a-z0-9-]{0,80})?$#', $path)
        || preg_match('#^/voyages-organises/[a-z0-9-]{1,80}$#', $path)) {
        seo_page($path, $api);
        return;
    }
    if ($path === '/sitemap.xml') {
        seo_sitemap($api);
        return;
    }
    if (preg_match('#^/([a-f0-9]{32})\.txt$#', $path, $m)) {
        seo_indexnow_key($m[1], $api);
        return;
    }
    if (strpos($path, '/go/') === 0) {
        // Liste blanche stricte du code ; tout autre /go/… part sur l'accueil sans appeler l'API.
        if (preg_match('#^/go/([0-9A-Za-z]{6,8})$#', $path, $m)) {
            seo_go($m[1], $api);
        } else {
            seo_go('', '');
        }
        return;
    }
    // Hors liste blanche : la coquille SPA, comme la règle générale du .htaccess.
    seo_fallback('/app', 'shell');
}

try {
    seo_main();
} catch (Throwable $e) {
    // Dernier filet : une erreur PHP ne doit jamais produire une page blanche.
    if (!headers_sent()) {
        seo_fallback('/app', 'error'); // coquille SPA (app.html)
    }
}
