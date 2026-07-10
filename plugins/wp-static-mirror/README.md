# wp-static-mirror

**WordPress-Website → 100% visuell akkurate, responsive, statische HTML-Kopie.**

Spiegelt eine Live-WordPress-Site komplett offline-fähig — alle Seiten, Bilder
(inkl. CDN-Größenvarianten), CSS, JS und Fonts — bei erhaltener URL-Struktur.
Vor dem Spiegeln wird der Nutzer gefragt, wie mit dynamischen Elementen
(Formulare, Suche, Shop, Cookie-Banner, Tracking) umgegangen werden soll.

## Funktionsweise

Die schwere Arbeit erledigt [`skills/wp-static-mirror/scripts/mirror.mjs`](skills/wp-static-mirror/scripts/mirror.mjs)
— pures Node.js ≥ 18, keine npm-Pakete. Claude orchestriert die Phasen und
verifiziert das Ergebnis:

```
node scripts/mirror.mjs crawl   --url "https://www.example.com/" --out ./statisch
node scripts/mirror.mjs assets  --out ./statisch
node scripts/mirror.mjs rewrite --out ./statisch [--strip "cmplz,cookie-notice"]
node scripts/mirror.mjs check   --out ./statisch     # muss "0 fehlen" melden
node scripts/serve.mjs ./statisch 8123               # lokale Vorschau
```

Praxiserprobte Spezialfälle (automatisch behandelt, Details in
[`skills/wp-static-mirror/references/wordpress-fallstricke.md`](skills/wp-static-mirror/references/wordpress-fallstricke.md)):

- Jetpack-Photon-CDN-Bildvarianten (`i0.wp.com?fit=…`) inkl. HTTP-400-Fallback
- WebP-Content-Negotiation (Server liefert WebP-Bytes unter .png/.jpg-URLs)
- Elementor-Webpack-Lazy-Loading (`add`-Kommando für Laufzeit-Bundles)
- Consent-Content-Blocker (Real Cookie Banner & Co.): blockierte Embeds werden
  beim Strippen des Banners automatisch entsperrt
- OMGF/Google-Fonts lokal, Adobe Fonts bleiben extern (Lizenz)
- WooCommerce-Galerien, W3TC-Minify-CSS, Alt-Permalinks, Lazy-Loading-Verifikation

## Installation

Siehe [INSTALLATION.md](INSTALLATION.md) — Varianten für Claude Code
(Plugin oder persönlicher Skill), Claude.ai (Zip-Upload) und Langdock
([`langdock/LANGDOCK.md`](langdock/LANGDOCK.md) als Assistenten-Anweisungen).

## Wichtig

Nur für **eigene Websites** oder mit ausdrücklicher Erlaubnis des Betreibers.
Formulare, Suche, Warenkorb/Checkout und Kommentare funktionieren statisch
nicht — der Skill fragt vor dem Spiegeln, wie damit umgegangen werden soll.

## Lizenz

[MIT](LICENSE)
