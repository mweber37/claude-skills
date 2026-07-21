---
name: wp-static-mirror
description: >-
  Erstellt eine 100% visuell akkurate, responsive, statische HTML-Kopie einer
  Live-WordPress-Website – inkl. aller Bilder (auch CDN-Größenvarianten), CSS, JS
  und Fonts, komplett offline-fähig und mit erhaltener URL-Struktur. Diesen Skill
  immer verwenden, wenn der Nutzer eine bestehende Website "statisch machen",
  "spiegeln", "archivieren", "klonen", "als HTML exportieren" oder "von WordPress
  ablösen" möchte – auch wenn WordPress nicht explizit erwähnt wird, aber eine
  Live-URL 1:1 nachgebaut werden soll. Nur für eigene Websites oder mit
  ausdrücklicher Erlaubnis des Betreibers einsetzen.
---

# WordPress-Site als statische HTML-Kopie spiegeln

Ziel: Eine pixelgenaue, responsive, statische Kopie einer WordPress-Website, die ohne
WordPress, Datenbank und externe CDNs funktioniert. Die schwere Arbeit erledigt das
mitgelieferte Skript `scripts/mirror.mjs` (Node.js ≥ 18, keine npm-Pakete nötig) –
deine Aufgabe ist Analyse, Nutzer-Abstimmung, Orchestrierung und Verifikation.

**Grundsatz:** Vor dem Massen-Download immer erst analysieren und den Nutzer zu
dynamischen Elementen befragen (Phase 2 ist Pflicht). Ein Mirror, der stillschweigend
kaputte Formulare enthält, ist ein schlechtes Ergebnis.

**Rechtlicher Rahmen:** Nur Websites spiegeln, die dem Nutzer gehören oder für die er
eine Erlaubnis hat. Im Zweifel nachfragen.

## Ablauf

| Phase | Was | Werkzeug |
|---|---|---|
| 1 | Site analysieren, dynamische Elemente inventarisieren | curl + grep |
| 2 | **Nutzer-Checkpoint** (Pflicht): Umgang mit dynamischen Elementen klären | AskUserQuestion / Chat |
| 3 | Crawlen + alle Assets laden | `mirror.mjs crawl` + `assets` |
| 4 | URLs umschreiben, Ballast entfernen | `mirror.mjs rewrite` |
| 5 | Nutzer-Entscheidungen umsetzen (Formular-Ersatz etc.) | Edit |
| 6 | Verifizieren: Link-Check + Browser-Prüfung | `mirror.mjs check` + `serve.mjs` |
| 7 | README schreiben, Ergebnis zusammenfassen | Write |

## Phase 1: Analyse

Startseite laden und untersuchen (noch nichts in den Zielordner schreiben):

```bash
curl -sL "https://www.example.com/" -o /tmp/wp-home.html
```

Prüfe zuerst, ob es WordPress ist (`wp-content`, `wp-includes` im HTML). Der Ablauf
funktioniert grundsätzlich auch für andere CMS, aber die WordPress-Spezialfälle
(Photon-CDN, Emoji-Skript usw.) greifen dann nicht.

Inventarisiere dann **dynamische Elemente** – diese Suchmuster auf der Startseite und
2–3 typischen Unterseiten (Kontakt, Blog) anwenden:

| Element | Suchmuster im HTML | Statisch möglich? |
|---|---|---|
| Kontaktformular | `wpcf7`, `wpforms`, `gravity`, `ninja-forms`, `<form` | Nur Optik; Versand braucht Ersatzdienst |
| Kommentare | `comment-form`, `wp-comments-post` | Anzeige ja, Schreiben nein |
| Suche | `searchform`, `search-form`, `?s=` | Nein (oder clientseitig nachbauen). Beim Entfernen das ganze `<aside>`-Widget löschen, nicht nur das Formular |
| Meta-Widget | `widget_meta` (Log in, Feed-Links, WordPress.org) | Nach WP-Abschaltung komplett tot — ganzes `<aside>` entfernen, sonst bleibt eine leere „Meta"-Überschrift |
| Video-Embeds | `youtube.com/embed`, `player.vimeo`, `<iframe` | Bleiben extern: online normal, **offline nie** — kein Mirror-Fehler. Optional Thumbnail-Fallback |
| Shop | `woocommerce`, `add-to-cart` | Nein – Abbruchkriterium, Nutzer warnen |
| Login/Mitglieder | `wp-login`, `logged-in` | Nein |
| Cookie-Banner | `cookie-notice`, `cookie-law-info`, `complianz`, `cmplz`, `borlabs`, `cookieyes`, `moove_gdpr`, `usercentrics`, `real-cookie-banner`, `rcb-`, `consent-id`, `webpackChunkrealCookieBanner_`, Plugin-Ordner mit Hash-Namen (`/wp-content/<32-hex>/dist/`) | Optik ja, Consent-Logik meist sinnlos. Achtung: das Wiederherstellen consent-blockierter Inhalte (Fallstricke §19) macht auch blockiertes **Tracking** wieder scharf — separat strippen |
| Slider/Galerien | `revslider`, `flexslider`, `swiper`, `owl-carousel` | **Ja** – laufen clientseitig, kein Handlungsbedarf |
| Infinite Scroll / Load More | `admin-ajax`, `load-more`, `infinite` | Nein – prüfen, ob Pagination-Links existieren |
| Mehrsprachigkeit | `wpml`, `polylang`, `hreflang` | Ja, wenn alle Sprachversionen mitgecrawlt werden |
| Newsletter | `mailchimp`, `mc4wp`, `feedburner` | Nur Optik; Versand braucht Ersatzdienst |
| Tracking/Analytics | `google-analytics`, `gtag`, `googletagmanager`, `stats.wp.com`, `matomo` | Läuft statisch weiter – Nutzer fragen: behalten oder entfernen |
| Spamschutz/Captcha | `cleantalk`, `apbct`, `ct_bot_detector`, `recaptcha`, `hcaptcha`, `turnstile` | Statisch nutzlos (Formulare senden ohnehin nicht) und macht **externe Fingerprint-Requests auf jeder Seite** — beim Tracking-Strip mitnehmen |
| Adobe Fonts | `use.typekit.net` | Bleiben **extern** – Lizenz verbietet Self-Hosting; Kit ist domaingebunden (Nutzer warnen, falls Ziel-Domain wechselt) |

Schätze außerdem den Umfang: Sitemap versuchen (`curl -sL .../sitemap.xml` oder
`.../wp-sitemap.xml`), sonst Navigation zählen. Bei erkennbar > 300 Seiten den Nutzer
nach einer Eingrenzung fragen, bevor gecrawlt wird.

Werkzeug-Warnung für die Inventur: Command Substitution (`$(...)`) liefert in
Git Bash unter Windows teils **stillschweigend leere Ergebnisse** — ein Inventar
meldet dann fälschlich „kein Cookie-Banner, kein Tracking". `grep -c` direkt
auswerten oder das Grep-Tool verwenden, nie über `$(...)`-Zwischenvariablen.

## Phase 2: Nutzer-Checkpoint (Pflicht)

Bevor irgendetwas heruntergeladen wird: Ergebnisse aus Phase 1 vorlegen und für
**jedes gefundene dynamische Element** klären, wie damit umgegangen werden soll.
In Claude Code dafür AskUserQuestion verwenden; in Umgebungen ohne dieses Tool die
Fragen als klar strukturierte Chat-Nachricht stellen und auf die Antwort warten.

Biete pro Element diese Optionen an (Empfehlung zuerst, kurz begründet):

1. **Visuell belassen** – Element bleibt sichtbar, funktioniert aber nicht
   (sinnvoll bei Kommentar-Formularen alter Blogs).
2. **Externen Dienst einbinden** – z. B. Formspree/Web3Forms für Formulare
   (action-URL tauschen), Pagefind für Suche. Umsetzung in Phase 5.
3. **Element entfernen** – über `--strip`-Muster oder gezieltes Editieren
   (typisch für Cookie-Banner, wenn die statische Site keine Cookies mehr setzt).
4. **Auf Live-Site verlinken** – nur sinnvoll, wenn das WordPress parallel
   weiterläuft.

Frage außerdem — **immer**: „Wird das WordPress danach abgeschaltet?" Die Antwort
entscheidet gleich mehrere Punkte auf einmal: Meta-Widget und Such-Widget (tot nach
Abschaltung → entfernen), Feed-Links, Archiv-Links und ob canonical/hreflang/og:url
bleiben dürfen (ja bei gleicher Domain, nein bei Umzug auf eine andere).

Weitere Fragen: Cookie-Banner behalten oder entfernen? Tracking behalten?
Seitenumfang in Ordnung (Seitenzahl nennen)? Zielverzeichnis?

Kläre auch die **Strategie**, wenn die Site einen schweren Page-Builder nutzt
(Avada/Fusion, Divi, Elementor – erkennbar an `fusion`, `et_pb`, `elementor` im HTML):

- **Voll-Mirror** (Standard, dieses Skript): Original-JS bleibt, maximale Parität,
  wenig Handarbeit, aber inkl. aller WordPress-Skripte (oft > 1 MB JS).
- **Rebuild-lite**: Markup + CSS übernehmen, WordPress-JS komplett ersetzen durch
  ~50–100 Zeilen eigenes JS und CSS-Animationen. Deutlich schlankeres, saubereres
  Ergebnis, aber mehr Handarbeit und Risiko – nur wählen, wenn der Nutzer ein
  schlankes Ergebnis ausdrücklich will. Details: `references/wordpress-fallstricke.md`,
  Abschnitt 14.

Und die **Zielstruktur**: Ordner mit `index.html` pro Seite (Standard – erhält die
URL-Struktur beim Hosting unter derselben Domain) oder flache Dateien
(`ueber-mich.html` – simpler bei reiner Offline-Nutzung; erfordert manuelles
Umbenennen nach dem rewrite).

Erst nach den Antworten mit Phase 3 fortfahren. Gibt es keinerlei dynamische
Elemente, das dem Nutzer kurz mitteilen und direkt fortfahren.

## Phase 3: Crawlen + Assets laden

```bash
node <skill-pfad>/scripts/mirror.mjs crawl  --url "https://www.example.com/" --out <ziel> [--max-pages 300]
node <skill-pfad>/scripts/mirror.mjs assets --out <ziel>
```

- `crawl` startet mit der `--url`-Seite **plus allen Sitemap-URLs als Seeds** (erreicht
  so auch unverlinkte Seiten), folgt dann allen internen Links (BFS), speichert
  Roh-HTML nach `<ziel>/.mirror/html/` und erkennt Asset-URLs inkl. `srcset`,
  wurzel-relativer Pfade und der Jetpack-CDNs (`i0.wp.com` Bildvarianten,
  `c0.wp.com` Core-Dateien). Identischer Seiteninhalt wird erkannt und mit Warnung
  übersprungen (Endlos-Pagination). Läuft der Crawl ins `--max-pages`-Limit, den
  Nutzer fragen statt still abzuschneiden.
- `assets` lädt alles herunter (bereits vorhandene Dateien werden übersprungen)
  und macht danach automatisch den **CSS-Pass**: in CSS referenzierte Dateien
  (Fonts, Sprites, Hintergrundbilder) nachladen und absolute URLs in CSS
  relativieren. Photon-400-Fehler behandelt das Skript selbst (Fallback auf den
  Ursprungs-Host). **Bei fehlgeschlagenen Downloads die Phase wiederholen, bis die
  Fehlerzahl stagniert** — Massendownloads lösen gern Rate-Limits aus, die beim
  zweiten Anlauf verschwinden. Was danach noch fehlt, einzeln gegen die Live-Site
  prüfen (`curl -sI`).
- Einzelne dauerhaft fehlschlagende Downloads prüfen: Existiert die Datei auf der
  Live-Site überhaupt (`curl -sI <url>`)? Original-Themes enthalten gelegentlich
  tote Referenzen – die sind dann auch live kaputt und kein Mirror-Fehler
  (dokumentieren, nicht "reparieren").

## Phase 4: Umschreiben

```bash
node <skill-pfad>/scripts/mirror.mjs rewrite --out <ziel> [--strip "cmplz,cookie-notice"]
```

Erzeugt pro Seite `<pfad>/index.html` (URL-Struktur bleibt erhalten – wichtig, falls
die statische Version später unter derselben Domain gehostet wird). Alle internen
Links enden explizit auf `index.html`, damit die Kopie auch per Doppelklick
(file://) funktioniert. Entfernt WordPress-Ballast, der statisch nur 404s erzeugt
(Emoji-Skript, wp-json/oEmbed/RSS/pingback-Links, Jetpack-Bild-CDN-Skript).
`--strip` entfernt zusätzlich script/link/div-Tags, die auf die angegebenen Muster
passen – hier die Cookie-Banner-Entscheidung aus Phase 2 umsetzen. Wird ein
Consent-Plugin gestrippt, stellt das Skript automatisch die von dessen
Content-Blocker umbenannten Attribute wieder her (`consent-original-src-_` → `src`
usw.) – sonst blieben YouTube-Embeds und Elementor-Video-Widgets dauerhaft
blockiert (Details: Fallstricke §19).

Links auf nicht gecrawlte Archivseiten (Tag/Kategorie/Datum) bleiben absolut zur
Live-Domain. Wenn der Nutzer die WordPress-Site abschalten will, diese Links per
Edit auf die Blog-Übersicht umbiegen oder die Archive mitcrawlen.

## Phase 5: Nutzer-Entscheidungen umsetzen

Jetzt die in Phase 2 getroffenen Entscheidungen einbauen, z. B. Formular-`action`
auf Formspree umstellen, Such-Widget entfernen, Reste von Cookie-Plugin-Markup
tilgen.

**Wichtigste Regel: Niemals von Hand in den erzeugten HTML-Dateien editieren.**
Jeder spätere `rewrite`-Lauf (etwa nach einem Nachcrawl) erzeugt alle Seiten aus
dem Roh-HTML neu — Handänderungen sind dann kommentarlos weg. Stattdessen jede
Nachbearbeitung als **idempotentes Node-Skript** sammeln (Konvention:
`_tools/postprocess.mjs` im Zielordner, in der README dokumentiert) und nach
**jedem** `rewrite` erneut ausführen. So bleibt die komplette Pipeline
wiederholbar: `crawl → assets → rewrite → postprocess → check`.

Bewährte Postprocess-Regeln:
- **Versionsmarke einbetten** (z. B. HTML-Kommentar mit Zeitstempel): Browser
  cachen auch lokale Dateien hartnäckig — ohne sichtbare Marke diagnostiziert
  man Phantome einer alten Fassung.
- **Fehler protokollieren statt verschlucken**: ein leerer `try/catch` versteckt
  die Ursache (Praxisfall: „Swiper fehlt" wurde erst nach Logging sichtbar).
- **Nachgerüstetes CSS/JS einbetten statt verlinken**: nachträglich verlinkte
  Dateien in Unterordnern laden bei `file://` unzuverlässig.

## Phase 6: Verifikation

Nicht überspringen und nicht dem Nutzer überlassen – selbst prüfen:

```bash
node <skill-pfad>/scripts/mirror.mjs check --out <ziel>     # muss "0 fehlen" melden
node <skill-pfad>/scripts/serve.mjs <ziel> 8123             # lokale Vorschau
```

Danach im Browser (Preview-Tools, falls vorhanden) **jeden Seitentyp** einmal
aufrufen (Startseite, Galerie-/Portfolio-Seite, Blog-Übersicht, Artikel,
Textseite, bei Shops eine Produktseite) und dabei das Server-Log auf 404s
beobachten: Lazy-Loader (Elementor & Co.) fordern ihre Handler erst beim
Seitenaufruf an — Seiten mit einzigartigen Widgets (Tabs, Karussells) brauchen
eigene Bundles, die nur so auffallen. Interaktive Elemente auch **funktional**
testen (Tab anklicken, Slider beobachten), nicht nur optisch.

**`file://` und HTTP sind zwei verschiedene Testumgebungen.** Öffnet der Nutzer
die Kopie per Doppelklick, muss auch per `file://` getestet werden: CSS-Masken,
Lazy-Loading und fetch-Aufrufe verhalten sich dort anders, und diese Fehler sind
über HTTP prinzipiell unsichtbar (das Skript entschärft die bekannten Fälle
automatisch — Details und Diagnose-Tipps in Fallstricke §21). Und: Meldet der
Nutzer „Element ist da, aber unsichtbar", **früh einen Screenshot machen** —
DOM-Metriken (`naturalWidth`, Position, `checkVisibility`) sind für Masken- und
Filter-Effekte blind.

Drei weitere Regeln aus der Praxis:

- **Zuerst prüfen: Bleibt die Startseite auf sich selbst?** WPML-Sites leiten per
  Browser-Sprache auf absolute Live-URLs um — der Mirror „funktioniert", zeigt
  aber in Wahrheit die Live-Site an (Fallstricke §20). Nach dem Laden
  `location.href` kontrollieren.
- **Bei grep-Prüfungen `.mirror/` ausschließen — und zwar mit
  `--exclude-dir=.mirror` direkt am grep**, nicht per Pipe-Nachfilter:
  `grep -o … | grep -v .mirror` funktioniert nicht, weil `-o` die Dateinamen
  entfernt — man zählt dann Roh-HTML mit und diagnostiziert Phantom-Reste.
- **Messen statt anschauen**: Screenshots sind in Preview-Umgebungen notorisch
  unzuverlässig (Timeouts) — eine JS-Abfrage liefert belastbare Zahlen. Fertiges
  Snippet pro Seite:

```js
(() => {
  const imgs = [...document.querySelectorAll('img')];
  return {
    url: location.href,                          // muss lokal bleiben (WPML!)
    kaputteBilder: imgs.filter(i => i.complete && i.naturalWidth === 0).map(i => i.src).slice(0, 5),
    querscrollen: document.body.scrollWidth > window.innerWidth,
    liveLinks: [...document.querySelectorAll('a[href]')]
      .filter(a => a.href.includes('ORIGINAL-DOMAIN')).length,
    // WICHTIG: auf "alles Nicht-Lokale" filtern, nicht nur auf die Original-Domain —
    // sonst bleiben Dritt-Dienste (Spamschutz-Fingerprinting, CDNs) unsichtbar
    externeRequests: performance.getEntriesByType('resource')
      .filter(r => !r.name.startsWith(location.origin) && !r.name.startsWith('data:'))
      .map(r => new URL(r.name).host)
      .reduce((acc, h) => (acc[h] = (acc[h] || 0) + 1, acc), {})
  };
})()
```

`externeRequests` listet die Fremd-Hosts mit Trefferzahl — jeden einzelnen bewusst
einordnen: erwartet (bewusst externe Dienste wie Adobe Fonts) oder Leck
(Spamschutz, Tracking, vergessene Assets)?

- Bilder: alle `img` mit `naturalWidth > 0`? Achtung, zwei bekannte False-Positives:
  `complete === false` trotz geladenem Bild (Theme-JS tauscht `src`) und Bilder mit
  `loading="lazy"` unterhalb des Viewports laden erst beim Scrollen – beides ist
  normal. Maßstab ist `naturalWidth`, nicht `complete`.
- Responsive: Viewport auf 375 px – mobile Navigation sichtbar, kein horizontales
  Scrollen (`document.body.scrollWidth <= innerWidth`).
- Konsole: Fehler, die **auch auf der Live-Site auftreten** (alte Themes werfen oft
  jQuery-Warnungen), sind Parität und werden nicht "gefixt" – nur neue, durch das
  Spiegeln entstandene Fehler beheben. Im Zweifel Live-Site-Konsole vergleichen.
- Netzwerk: keine Requests mehr an die Original-Domain oder *.wp.com (Ausnahme:
  bewusst belassene externe Dienste wie Adobe Fonts). Tauchen doch welche auf,
  sind das meist **zur Laufzeit nachgeladene Dateien** (Elementor-Webpack-Bundles,
  s. Fallstricke §17): die URLs aus dem Netzwerk-Log mit
  `mirror.mjs add --out <ziel> <url1> <url2>...` nachladen, dann `rewrite` erneut
  ausführen und die Seite nochmals prüfen.
- Bilder stichprobenartig aufs Format prüfen: liefert der Server WebP-Bytes unter
  .png/.jpg-URLs aus (Content-Negotiation), behebt das Skript das automatisch —
  bei Altbeständen s. Fallstricke §16.

Bei Problemen: `references/wordpress-fallstricke.md` lesen – dort stehen die
bekannten Sonderfälle mit Lösungen.

## Phase 7: Abschluss

In den Zielordner eine kurze `README.md` schreiben: Quell-URL und Datum, Struktur,
Vorschau-Befehl, und **ehrlich alle bewussten Abweichungen** (entfernte Elemente,
funktionslose Formulare, umgebogene Archiv-Links). Dem Nutzer zusammenfassen:
Seitenzahl, Asset-Zahl, Check-Ergebnis, Einschränkungen.

## Häufige Fehler

| Symptom | Ursache | Lösung |
|---|---|---|
| Photon-URL liefert HTTP 400 | CDN mag manche Bilder nicht | macht `mirror.mjs` automatisch: Original vom Ursprungs-Host |
| Schriften laden nicht | Font-CSS enthält absolute URLs | `assets`-Phase erneut laufen lassen (CSS-Pass relativiert) |
| `EISDIR`/Verzeichnis-Fehler beim Download | URL ohne Dateinamen als Asset erkannt | im Skript bereits gefiltert; bei neuen Fällen Muster in `classifyAsset` ergänzen |
| Einzelne Datei fehlt laut `check` | Referenz auch live kaputt (Theme-Tippfehler) | mit `curl -sI` gegen Live-Site verifizieren, dann dokumentieren |
| Bilder "laden nicht" im Test | lazy loading / `complete`-Flag | `naturalWidth` prüfen, ins Bild scrollen |
| Formular sendet nichts | statisch ohne Backend | war Phase-2-Entscheidung; ggf. Formspree/Web3Forms einbauen |
