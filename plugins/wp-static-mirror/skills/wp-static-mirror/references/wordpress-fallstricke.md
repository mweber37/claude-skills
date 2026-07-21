# WordPress-Fallstricke beim statischen Spiegeln

Detailwissen für die Fälle, in denen der Standard-Ablauf nicht reicht. Bei Bedarf
gezielt den passenden Abschnitt lesen.

## Inhalt

1. [Jetpack Photon-CDN (i0.wp.com)](#photon)
2. [Jetpack Asset-CDN (c0.wp.com)](#c0)
3. [Fonts: OMGF, Google Fonts, Font Awesome](#fonts)
4. [CSS-Referenzen (url, @import)](#css)
5. [Lazy Loading und Bild-Verifikation](#lazy)
6. [JS-Fehler-Parität mit der Live-Site](#parität)
7. [Infinite Scroll, Load More, admin-ajax](#ajax)
8. [Formulare, Suche, Kommentare](#formulare)
9. [Alt-Permalinks und Weiterleitungen](#permalinks)
10. [Archivseiten (Tag/Kategorie/Datum/Autor)](#archive)
11. [Caching-Plugins und HTML-Varianten](#caching)
12. [Windows-Besonderheiten](#windows)
13. [Adobe Fonts (Typekit) und Tracking](#typekit)
14. [Page-Builder-Sites: Rebuild-lite-Strategie](#rebuild)
15. [Tücken der Browser-Vorschau beim Verifizieren](#vorschau)
16. [WebP-Content-Negotiation (falsche Bildformate)](#webp)
17. [Elementor: Webpack-Lazy-Loading und escaped URLs](#elementor)
18. [WooCommerce-Shops](#woocommerce)
19. [Consent-Content-Blocker (blockierte Embeds/Widgets)](#consent-blocker)
20. [WPML: Browser-Language-Redirect auf die Live-Site](#wpml-redirect)
21. [file://-Fallen: Masken, Lazy-Loading, fetch](#file-fallen)

<a id="photon"></a>
## 1. Jetpack Photon-CDN (i0.wp.com)

Sites mit Jetpack liefern Bilder über `https://i0.wp.com/<domain>/wp-content/uploads/...?fit=480%2C717&ssl=1`.
Wichtig zu verstehen:

- Die Query-Parameter (`fit`, `resize`, `w`, `h`, `crop`, `zoom`) erzeugen **echte
  Größen-/Zuschnitt-Varianten**. Für 100% visuelle Genauigkeit jede Variante als
  eigene Datei speichern (Suffix-Schema: `bild.resize-480x297.jpg`), nicht nur das
  Original – `crop`/`resize` ändern das Seitenverhältnis und damit das Layout
  (Masonry-Grids!).
- Manche Bilder beantwortet Photon mit **HTTP 400** (Ursache unklar, betrifft oft
  ältere Uploads). Fallback: dasselbe Bild direkt vom Ursprungs-Host laden
  (`https://<domain>/wp-content/uploads/...`) und unter dem Varianten-Dateinamen
  speichern. Der Browser skaliert es; visuell identisch.
- Das Jetpack-Skript `image-cdn.js` schreibt `src`-Attribute zur Laufzeit **zurück
  auf das CDN** – es muss aus dem HTML entfernt werden, sonst lädt die statische
  Site wieder von wp.com (macht die rewrite-Phase automatisch).
- In HTML stehen die URLs teils mit `&#038;` oder `&amp;` statt `&` – beim
  Ersetzen alle drei Schreibweisen abdecken.

<a id="c0"></a>
## 2. Jetpack Asset-CDN (c0.wp.com)

`https://c0.wp.com/c/<wp-version>/wp-includes/...` → lokal `wp-includes/...`
`https://c0.wp.com/p/<plugin>/<version>/<pfad>` → lokal `wp-content/plugins/<plugin>/<pfad>`
Damit bleiben relative Referenzen innerhalb der Dateien gültig.

<a id="fonts"></a>
## 3. Fonts

- **OMGF-Plugin** (lokale Google Fonts): CSS unter `wp-content/uploads/omgf/`
  enthält oft **absolute** `url()`-Verweise auf die eigene Domain – nach dem
  Download relativieren, sonst lädt die Kopie Schriften weiter von der Live-Site
  (auffälliges Symptom: Fonts funktionieren online, aber nicht offline).
- **Google Fonts direkt** (`fonts.googleapis.com/css?family=...`): Die CSS-Antwort
  hängt vom User-Agent ab – mit Chrome-UA laden, um woff2 zu bekommen. Die URL hat
  keine Dateiendung; nach Content-Type `.css` anhängen. Die darin referenzierten
  `fonts.gstatic.com`-Dateien mitladen (macht der CSS-Pass).
- **Icon-Fonts** (FontAwesome, Themify, revicons): liegen meist im Theme/Plugin und
  werden vom CSS-Pass erfasst. Fehlende Icons nach dem Spiegeln = fast immer eine
  nicht geladene Font-Datei aus einer CSS-Referenz.

<a id="css"></a>
## 4. CSS-Referenzen

Drei Ebenen beachten:
1. In HTML verlinkte CSS-Dateien (Theme, Plugins, Inline-`<style>` mit `url()`).
2. In CSS referenzierte Dateien: `url(...)` und `@import` – **relativ zur
   Remote-Position der CSS-Datei** auflösen, nicht zur lokalen. Mehrere Runden
   laufen lassen (CSS kann CSS importieren), 3 Runden reichen praktisch immer.
3. Absolute URLs **innerhalb** von CSS auf relative Pfade umschreiben (relativ zum
   Speicherort der CSS-Datei, nicht zum Seitenpfad – CSS-URLs beziehen sich immer
   auf die CSS-Datei).

Tote CSS-Referenzen (Tippfehler wie `..images/` statt `../images/`) existieren in
manchen Themes seit Jahren – gegen die Live-Site prüfen (`curl -sI`); wenn dort auch
404, ist es Parität und wird nur dokumentiert.

<a id="lazy"></a>
## 5. Lazy Loading und Bild-Verifikation

WordPress setzt `loading="lazy"` + `decoding="async"`. Konsequenzen für die Prüfung:

- Maßstab ist `img.naturalWidth > 0`. Das `complete`-Flag kann dauerhaft `false`
  sein, obwohl das Bild gerendert ist (Theme-JS tauscht `src`-Attribute).
- Bilder unterhalb des Viewports laden erst beim Scrollen – vor dem Zählen
  `scrollIntoView()` oder ans Seitenende scrollen.
- `img.decode()` auf einem lazy Bild kann ewig hängen (Promise bleibt pending) –
  nicht als Testmethode verwenden.
- Verlässlichster Test unabhängig vom Browser: der Datei-Check (`mirror.mjs check`)
  plus stichprobenartiges `new Image()`-Laden einzelner URLs.

<a id="parität"></a>
## 6. JS-Fehler-Parität

Alte Themes werfen mit aktuellem jQuery Fehler (`$.browser.msie` undefined,
jQuery-Migrate-Warnungen, Slider-Warnungen wie "Double Id"). Regel: **Konsole der
Live-Site vergleichen.** Fehler, die dort genauso auftreten, sind Parität – nicht
fixen, das Original verhält sich identisch. Nur Fehler beheben, die durch das
Spiegeln neu entstanden sind (typisch: 404 auf eine nicht geladene Datei,
CORS/Mixed-Content durch verbliebene absolute URLs).

<a id="ajax"></a>
## 7. Infinite Scroll, Load More, admin-ajax

Alles, was `admin-ajax.php` oder die REST-API (`/wp-json/`) aufruft, ist statisch
tot. Vor dem Spiegeln prüfen, ob die Blog-/Portfolio-Übersicht klassische
Pagination-Links hat (`/blog/page/2/`) – die funktionieren statisch. Ein
verstecktes "Load More" neben funktionierender Pagination (`bk-hidden` o. ä.) kann
bleiben. Gibt es **nur** Infinite Scroll, den Nutzer fragen: Pagination-URLs
existieren in WordPress fast immer trotzdem und können mitgecrawlt werden.

Praktischer Weg bei "Load More"-Portfolios (AJAX-Button, statisch bleibt die
Übersicht bei der Erstanzeige stehen): Statt den Mechanismus nachzubauen, den
Betreiber bitten, im WordPress die **Anzahl initial angezeigter Elemente
hochzusetzen** (Einstellungen → Lesen bzw. Theme-Option) und **erst danach**
spiegeln – dann ist alles im ersten Seitenabruf enthalten. Danach die
Paginierungsseiten (`/page/2/` …) kontrollieren: Sie können leer oder verwaist
zurückbleiben und gehören dann entfernt bzw. nicht mitgecrawlt.

Achtung, verwandte Crawl-Falle: Manche Sites liefern für **jede** Seitenzahl
HTTP 200 mit identischem Inhalt (`/page/247/` == `/page/2/`) statt 404. Der
Crawler würde bis ans Limit Geisterseiten ziehen und echte Seiten verdrängen –
`mirror.mjs` erkennt identischen Seiteninhalt inzwischen per Hash und
überspringt ihn mit Warnung.

<a id="formulare"></a>
## 8. Formulare, Suche, Kommentare

- **Contact Form 7 / WPForms**: Markup bleibt, Versand geht statisch nicht (POST an
  REST-Endpoint). Ersatz: `action` auf Formspree/Web3Forms/Getform umstellen und
  das Plugin-JS entfernen (sonst fängt es den Submit ab). Feldnamen beibehalten.
- **Suche**: GET auf `/?s=...` – statisch sinnlos. Entfernen oder mit Pagefind
  (statischer Suchindex) nachrüsten, wenn dem Nutzer die Suche wichtig ist.
- **Kommentare**: Anzeige funktioniert, `wp-comments-post.php` nicht. Formular
  visuell belassen (alte Blogs) oder Formular-`<div id="respond">` entfernen.

<a id="permalinks"></a>
## 9. Alt-Permalinks und Weiterleitungen

Alte Artikel verlinken teils auf frühere Permalink-Strukturen
(`/artikel-name/` statt `/blog/artikel-name/`). Beim Crawlen mit `redirect: follow`
arbeiten und die **finale** URL als kanonisch verwenden, sonst entstehen Duplikate.
Interne Links, die auf einen Redirect zeigen, auf das lokale Redirect-Ziel umbiegen.

<a id="archive"></a>
## 10. Archivseiten

Tag-/Kategorie-/Datums-/Autor-Archive vervielfachen die Seitenzahl, zeigen aber nur
bereits vorhandene Inhalte. Optionen mit dem Nutzer klären: mitcrawlen (vollständig,
aber groß), Links auf die Blog-Übersicht umbiegen (kompakt, empfohlen bei kleinen
Sites) oder absolut zur Live-Domain lassen (nur wenn WordPress weiterläuft).

<a id="caching"></a>
## 11. Caching-Plugins

W3 Total Cache, WP Rocket & Co. liefern je nach Cookie/UA unterschiedliche
HTML-Varianten und hängen Kommentare wie `<!-- Served from cache -->` an. Für den
Mirror egal, aber: immer mit demselben UA crawlen und nicht wundern, wenn zwei
Abrufe derselben Seite minimal unterschiedliches HTML liefern.

Wichtig: Minify-Bundles (`wp-content/cache/minify/*.css`) enthalten oft
**wurzel-relative** Verweise (`url(/wp-content/plugins/...)`), weil der Minifier
absolute Pfade erzeugt. Diese müssen wie absolute URLs behandelt werden: gegen die
Original-Domain auflösen, Datei laden und den Verweis relativ zum Speicherort der
CSS-Datei umschreiben (macht `mirror.mjs` in der `assets`-Phase automatisch).

<a id="windows"></a>
## 12. Windows-Besonderheiten

- Zeichen `:*?"<>|` in URLs/Dateinamen ersetzen (kommt bei Query-Suffixen vor).
- Pfad-Vergleiche mit `/` normalisieren (`replace(/\\/g, '/')`).
- Kein `wget`/`python` voraussetzen – deshalb ist die Pipeline pures Node.js ohne
  Abhängigkeiten.

<a id="typekit"></a>
## 13. Adobe Fonts (Typekit) und Tracking

- **Adobe Fonts** (`use.typekit.net/<kit>.css`) dürfen laut Lizenz **nicht selbst
  gehostet** werden – der Verweis bleibt extern (macht `classifyAsset` über
  `KEEP_EXTERNAL` automatisch). Zwei Konsequenzen dem Nutzer mitteilen:
  (1) Die statische Site braucht für korrekte Schriften eine Internetverbindung.
  (2) Das Kit ist an Domains gebunden – läuft die Kopie später unter einer anderen
  Domain, muss diese im Adobe-Konto beim Kit freigeschaltet werden. Alternative
  nur auf Nutzerwunsch: Schriften durch lizenzfreie Google-Fonts-Pendants ersetzen
  (verändert die Optik leicht – widerspricht "100% akkurat").
- **Tracking/Analytics** (Google Analytics, gtag, stats.wp.com, Matomo) funktioniert
  auch statisch weiter, da rein clientseitig. Nicht stillschweigend lokalisieren
  (`KEEP_EXTERNAL`) und nicht stillschweigend entfernen – im Checkpoint fragen.
  Entfernen per `--strip "gtag,google-analytics,stats.wp.com"`.

<a id="rebuild"></a>
## 14. Page-Builder-Sites: Rebuild-lite-Strategie

Bei Sites mit Avada/Fusion, Divi oder Elementor (Marker: `fusion`, `et_pb`,
`elementor`) kann statt des Voll-Mirrors ein **Rebuild-lite** sinnvoll sein:
Original-Markup und Theme-CSS 1:1 übernehmen, aber sämtliches WordPress-JS
(oft > 1 MB) verwerfen und die wenigen echten Verhaltensweisen selbst nachbauen.
Ergebnis ist um Größenordnungen schlanker (Praxisbeispiel: 13 MB statt > 100 MB),
kostet aber Handarbeit. Was dann typischerweise nachzubauen ist (~50–100 Zeilen JS
+ etwas CSS):

- **Mobile-Menü-Toggle** – Klick auf Hamburger öffnet/schließt Menü (Klasse
  togglen; das Original-Theme machte das per jQuery). Nach dem Nachbau explizit
  bei 375 px testen: Klick öffnet UND schließt.
- **Sticky Header** beim Scrollen (oft nur Desktop – Original-Verhalten prüfen).
- **"Nach oben"-Button**.
- **Slider** (Slider Revolution & Co.): als reiner CSS-Slider nachbauen
  (Keyframe-Fade). Positionen/Größen der Slide-Elemente aus dem Original messen
  (das Layout-Raster von Slider Revolution ist z. B. 1240×620) und mit
  Container-Queries proportional skalieren lassen – so bleibt es pixelgenau und
  responsive.
- **Gleich hohe Spalten**: Avada erzwingt Spaltenhöhen per JS – durch
  CSS-Flexbox auf dem Zeilen-Container ersetzen und nachmessen.

Regel: Rebuild-lite nur wählen, wenn der Nutzer ein schlankes Ergebnis will und
das im Checkpoint bestätigt hat. Der Voll-Mirror ist der sichere Standard.

<a id="vorschau"></a>
## 15. Tücken der Browser-Vorschau beim Verifizieren

- **Nicht zur Live-Site navigieren**: Die Preview auf eine externe URL zu lenken
  kann das Screenshot-Tool dauerhaft blockieren. Live-Vergleiche stattdessen per
  `curl` oder separatem Browser-Tab.
- **Screenshot-Timeouts** heißen nicht, dass die Seite kaputt ist: Wenn
  `preview_eval` antwortet, lebt der Renderer. Dann auf `preview_snapshot`
  (Struktur/Texte) und `preview_inspect` (Farben, Fonts, Maße) ausweichen – die
  sind für die Verifikation ohnehin präziser. Notfalls Server stoppen und neu
  starten.
- **Dauer-Animationen** (Slider) können Screenshots ebenfalls blockieren – Slider
  per API pausieren (`revapi1.revpause()`) oder snapshot/inspect nutzen.

<a id="webp"></a>
## 16. WebP-Content-Negotiation (falsche Bildformate)

Manche Server (WebP-Plugins wie WebP Express/EWWW oder CDNs) liefern an
Browser-User-Agents **WebP-Bytes unter .png/.jpg-URLs** aus. Folge: Die lokal
gespeicherte Datei hat WebP-Inhalt mit falscher Endung, und der Browser rendert
sie nicht (`naturalWidth === 0` trotz vorhandener Datei und HTTP 200).

- Erkennung: Magic Bytes prüfen — WebP beginnt mit `RIFF....WEBP` (Bytes 0–3
  und 8–11), PNG mit `\x89PNG`. Praxisfall: 376 von 577 Bildern betroffen.
- Fix: dieselbe URL mit **neutralem User-Agent** (z. B. `curl/8`) erneut laden —
  die Content-Negotiation greift dann nicht und das Original kommt. Macht
  `mirror.mjs` beim Download inzwischen automatisch.
- Altbestände reparieren: alle .png/.jpg mit RIFF-Magic-Bytes löschen und die
  `assets`-Phase erneut laufen lassen (lädt nur Fehlendes nach).

<a id="elementor"></a>
## 17. Elementor: Webpack-Lazy-Loading und escaped URLs

Elementor lädt Widget-Handler **zur Laufzeit** nach (Dateien wie
`nav-menu.<hash>.bundle.min.js`). Zwei Konsequenzen:

1. Die Dateien stehen **nirgends als `src` im HTML** — der Crawler sieht sie
   nicht. `mirror.mjs` leitet sie inzwischen automatisch ab: Die Webpack-Runtimes
   (`webpack.runtime.min.js`, `webpack-pro.runtime.min.js`) enthalten die
   komplette Chunk-Karte im Klartext (Name + Hash), aus der die assets-Phase alle
   Bundles vorab lädt; zusätzlich holt sie die Conditional-Stylesheets
   (`assets/css/conditionals/` — ohne `dialog.min.css` erscheinen Popups als
   normaler Seiteninhalt am Seitenende statt als Overlay) und die
   Swiper-Bibliothek als Companion-Dateien. Was danach noch fehlt, per
   Netzwerk-Log finden und mit `mirror.mjs add --out <ziel> <urls...>` nachladen,
   danach `rewrite` erneut. Hinweis: Bindet eine Unterseite die Swiper-Bibliothek
   gar nicht erst ein, obwohl Popup-Karussells im Markup stecken, muss das
   `<script>`-Tag per Postprocess ergänzt werden.
2. Die Basis-URL kommt aus einer Inline-JSON-Konfiguration
   (`elementorFrontendConfig.urls.assets`) mit **escaped Slashes**
   (`https:\/\/domain\/wp-content\/...`) — normale URL-Ersetzung matcht das
   nicht. `mirror.mjs` schreibt escaped `wp-content`/`wp-includes`-URLs seit dem
   Praxistest mit um (nur diese, damit JSON-LD-Metadaten unangetastet bleiben);
   dadurch lädt Webpack anschließend relativ und damit lokal.

Gleiches Muster gilt für andere Lazy-Loader (WooCommerce-Blocks, manche Theme-JS).
Der verlässliche Detektor ist immer das Netzwerk-Log nach vollständigem Seitenaufbau —
und zwar **nach Interaktion**: Manche Nachladungen passieren erst beim Klick.

Prominenter Fall: **Jetpack-Carousel** (Lightbox für WordPress-Galerien) lädt beim
ersten Bild-Klick `swiper-bundle.min.js` über die Inline-Konfiguration
`jetpackSwiperLibraryPath` (JSON-escaped URL). Doppelte Falle: Die dort eingetragene
Eigen-Domain-URL liefert teils sogar auf der Live-Site 404 — funktionierend ist die
CDN-Basis (`c0.wp.com/p/jetpack/<version>/...`). `mirror.mjs` lädt den Swiper deshalb
automatisch als Companion-Datei von derselben Basis wie `jetpack-carousel.min.js`
(COMPANIONS-Liste in der assets-Phase); die escaped Konfigurations-URL wird von der
rewrite-Phase relativiert. Beim Verifizieren Galerie-Lightboxen immer per Klick testen.

<a id="woocommerce"></a>
## 18. WooCommerce-Shops

Ein Shop ist statisch ein Schaufenster: Produktseiten, Preise und Galerien
funktionieren, aber Warenkorb, Checkout, Konto/Login und Suche nicht. Im
Checkpoint klären: Kauf-Buttons visuell belassen (maximale Treue), entfernen
oder auf den Live-Shop verlinken. Zusätzlich beachten:

- Produktgalerien verketten Bild-URLs teils **semikolon-getrennt** in
  data-Attributen — beim URL-Parsen `;` als Trennzeichen behandeln (in
  `mirror.mjs` berücksichtigt).
- `/warenkorb/`, `/mein-konto/`, `/kasse/` werden mitgecrawlt und zeigen ihren
  Leerzustand — für ein Schaufenster in Ordnung, sonst Links entfernen.
- Preise/Lagerbestand sind eingefroren (Stand des Crawls) — dem Nutzer sagen.

<a id="consent-blocker"></a>
## 19. Consent-Content-Blocker (blockierte Embeds/Widgets)

Consent-Plugins (Real Cookie Banner, Borlabs & Co.) blockieren Embeds nicht nur
per Skript, sondern **direkt im ausgelieferten HTML**: Attribute blockierter
Elemente werden umbenannt (`src` → `consent-original-src-_`, `data-settings` →
`consent-original-data-settings-_`), Skripte bekommen `type="application/consent"`.
Erst das Plugin-JS stellt sie nach Einwilligung wieder her.

Konsequenz beim Spiegeln: Wer das Consent-Plugin strippt, erbt den **dauerhaft
blockierten Zustand** — YouTube-Embeds, Elementor-Video-Playlists und ähnliche
Widgets bleiben tot, und zwar **ohne 404s und ohne Konsolenfehler** (typisch:
eine stille Promise-Rejection wie `Cannot read properties of undefined` im
Widget-Handler, weil `data-settings` fehlt). Genau deshalb interaktive Elemente
funktional testen, nicht nur aufs Netzwerk schauen.

Fix: die Original-Attribute wiederherstellen — `type="application/consent"`
entfernen und `consent-original-<name>-_=` → `<name>=` umbenennen. Macht
`mirror.mjs` in der rewrite-Phase automatisch, sobald ein `--strip`-Muster nach
Consent-Plugin aussieht (cookie/consent/rcb/borlabs/cmplz/usercentrics/…).
Bleibt der Banner dagegen drin, nichts anfassen — dann übernimmt das Plugin-JS
die Wiederherstellung wie auf der Live-Site.

Drei Fallen beim Wiederherstellen/Strippen:

1. **Es macht auch blockiertes Tracking wieder scharf** (Praxisfall: Matomo lief
   danach ungefragt). Tracking deshalb immer **zusätzlich** strippen
   (`--strip "matomo,gtag,..."`) — die Checkpoint-Frage dazu ernst nehmen.
2. **Das inline eingebettete Blocker-CSS bleibt zurück**
   (`[consent-id]:not(.rcb-content-blocker) { opacity: 0 }`) und würde
   betroffene Elemente dauerhaft ausblenden, weil kein Plugin-JS sie mehr
   freigibt. `mirror.mjs` entfernt deshalb beim Wiederherstellen auch die
   `consent-*`-Attribute selbst — dann matcht der Selektor nichts mehr.
3. **Der Hash-Plugin-Ordner gehört selbst ins `--strip`-Muster.** RCB liegt oft
   unter `/wp-content/<32-hex>/dist/` und rendert `<link rel="preload">`-Hints
   auf hash-benannte JS-Dateien, die kein „real-cookie-banner" im Namen tragen —
   sie überleben einen Strip nach Plugin-Namen und laden das Banner-JS trotzdem.
   Den konkreten Hex-Ordnernamen aus dem HTML ablesen und als eigenes Muster
   mitgeben (z. B. `--strip "real-cookie-banner,rcb,consent,08bab052e7..."`).

<a id="wpml-redirect"></a>
## 20. WPML: Browser-Language-Redirect auf die Live-Site

Mehrsprachige WPML-Sites laden
`sitepress-multilingual-cms/dist/js/browser-redirect/app.js`, das anhand der
Browsersprache auf **absolute Live-URLs** weiterleitet. Im Mirror heißt das:
Startseite öffnen → sofortige Weiterleitung auf die Live-Site. Das ist tückisch,
weil der Mirror dadurch scheinbar funktioniert — man schaut in Wirklichkeit die
Live-Site an. Deshalb in der Verifikation immer zuerst `location.href` prüfen.

- **Erkennung**: `wpml_browser_redirect_params` im HTML (Inline-Konfiguration).
- **Fix**: `mirror.mjs` entfernt Konfigurations-Skript und `browser-redirect`-
  Skript-Tag automatisch in der rewrite-Phase. Aber: Der Redirect-Code steckt
  häufig **zusätzlich in Minify-Bundles** (`wp-content/cache/minify/*.js`,
  byte-identisch einkopiert) — diese Kopien findet man per Grep nach
  `browser-redirect` oder `wpml_browser_redirect` über die heruntergeladenen
  JS-Dateien und ersetzt die Datei bzw. den Code-Teil durch einen No-Op
  (idempotent im postprocess-Skript, s. SKILL.md Phase 5).
- Danach erneut testen: Startseite in **allen Sprachversionen** öffnen und
  prüfen, dass `location.href` lokal bleibt.

<a id="file-fallen"></a>
## 21. file://-Fallen: Masken, Lazy-Loading, fetch

Öffnet der Nutzer die Kopie per Doppelklick (`file://`), gelten andere Regeln als
über HTTP — Chrome behandelt dann **jede lokale Datei als fremde Herkunft**.
Alle folgenden Fehler sind über einen HTTP-Server prinzipiell unsichtbar:

- **CSS-Masken (der tückischste Fall)**: Elementor maskiert Bilder per
  `mask-image: url(.../mask-shapes/circle.svg)`. Bei file:// verweigert Chrome
  das Laden der Maskendatei — und eine leere Maske blendet das Element
  **vollständig aus**. Unsichtbar für jede DOM-Messung: `naturalWidth > 0`,
  Position/Größe korrekt, `checkVisibility()` meldet „sichtbar". Nur ein
  Screenshot zeigt es. Fix: SVG-Referenzen in `mask-image`/`clip-path`/`filter`
  als Daten-URI einbetten — macht `mirror.mjs` im CSS-Pass automatisch
  (SVGs < 10 KB).
- **`loading="lazy"`** löst bei file:// unzuverlässig aus: Bilder bleiben leer,
  behalten aber ihre Layoutgröße aus `width`/`height` — sie wirken schlicht
  verschwunden. Offline nützt Lazy-Loading ohnehin nichts; die rewrite-Phase
  entfernt das Attribut generell.
- **`fetch` ist bei file:// blockiert** (und statisch fehlen die Endpunkte
  sowieso): Elementor-Loop-Widgets rufen `wp-json/elementor-pro/v1/refresh-loop`
  auf; ein Fehlschlag kann die Widget-Initialisierung abbrechen. Die
  rewrite-Phase injiziert einen fetch-Wrapper, der wp-json/admin-ajax-Aufrufe
  mit einer leeren gültigen JSON-Antwort bedient.
- **Nachgerüstetes CSS/JS einbetten statt verlinken** — nachträglich verlinkte
  Dateien laden bei file:// unzuverlässig (s. SKILL.md Phase 5).

Diagnose-Tipp: Eine eigenständige `_diagnose.html` im Zielordner, die nacheinander
ein Bild, ein Stylesheet, ein nachgeladenes Skript und einen `fetch` testet,
lokalisiert Umgebungsprobleme in Minuten („fetch blockiert, alles andere geht").
Zusätzlich hilft eine sichtbare Versionsmarke gegen hartnäckigen Browser-Cache
lokaler Dateien.
