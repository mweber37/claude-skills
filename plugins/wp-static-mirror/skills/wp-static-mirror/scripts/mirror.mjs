#!/usr/bin/env node
// wp-static-mirror – Spiegelt eine WordPress-Website als statische HTML-Kopie.
//
// Phasen (einzeln oder "all"):
//   node mirror.mjs crawl   --url https://www.example.com --out ./static [--max-pages 300]
//   node mirror.mjs assets  --out ./static
//   node mirror.mjs rewrite --out ./static [--strip "cookie-notice,borlabs,complianz"]
//   node mirror.mjs check   --out ./static
//   node mirror.mjs all     --url https://www.example.com --out ./static [--max-pages 300] [--strip ...]
//
// Zustand liegt in <out>/.mirror/ (pages.json, assets.json, config.json) –
// jede Phase ist einzeln wiederholbar, Downloads werden übersprungen wenn vorhanden.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';

// HTML-Entities dekodieren, BEVOR URLs extrahiert/geprüft werden: &#038;/&amp;
// enthalten ";" bzw. "#" – Extraktion oder Splits mitten in der Entity erzeugen
// sonst falsche Dateinamen (404 im Browser) oder falsch-positive Checks.
function decodeEntities(s) { return s.replace(/&#0?38;/g, '&').replace(/&amp;/g, '&'); }

// ---------- CLI ----------
const args = process.argv.slice(2);
const PHASE = args[0] && !args[0].startsWith('--') ? args[0] : 'all';
function arg(name, dflt) {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
}
const OUT = resolve(arg('out', './static-mirror'));
const MAX_PAGES = parseInt(arg('max-pages', '300'), 10);
const STRIP = (arg('strip', '') || '').split(',').map(s => s.trim()).filter(Boolean);
const STATE = join(OUT, '.mirror');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

// ---------- Zustand ----------
function loadJson(f, dflt) { try { return JSON.parse(readFileSync(join(STATE, f), 'utf8')); } catch { return dflt; } }
function saveJson(f, data) { mkdirSync(STATE, { recursive: true }); writeFileSync(join(STATE, f), JSON.stringify(data, null, 1)); }

let config = loadJson('config.json', null);
if (arg('url', null)) {
  const u = new URL(arg('url'));
  config = { startUrl: u.href, host: u.host };
  saveJson('config.json', config);
}
if (!config) {
  // "check" arbeitet rein auf dem Dateisystem und braucht weder URL noch State –
  // so bleibt die Prüfung auch möglich, wenn .mirror/ gelöscht wurde
  if (PHASE === 'check') config = { startUrl: 'https://example.invalid/', host: 'example.invalid' };
  else { console.error('Fehler: --url fehlt (beim ersten Aufruf nötig).'); process.exit(1); }
}
const HOST = config.host;
const HOST_RE = HOST.replace(/^www\./, '').replace(/\./g, '\\.');
// eigene Domain mit und ohne www akzeptieren
const OWN_HOST = new RegExp(`^(www\\.)?${HOST_RE}$`);

// pages: { "/pfad/": "pfad/index.html" }   assets: { "<normUrl>": {local, fetchUrl} }
const pages = new Map(Object.entries(loadJson('pages.json', {})));
const assets = new Map(Object.entries(loadJson('assets.json', {})));

// ---------- URL-Helfer ----------
const ASSET_EXT = /\.(css|js|mjs|png|jpe?g|gif|svg|webp|avif|ico|cur|woff2?|ttf|otf|eot|mp4|webm|mp3|ogg|pdf)$/i;
const FONT_HOSTS = /^(fonts\.googleapis\.com|fonts\.gstatic\.com|use\.fontawesome\.com|secure\.gravatar\.com|ajax\.googleapis\.com|cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|unpkg\.com|s[0-9]\.wp\.com)$/;
// Bewusst NICHT lokalisieren: Adobe Fonts (Lizenz verbietet Self-Hosting, Kit ist
// domaingebunden), Tracking-/Analytics-Endpunkte (Umgang klärt der Nutzer-Checkpoint)
// sowie Spamschutz-/Captcha-Dienste (Fingerprinting; lokalisiert ohnehin funktionslos).
const KEEP_EXTERNAL = /(^|\.)?(use\.typekit\.net|p\.typekit\.net|typekit\.com|stats\.wp\.com|pixel\.wp\.com|google-analytics\.com|googletagmanager\.com|matomo|analytics|cleantalk\.org|recaptcha\.net|hcaptcha\.com|challenges\.cloudflare\.com)/i;

function normalize(u) {
  let s = u.replace(/&#0?38;/g, '&').replace(/&amp;/g, '&').replace(/[.,;]+$/, '');
  if (s.startsWith('//')) s = 'https:' + s;
  s = s.replace(/^http:\/\//, 'https://');
  return s;
}

// Query-Parameter -> eindeutiger Dateinamens-Suffix (Cache-Buster ver/ssl/minify zählen nicht)
function querySuffix(qs) {
  const p = new URLSearchParams(qs || '');
  for (const drop of ['ver', 'ssl', 'minify', 'cache', 'time', 'nocache']) p.delete(drop);
  const parts = [];
  for (const [k, v] of [...p.entries()].sort()) parts.push(`${k}-${v.replace(/[^0-9a-zA-Z]+/g, 'x').substring(0, 40)}`);
  return parts.length ? '.' + parts.join('.') : '';
}

function withSuffix(path, suffix) {
  if (!suffix) return path;
  return ASSET_EXT.test(path) ? path.replace(/(\.[a-zA-Z0-9]+)$/, `${suffix}$1`) : path + suffix;
}

function sanitize(p) {
  // Windows-inkompatible Zeichen in Dateipfaden ersetzen
  return decodeURIComponent(p).replace(/[:*?"<>|]/g, '_');
}

// normalisierte URL -> { local, fetchUrl } oder null wenn kein spiegelbares Asset
function classifyAsset(nu) {
  let url;
  try { url = new URL(nu); } catch { return null; }
  if (KEEP_EXTERNAL.test(url.host)) return null;
  const path = url.pathname, qs = url.search.replace(/^\?/, '');
  let local = null;
  let m;
  if ((m = url.host.match(/^i[0-9]\.wp\.com$/))) {
    // Jetpack-Photon-CDN: i0.wp.com/<echter-host>/<pfad>?fit=...
    const inner = path.replace(/^\//, '');
    const slash = inner.indexOf('/');
    if (slash < 0) return null;
    const innerHost = inner.substring(0, slash), innerPath = inner.substring(slash);
    local = OWN_HOST.test(innerHost)
      ? withSuffix(innerPath, querySuffix(qs))
      : `ext/${innerHost}${withSuffix(innerPath, querySuffix(qs))}`;
  } else if (url.host === 'c0.wp.com') {
    // Jetpack-Asset-CDN: /c/<wp-ver>/<pfad> oder /p/<plugin>/<ver>/<pfad>
    if ((m = path.match(/^\/c\/[0-9.]+(\/.+)$/))) local = m[1];
    else if ((m = path.match(/^\/p\/([a-z0-9-]+)\/[0-9.]+(\/.+)$/))) local = `/wp-content/plugins/${m[1]}${m[2]}`;
    else return null;
  } else if (OWN_HOST.test(url.host)) {
    if (/^\/(wp-content|wp-includes)\//.test(path) || ASSET_EXT.test(path)) local = withSuffix(path, querySuffix(qs));
    else return null;
  } else if (FONT_HOSTS.test(url.host) || ASSET_EXT.test(path)) {
    local = `ext/${url.host}${withSuffix(path, querySuffix(qs))}`;
  } else return null;
  local = sanitize(local.replace(/^\//, ''));
  if (!local || local.endsWith('/')) return null;
  // Verzeichnis-URLs ohne Dateiendung sind keine Dateien (Ausnahme: ext/-Bucket, Endung wird nachgereicht)
  if (!ASSET_EXT.test(local) && !local.startsWith('ext/')) return null;
  return { local, fetchUrl: nu };
}

// Seiten-URL -> kanonischer Pfad ("/about/") oder null wenn keine spiegelbare Seite
function classifyPage(nu) {
  let url;
  try { url = new URL(nu); } catch { return null; }
  if (!OWN_HOST.test(url.host)) return null;
  let p = url.pathname;
  if (url.search) return null;                       // ?s=, ?p=, ?replytocom= usw. nicht spiegeln
  if (ASSET_EXT.test(p)) return null;
  if (/wp-admin|wp-login|wp-json|xmlrpc|\/feed\/?$|trackback|\.(php|xml|txt)$/.test(p)) return null;
  if (!p.endsWith('/')) p += '/';
  return p;
}

function pageOut(pagePath) { return pagePath === '/' ? 'index.html' : sanitize(pagePath.replace(/^\/|\/$/g, '')) + '/index.html'; }

// ---------- Download ----------
async function fetchBin(url, tries = 4, ua = UA) {
  for (let i = 1; i <= tries; i++) {
    try {
      const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': ua } });
      if (r.ok) return { buf: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') || '', finalUrl: r.url };
      if (r.status === 404 || r.status === 410) { console.error(`  404: ${url}`); return null; }
      if (r.status === 400 && /i[0-9]\.wp\.com/.test(url)) {
        // Photon liefert für manche Bilder 400 -> Original direkt vom Ursprungs-Host laden
        const m = url.match(/^https:\/\/i[0-9]\.wp\.com\/([^?]+)/);
        if (m) return fetchBin('https://' + m[1], 1);
      }
      throw new Error('HTTP ' + r.status);
    } catch (e) {
      if (i === tries) { console.error(`  FEHLER ${url}: ${e.message}`); return null; }
      // quadratischer Backoff: Massendownloads lösen gern Rate-Limits (429/503) aus,
      // die bei Einzelabruf sofort klappen – kurze Pausen reichen dafür nicht
      await new Promise(r => setTimeout(r, 1000 * i * i));
    }
  }
}

const EXT_BY_TYPE = { 'text/css': '.css', 'text/javascript': '.js', 'application/javascript': '.js', 'font/woff2': '.woff2', 'font/woff': '.woff', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/svg+xml': '.svg', 'image/webp': '.webp' };

async function downloadAssets(entries) {
  const queue = entries.filter(e => !existsSync(join(OUT, e.local)));
  console.log(`Assets zu laden: ${queue.length} (bereits vorhanden: ${entries.length - queue.length})`);
  let done = 0, failed = 0;
  async function worker() {
    while (queue.length) {
      const item = queue.shift();
      let r = await fetchBin(item.fetchUrl);
      // WebP-Content-Negotiation: mancher Server liefert an Browser-UAs WebP-Bytes
      // unter .png/.jpg-URLs aus -> mit neutralem UA erneut laden, um das Original zu bekommen
      if (r && /\.(png|jpe?g|gif)$/i.test(item.local) && r.buf.length > 12 &&
          r.buf.toString('ascii', 0, 4) === 'RIFF' && r.buf.toString('ascii', 8, 12) === 'WEBP') {
        const orig = await fetchBin(item.fetchUrl, 2, 'curl/8');
        if (orig && !(orig.buf.toString('ascii', 0, 4) === 'RIFF')) r = orig;
        else console.error(`  HINWEIS: ${item.local} bleibt WebP (Server liefert kein Original)`);
      }
      if (r) {
        // fehlende Dateiendung anhand Content-Type ergänzen (z. B. fonts.googleapis.com/css)
        if (!ASSET_EXT.test(item.local)) {
          const ext = EXT_BY_TYPE[r.type.split(';')[0].trim()];
          if (ext) { item.local += ext; assets.set(item.fetchUrl, { local: item.local, fetchUrl: item.fetchUrl }); }
        }
        const f = join(OUT, item.local);
        mkdirSync(dirname(f), { recursive: true });
        writeFileSync(f, r.buf);
      } else failed++;
      if (++done % 100 === 0) console.log(`  ${done}/${queue.length + done} ...`);
    }
  }
  await Promise.all(Array.from({ length: 12 }, worker));
  console.log(`  fertig: ${done - failed} ok, ${failed} fehlgeschlagen`);
}

// ---------- Phase: crawl ----------
// ";" ausgeschlossen: WooCommerce-Galerien verketten mehrere Bild-URLs per Semikolon in data-Attributen
const URL_IN_HTML = /(?:https?:)?\/\/[a-z0-9.-]+\/[^"'\s<>)\\,;]*/gi;

function collectAssetUrls(html, pageUrl) {
  // Entities zuerst dekodieren (siehe decodeEntities) – erst dann extrahieren.
  // Attribute mit einfachen UND doppelten Anführungszeichen erfassen: Widgets
  // (z. B. das WP-Archiv-Widget) rendern href='...'.
  const h = decodeEntities(html);
  // absolute + protokoll-relative URLs
  for (const raw of h.match(URL_IN_HTML) || []) {
    const nu = normalize(raw);
    if (!assets.has(nu)) {
      const c = classifyAsset(nu);
      if (c) assets.set(nu, c);
    }
  }
  // wurzel-relative Verweise (src="/wp-content/...")
  for (const m of h.matchAll(/(?:src|href)=(["'])(\/[^"'\/][^"']*)\1/g)) {
    const nu = normalize(new URL(m[2], pageUrl).href);
    if (!assets.has(nu)) {
      const c = classifyAsset(nu);
      if (c) assets.set(nu, c);
    }
  }
  // srcset-Kandidaten
  for (const m of h.matchAll(/srcset=(["'])([^"']+)\1/g)) {
    for (const part of m[2].split(',')) {
      const cand = part.trim().split(/\s+/)[0];
      if (!cand) continue;
      try {
        const nu = normalize(new URL(cand, pageUrl).href);
        if (!assets.has(nu)) { const c = classifyAsset(nu); if (c) assets.set(nu, c); }
      } catch { /* ignorieren */ }
    }
  }
}

// Sitemap als Seed-Quelle: erreicht auch Seiten, die von keiner anderen Seite
// verlinkt sind (Landingpages, Sprachvarianten) – reine Link-BFS übersieht sie.
async function sitemapSeeds() {
  const seeds = new Set();
  for (const cand of ['/sitemap.xml', '/wp-sitemap.xml', '/sitemap_index.xml']) {
    const r = await fetchBin(`https://${HOST}${cand}`, 1);
    if (!r) continue;
    const xml = r.buf.toString('utf8');
    if (!xml.includes('<loc>')) continue;
    const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1]);
    // eine Verschachtelungsebene (Sitemap-Index -> Teil-Sitemaps)
    for (const sub of locs.filter(l => l.endsWith('.xml')).slice(0, 25)) {
      const rs = await fetchBin(sub, 1);
      if (rs) for (const m of rs.buf.toString('utf8').matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) locs.push(m[1]);
    }
    for (const l of locs) {
      if (l.endsWith('.xml')) continue;
      const p = classifyPage(normalize(l));
      if (p) seeds.add(p);
    }
    break;
  }
  return seeds;
}

async function crawl() {
  // Start-Pfad aus --url übernehmen (nicht stumpf '/'), plus Sitemap-Seeds
  const startPath = classifyPage(normalize(config.startUrl)) || '/';
  const queue = [startPath];
  const seen = new Set(queue);
  const sm = await sitemapSeeds();
  for (const p of sm) if (!seen.has(p)) { seen.add(p); queue.push(p); }
  console.log(`Seeds: ${startPath}${sm.size ? ` + ${sm.size} aus der Sitemap` : ' (keine Sitemap gefunden)'}`);
  // Duplikat-Erkennung: manche Sites liefern für jede Seitenzahl HTTP 200 mit
  // identischem Inhalt (/page/247/ == /page/2/) – ohne Erkennung frisst diese
  // Endlos-Pagination das --max-pages-Budget und verdrängt echte Seiten.
  const contentHashes = new Map();
  mkdirSync(join(STATE, 'html'), { recursive: true });
  while (queue.length && pages.size < MAX_PAGES) {
    const pagePath = queue.shift();
    const url = `https://${HOST}${pagePath}`;
    const r = await fetchBin(url);
    if (!r) { console.error(`  Seite nicht ladbar: ${pagePath}`); continue; }
    // Redirect-Ziel als kanonischen Pfad verwenden
    const finalPath = classifyPage(normalize(r.finalUrl)) || pagePath;
    if (pages.has(finalPath)) continue;
    const html = r.buf.toString('utf8');
    if (!/<html/i.test(html.substring(0, 2000))) continue;
    // Hash ohne Kommentare (Cache-Plugins hängen variable Zeitstempel-Kommentare an)
    const hash = createHash('sha1').update(html.replace(/<!--[\s\S]*?-->/g, '')).digest('hex');
    if (contentHashes.has(hash)) {
      console.log(`  WARNUNG: Inhalt identisch mit ${contentHashes.get(hash)} – übersprungen: ${finalPath} (Endlos-Pagination?)`);
      continue;
    }
    contentHashes.set(hash, finalPath);
    pages.set(finalPath, pageOut(finalPath));
    writeFileSync(join(STATE, 'html', pageOut(finalPath).replace(/\//g, '__')), html);
    console.log(`  [${pages.size}] ${finalPath}`);
    collectAssetUrls(html, url);
    // interne Links einsammeln (beide Quote-Stile, Entities dekodiert)
    for (const m of decodeEntities(html).matchAll(/<a\s[^>]*href=(["'])([^"'#]+)[^"']*\1/gi)) {
      let target;
      try { target = normalize(new URL(m[2], url).href); } catch { continue; }
      const pp = classifyPage(target);
      if (pp && !seen.has(pp) && !pages.has(pp)) { seen.add(pp); queue.push(pp); }
    }
  }
  if (queue.length) console.log(`Hinweis: --max-pages ${MAX_PAGES} erreicht, ${queue.length} Seiten nicht gecrawlt.`);
  saveJson('pages.json', Object.fromEntries(pages));
  saveJson('assets.json', Object.fromEntries(assets));
  console.log(`Crawl fertig: ${pages.size} Seiten, ${assets.size} Asset-URLs erkannt.`);
}

// ---------- Phase: assets (inkl. CSS-Referenzen) ----------
function* walkFiles(dir, ext) {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir)) {
    if (e === '.mirror') continue;
    const f = join(dir, e);
    if (statSync(f).isDirectory()) yield* walkFiles(f, ext);
    else if (f.endsWith(ext)) yield f;
  }
}

function localToRemote(localRel) {
  for (const [nu, a] of assets) if (a.local === localRel) return nu;
  return `https://${HOST}/${localRel}`;
}

// Bekannte Laufzeit-Begleitdateien: werden von Skripten dynamisch nachgeladen und sind
// im HTML unsichtbar. Von derselben Quell-Basis holen wie die Hauptdatei — wichtig, weil
// z. B. Jetpack-Carousel den Swiper über jetpackSwiperLibraryPath von der eigenen Domain
// lädt, wo die Datei oft 404 liefert, während die CDN-Basis (c0.wp.com) sie hat.
const COMPANIONS = [
  { wenn: /\/carousel\/jetpack-carousel(\.min)?\.js$/, dateien: ['swiper-bundle.min.js'] },
];

// Elementor bindet Conditional-CSS und die Swiper-Bibliothek nur auf manchen Seiten
// ein, obwohl Popups/Karussells site-weit im Markup stecken. Ohne dialog.min.css
// erscheinen Popups als normaler Inhalt am Seitenende statt als Overlay. Die Dateien
// von derselben Basis wie die vorhandenen Elementor-Assets holen; 404 ist tolerierbar.
const COMPANION_SETS = [
  { erkennung: /plugins\/elementor\/assets\//, dateien: [
      'css/conditionals/dialog.min.css', 'css/conditionals/e-swiper.min.css', 'css/conditionals/lightbox.min.css',
      'lib/swiper/v8/swiper.min.js', 'lib/swiper/v8/css/swiper.min.css',
      'lib/swiper/swiper.min.js', 'lib/swiper/css/swiper.min.css',
      'lib/dialog/dialog.min.js' ] },
  { erkennung: /plugins\/elementor-pro\/assets\//, dateien: ['css/conditionals/popup.min.css'] },
];

async function companionPass() {
  const extra = [];
  const habenLocal = new Set([...assets.values()].map(x => x.local));
  const merken = (local, fetchUrl) => {
    if (habenLocal.has(local)) return;
    habenLocal.add(local);
    assets.set(fetchUrl, { local, fetchUrl });
    extra.push({ local, fetchUrl });
  };
  for (const [nu, a] of [...assets]) {
    for (const c of COMPANIONS) {
      if (!c.wenn.test(a.local)) continue;
      for (const name of c.dateien) merken(a.local.replace(/[^/]+$/, name), nu.split('?')[0].replace(/[^/]+$/, name));
    }
  }
  for (const set of COMPANION_SETS) {
    const vertreter = [...assets.entries()].find(([, a]) => set.erkennung.test(a.local));
    if (!vertreter) continue;
    const [nu, a] = vertreter;
    const localBase = a.local.replace(/(assets\/).*$/, '$1');
    const fetchBase = nu.split('?')[0].replace(/(assets\/).*$/, '$1');
    for (const datei of set.dateien) merken(localBase + datei, fetchBase + datei);
  }
  if (extra.length) {
    console.log(`Companion-Dateien (Laufzeit-Nachladungen): ${extra.length}`);
    await downloadAssets(extra);
    saveJson('assets.json', Object.fromEntries(assets));
  }
}

// Elementors Webpack-Runtimes enthalten die komplette Chunk-Karte im Klartext –
// daraus lassen sich alle lazy geladenen Bundles (popup, loop, posts, ...) vorab
// ableiten, statt sie erst per Netzwerk-Log auf jeder Seite einzusammeln.
async function webpackChunkPass() {
  const extra = [];
  const habenLocal = new Set([...assets.values()].map(x => x.local));
  for (const [nu, a] of [...assets]) {
    if (!/webpack(-pro)?\.runtime(\.min)?\.js$/.test(a.local)) continue;
    const f = join(OUT, a.local);
    if (!existsSync(f)) continue;
    const src = readFileSync(f, 'utf8');
    const names = new Set();
    // Variante 1: vollständige Dateinamen als String-Literale
    for (const m of src.matchAll(/"([A-Za-z0-9_-]+\.[0-9a-f]{8,}\.bundle(?:\.min)?\.js)"/g)) names.add(m[1]);
    // Variante 2: getrennte Namens- und Hash-Maps ({1:"popup",...} + {1:"7c44...",...})
    const parse = s => Object.fromEntries([...s.matchAll(/(\d+):"([^"]+)"/g)].map(m => [m[1], m[2]]));
    const objekte = [...src.matchAll(/\{(\d+:"[^{}]+")\}/g)].map(m => parse(m[1]));
    const nameMap = objekte.find(o => Object.values(o).length > 2 && !Object.values(o).every(v => /^[0-9a-f]{8,}$/.test(v)) && Object.values(o).every(v => /^[A-Za-z0-9_-]+$/.test(v)));
    const hashMap = objekte.find(o => Object.values(o).length > 2 && Object.values(o).every(v => /^[0-9a-f]{8,}$/.test(v)));
    if (nameMap && hashMap) {
      for (const [k, name] of Object.entries(nameMap)) if (hashMap[k]) names.add(`${name}.${hashMap[k]}.bundle.min.js`);
    }
    for (const name of names) {
      const local = a.local.replace(/[^/]+$/, name);
      if (habenLocal.has(local)) continue;
      habenLocal.add(local);
      const fetchUrl = nu.split('?')[0].replace(/[^/]+$/, name);
      assets.set(fetchUrl, { local, fetchUrl });
      extra.push({ local, fetchUrl });
    }
  }
  if (extra.length) {
    console.log(`Webpack-Chunks aus Runtime-Karten: ${extra.length}`);
    await downloadAssets(extra);
    saveJson('assets.json', Object.fromEntries(assets));
  }
}

async function cssPass() {
  for (let round = 1; round <= 3; round++) {
    const extra = new Map();
    for (const cssFile of walkFiles(OUT, '.css')) {
      const css = readFileSync(cssFile, 'utf8');
      const localRel = relative(OUT, cssFile).replace(/\\/g, '/');
      const remoteBase = localToRemote(localRel);
      for (const m of css.matchAll(/(?:url\(\s*['"]?|@import\s+['"])([^'")?#]+)(?:[?#][^'")]*)?['"]?\s*\)?/g)) {
        const ref = m[1].trim();
        if (!ref || ref.startsWith('data:')) continue;
        let abs;
        try { abs = normalize(/^(https?:)?\/\//.test(ref) ? ref : new URL(ref, remoteBase).href); } catch { continue; }
        const c = classifyAsset(abs);
        if (c && !existsSync(join(OUT, c.local)) && !assets.has(abs)) { assets.set(abs, c); extra.set(abs, c); }
      }
    }
    if (!extra.size) break;
    console.log(`CSS-Pass ${round}: ${extra.size} zusätzliche Dateien`);
    await downloadAssets([...extra.values()]);
  }
  // absolute UND wurzel-relative URLs in CSS -> relative lokale Pfade
  let changed = 0;
  for (const cssFile of walkFiles(OUT, '.css')) {
    const before = readFileSync(cssFile, 'utf8');
    const after = before.replace(/url\(\s*(['"]?)((?:(?:https?:)?\/\/|\/)[^'")]+?)\1\s*\)/g, (whole, q, absRaw) => {
      // url(/wp-content/...) ist wurzel-relativ zur Original-Domain (typisch bei W3TC-Minify)
      const abs = absRaw.startsWith('//') || /^https?:/.test(absRaw) ? absRaw : `https://${HOST}${absRaw}`;
      const c = classifyAsset(normalize(abs));
      if (!c) return whole;
      const target = join(OUT, c.local);
      if (!existsSync(target)) return whole;
      return `url(${q}${relative(dirname(cssFile), target).replace(/\\/g, '/')}${q})`;
    });
    // file://-Härtung: SVG-Referenzen in mask/clip-path/filter als Daten-URI einbetten.
    // Chrome behandelt bei file:// jede lokale Datei als fremde Herkunft — externe
    // Maskendateien laden nicht, und eine leere Maske macht das Element komplett
    // unsichtbar, ohne dass irgendeine DOM-Messung es bemerkt (Fallstricke §21).
    const after2 = after.replace(
      /((?:-webkit-)?(?:mask(?:-image|-box-image)?|clip-path|filter)\s*:[^;}]*?)url\(\s*(['"]?)([^'")]+?\.svg)(?:[?#][^'")]*)?\2\s*\)/gi,
      (whole, decl, q, ref) => {
        if (/^(https?:)?\/\//.test(ref) || ref.startsWith('data:')) return whole;
        const target = ref.startsWith('/') ? join(OUT, '.' + ref) : resolve(dirname(cssFile), ref);
        if (!existsSync(target)) return whole;
        const buf = readFileSync(target);
        if (buf.length > 10000) return whole;
        return `${decl}url(${q}data:image/svg+xml;base64,${buf.toString('base64')}${q})`;
      });
    if (after2 !== before) { writeFileSync(cssFile, after2); changed++; }
  }
  console.log(`CSS umgeschrieben: ${changed} Dateien`);
  saveJson('assets.json', Object.fromEntries(assets));
}

// ---------- Phase: rewrite ----------
function stripBallast(html) {
  html = html
    .replace(/<script[^>]*>\s*window\._wpemojiSettings[\s\S]*?<\/script>/gi, '')
    .replace(/<link[^>]*rel=["'](?:dns-prefetch|preconnect|pingback|EditURI|wlwmanifest|shortlink|profile)["'][^>]*\/?>\s*/gi, '')
    .replace(/<link[^>]*rel=["']alternate["'][^>]*type=["']application\/(?:rss\+xml|atom\+xml|json(?:\+oembed)?)["'][^>]*\/?>\s*/gi, '')
    .replace(/<link[^>]*type=["']text\/xml\+oembed["'][^>]*\/?>\s*/gi, '')
    .replace(/<link[^>]*rel=["']https:\/\/api\.w\.org\/["'][^>]*\/?>\s*/gi, '')
    .replace(/<script[^>]*src=["'][^"']*image-cdn(?:\.min)?\.js[^"']*["'][^>]*>\s*<\/script>\s*/gi, '')
    // WPML-Browser-Language-Redirect: leitet im Mirror sofort auf die Live-Site um.
    // Konfig-Variable und Skript-Tag entfernen; steckt der Code zusätzlich in einem
    // Minify-Bundle, dessen Kopie manuell neutralisieren (Fallstricke §20).
    .replace(/<script[^>]*>[^<]*wpml_browser_redirect_params[\s\S]*?<\/script>\s*/gi, '')
    .replace(/<script[^>]*src=["'][^"']*browser-redirect[^"']*["'][^>]*>\s*<\/script>\s*/gi, '');
  // Consent-Content-Blocker rückgängig machen, wenn das Consent-Plugin entfernt wird:
  // Real Cookie Banner & Co. benennen Attribute blockierter Elemente um
  // (src -> consent-original-src-_, data-settings -> consent-original-data-settings-_)
  // und setzen type="application/consent". Ohne Plugin-JS stellt nichts sie wieder her --
  // Embeds/Widgets (YouTube, Elementor-Video-Playlist) blieben sonst dauerhaft tot.
  if (STRIP.some(p => /cookie|consent|rcb|borlabs|cmplz|complianz|usercentrics|moove|cookiebot/i.test(p))) {
    html = html
      .replace(/\s*type="application\/consent"/g, '')
      .replace(/consent-original-([a-z0-9_-]+?)-_=/g, '$1=')
      // Verbleibende consent-*-Attribute entfernen: das inline eingebettete
      // Blocker-CSS ([consent-id]:not(...){opacity:0}) würde sonst Elemente
      // dauerhaft ausblenden, weil kein Plugin-JS sie mehr freigibt
      .replace(/\s+consent-(?:id|required|by|visual-use-parent|thumbnail)=(["'])[^"']*?\1/g, '');
  }
  // nutzerdefinierte Muster (z. B. Cookie-Plugins): passende script/link/style-Tags entfernen
  for (const pat of STRIP) {
    const p = pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    html = html
      .replace(new RegExp(`<script[^>]*${p}[^>]*>[\\s\\S]*?<\\/script>\\s*`, 'gi'), '')
      .replace(new RegExp(`<script[^>]*>(?:(?!<\\/script>)[\\s\\S])*${p}(?:(?!<\\/script>)[\\s\\S])*<\\/script>\\s*`, 'gi'), '')
      .replace(new RegExp(`<link[^>]*${p}[^>]*\\/?>\\s*`, 'gi'), '')
      .replace(new RegExp(`<div[^>]*(?:id|class)="[^"]*${p}[^"]*"[^>]*>[\\s\\S]*?<\\/div>\\s*`, 'gi'), '');
  }
  return html;
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// Tote WordPress-Endpunkte (wp-json, admin-ajax) per fetch-Wrapper mit leerer
// gültiger Antwort bedienen: Elementor-Loop-Widgets u. a. rufen sie beim Laden auf;
// ein Fehlschlag (statisch 404, bei file:// ist fetch ganz blockiert) kann die
// gesamte Widget-Initialisierung abbrechen.
const FETCH_STUB = '<script>/* wp-static-mirror: tote WP-Endpunkte abfangen */\n'
  + '(function(){var f=window.fetch&&window.fetch.bind(window);window.fetch=function(u){'
  + 'try{var s=String(u&&u.url||u);if(s.indexOf("wp-json")>-1||s.indexOf("admin-ajax.php")>-1){'
  + 'return Promise.resolve(new Response("{}",{status:200,headers:{"Content-Type":"application/json"}}))}}catch(e){}'
  + 'return f?f.apply(null,arguments):Promise.reject(new TypeError("fetch nicht verf\\u00fcgbar"))};})();</script>';

function rewritePage(outPath, html) {
  const depth = outPath.split('/').length - 1;
  const prefix = depth ? '../'.repeat(depth) : '';
  html = stripBallast(html);

  // file://-Härtung (Fallstricke §21):
  // 1) loading="lazy" entfernen – löst bei file:// unzuverlässig aus; Bilder blieben
  //    leer, behielten aber ihre Layoutgröße. Offline bringt Lazy-Loading nichts.
  html = html.replace(/\s+loading=(["'])lazy\1/gi, '');
  // 2) elementor-invisible: versteckt Bereiche bis zur JS-Einblende-Animation –
  //    bleibt die aus, fehlen ganze Abschnitte. Nur echte class-Attribute anfassen,
  //    damit Elementors data-settings-JSON unberührt bleibt.
  html = html.replace(/class=(["'])([^"']*\belementor-invisible\b[^"']*)\1/g,
    (w, q, v) => `class=${q}${v.replace(/\s*\belementor-invisible\b/g, '').trim()}${q}`);
  // 3) fetch-Stub in den <head> injizieren (idempotent)
  if (!html.includes('wp-static-mirror: tote WP-Endpunkte')) {
    html = html.replace(/(<head[^>]*>)/i, (m) => m + '\n' + FETCH_STUB);
  }

  // 1) Asset-URLs (längste zuerst; http/https/protokoll-relativ; &-Entities)
  const repl = [];
  for (const [nu, a] of assets) {
    if (!existsSync(join(OUT, a.local))) continue;
    const bare = nu.replace(/^https:/, '');
    for (const proto of [nu, 'http:' + bare, bare]) {
      repl.push([proto, prefix + a.local]);
      if (proto.includes('&')) {
        repl.push([proto.replace(/&/g, '&#038;'), prefix + a.local]);
        repl.push([proto.replace(/&/g, '&amp;'), prefix + a.local]);
      }
    }
  }
  repl.sort((x, y) => y[0].length - x[0].length);
  for (const [from, to] of repl) if (html.includes(from)) html = html.split(from).join(to);

  // wurzel-relative Asset-Pfade (src="/wp-content/..."), beide Quote-Stile
  html = html.replace(/(src|href)=(["'])(\/(?:wp-content|wp-includes)\/[^"']+)\2/g, (whole, attr, q, p) => {
    const c = classifyAsset(normalize(`https://${HOST}${decodeEntities(p)}`));
    return c && existsSync(join(OUT, c.local)) ? `${attr}=${q}${prefix}${c.local}${q}` : whole;
  });

  // 2) interne Seitenlinks -> lokale index.html (funktioniert per file:// und HTTP)
  // Beide Quote-Stile: WP-Widgets (Archiv, Meta) rendern href='...'
  const sortedPages = [...pages.entries()].sort((a, b) => b[0].length - a[0].length);
  for (const [pagePath, file] of sortedPages) {
    const target = prefix + file;
    for (const proto of ['https://', 'http://', '//']) {
      for (const host of [HOST, HOST.replace(/^www\./, '')]) {
        const base = `${proto}${host}${pagePath}`;
        for (const q of ['"', "'"]) {
          html = html.split(`href=${q}${base}${q}`).join(`href=${q}${target}${q}`);
          html = html.split(`href=${q}${base}#`).join(`href=${q}${target}#`);
          html = html.split(`data-link=${q}${base}${q}`).join(`data-link=${q}${target}${q}`);
          // Variante ohne Slash am Ende
          const noSlash = base.replace(/\/$/, '');
          if (noSlash !== base) html = html.split(`href=${q}${noSlash}${q}`).join(`href=${q}${target}${q}`);
        }
      }
    }
    // wurzel-relativ: href="/pfad/"
    if (pagePath !== '/') {
      html = html.replace(new RegExp(`href=(["'])${escapeRe(pagePath)}(#[^"']*)?\\1`, 'g'), (w, q, anchor) => `href=${q}${target}${anchor || ''}${q}`);
    }
  }
  // nackte Domain (Logo-Link)
  for (const proto of ['https://', 'http://']) {
    for (const host of [HOST, HOST.replace(/^www\./, '')]) {
      for (const q of ['"', "'"]) {
        html = html.split(`href=${q}${proto}${host}${q}`).join(`href=${q}${prefix}index.html${q}`);
        html = html.split(`href=${q}${proto}${host}/${q}`).join(`href=${q}${prefix}index.html${q}`);
      }
    }
  }
  html = html.split(`href="/"`).join(`href="${prefix}index.html"`);
  html = html.split(`href='/'`).join(`href='${prefix}index.html'`);

  // JSON-escaped Asset-Basis-URLs in Inline-Konfigs (z. B. elementorFrontendConfig.urls.assets:
  // "https:\/\/domain\/wp-content\/...") -> relativ, damit Webpack-Lazy-Loading lokal lädt.
  // Nur wp-content/wp-includes, damit Seiten-URLs in JSON-LD unangetastet bleiben.
  for (const proto of ['https:\\/\\/', 'http:\\/\\/', '\\/\\/']) {
    for (const host of [HOST, HOST.replace(/^www\./, '')]) {
      for (const dir of ['wp-content', 'wp-includes']) {
        html = html.split(`${proto}${host}\\/${dir}\\/`).join(`${prefix}${dir}\\/`);
      }
    }
  }
  return html;
}

function rewriteAll() {
  let n = 0;
  for (const [pagePath, outPath] of pages) {
    const src = join(STATE, 'html', outPath.replace(/\//g, '__'));
    if (!existsSync(src)) { console.error(`  Quelle fehlt: ${pagePath}`); continue; }
    const html = rewritePage(outPath, readFileSync(src, 'utf8'));
    const f = join(OUT, outPath);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, html);
    n++;
  }
  console.log(`Rewrite fertig: ${n} Seiten geschrieben.`);
}

// ---------- Phase: check ----------
function check() {
  if (!existsSync(OUT)) { console.error(`Fehler: Zielordner existiert nicht: ${OUT}`); process.exitCode = 1; return; }
  let refs = 0; const missing = [];
  for (const htmlFile of walkFiles(OUT, '.html')) {
    const html = readFileSync(htmlFile, 'utf8');
    const dir = dirname(htmlFile);
    const targets = new Set();
    for (const m of html.matchAll(/(?:src|href)=(["'])([^"']+)\1/g)) targets.add(m[2]);
    for (const m of html.matchAll(/srcset=(["'])([^"']+)\1/g))
      for (const part of m[2].split(',')) targets.add(part.trim().split(/\s+/)[0]);
    for (let t of targets) {
      if (!t || /^(https?:|\/\/|mailto:|tel:|#|data:|javascript:)/.test(t)) continue;
      // Entities VOR dem Split dekodieren: &#038; enthält '#' – ein vorzeitiger
      // Split kürzt die Referenz und winkt Fehlendes als vorhanden durch.
      // '?' abschneiden ist korrekt: statische Server ignorieren Query-Strings.
      t = decodeEntities(t).split('#')[0].split('?')[0];
      if (!t) continue;
      refs++;
      // wurzel-relative Pfade beziehen sich auf die Mirror-Wurzel, nicht auf die Datei
      const base = t.startsWith('/') ? resolve(OUT, '.' + t) : resolve(dir, t);
      if (!existsSync(decodeURIComponent(base))) missing.push(`${relative(OUT, htmlFile)} -> ${t}`);
    }
  }
  for (const cssFile of walkFiles(OUT, '.css')) {
    const css = readFileSync(cssFile, 'utf8');
    for (const m of css.matchAll(/url\(\s*['"]?([^'")?#]+)(?:[?#][^'")]*)?['"]?\s*\)/g)) {
      const ref = m[1].trim();
      if (!ref || /^(data:|https?:|\/\/)/.test(ref)) continue;
      refs++;
      const base = ref.startsWith('/') ? resolve(OUT, '.' + ref) : resolve(dirname(cssFile), ref);
      if (!existsSync(decodeURIComponent(base))) missing.push(`${relative(OUT, cssFile)} -> ${ref}`);
    }
  }
  console.log(`CHECK: ${refs} lokale Verweise geprüft, ${missing.length} fehlen.`);
  missing.slice(0, 50).forEach(x => console.log('  FEHLT: ' + x));
  if (missing.length) process.exitCode = 1;
}

// ---------- Phase: add (zur Laufzeit nachgeladene Dateien manuell ergänzen) ----------
// Aufruf: node mirror.mjs add --out <ziel> <url1> <url2> ...
// Für Dateien, die erst per JS geladen werden (z. B. Elementor-Webpack-Bundles) und deshalb
// beim Crawl unsichtbar sind. URLs aus dem Netzwerk-Log der Browser-Verifikation übernehmen.
async function addUrls() {
  const urls = args.filter(a => /^https?:\/\//.test(a));
  const items = [];
  for (const u of urls) {
    const nu = normalize(u);
    const c = classifyAsset(nu);
    if (!c) { console.error(`  übersprungen (kein spiegelbares Asset): ${u}`); continue; }
    assets.set(nu, c);
    items.push(c);
  }
  await downloadAssets(items);
  saveJson('assets.json', Object.fromEntries(assets));
  console.log(`${items.length} URLs ergänzt – danach "rewrite" erneut ausführen.`);
}

// ---------- Ausführung ----------
const run = async () => {
  if (PHASE === 'add') await addUrls();
  if (PHASE === 'crawl' || PHASE === 'all') await crawl();
  if (PHASE === 'assets' || PHASE === 'all') { await downloadAssets([...assets.values()]); await companionPass(); await webpackChunkPass(); await cssPass(); }
  if (PHASE === 'rewrite' || PHASE === 'all') rewriteAll();
  if (PHASE === 'check' || PHASE === 'all') check();
  console.log('OK – Phase(n) abgeschlossen.');
};
run();
