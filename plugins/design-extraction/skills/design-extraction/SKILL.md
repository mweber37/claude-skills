---
name: design-extraction
description: Extrahiert Design-Tokens (Farben, Fonts, Hintergrundgrafiken, Assets) aus bestehenden WordPress-/Page-Builder-Seiten (Elementor, Divi, theme.json-Themes) via curl + grep auf die generierten CSS-Dateien. Verwenden, wenn das Design einer Live-Website nachgebaut, migriert oder als Referenz übernommen werden soll ("Design extrahieren", "Farben/Fonts von Seite X auslesen", "Website-Redesign auf Basis von X").
---

# Design-Extraktion aus Page-Builder-Websites

## Kernprinzip

WebFetch oder Screenshots reichen nicht: Bei Page-Buildern (Elementor, Divi, Gutenberg/theme.json) steckt das Design nicht im HTML, sondern in **generierten CSS-Dateien**, wo Design-Tokens als CSS-Custom-Properties und Regeln materialisiert sind. Immer die generierte CSS-Datei lesen, nie nur das HTML — nur so erhält man exakte Hex-Werte und Asset-URLs.

## Vorgehen (verifiziert an Elementor-Sites)

### 1. Stylesheet-Links finden

```bash
curl -sL https://example.com/ -o /tmp/site.html
grep -oE 'wp-content/uploads/elementor/css/[^"]+\.css' /tmp/site.html | sort -u
```

Bei Nicht-Elementor-Sites: alle `<link rel="stylesheet">`-URLs extrahieren und die Theme-/Builder-generierten Dateien identifizieren (z. B. `wp-content/uploads/…`, `wp-content/themes/…/style.css`, `et-cache/` bei Divi).

### 2. Globale Farbpalette

Das Elementor-Kit-CSS (`post-{id}.css`, meist die kleinste ID) enthält die komplette globale Palette:

```bash
curl -s "https://example.com/wp-content/uploads/elementor/css/post-{id}.css" \
  | grep -oE '\-\-e-global-color-[a-z0-9]+ *: *#[0-9a-fA-F]+'
```

Bei theme.json-Themes analog nach `--wp--preset--color--…` greppen.

### 3. Fonts

Typekit-/Google-Fonts-CSS-URL aus dem HTML ziehen, dort `font-family` greppen:

```bash
grep -oE 'https://(use\.typekit\.net|fonts\.googleapis\.com)[^"]+' /tmp/site.html
```

**Achtung:** Typekit-Kits sind domaingebunden — nicht direkt einbindbar. Freie Äquivalente wählen und selbst hosten (auch DSGVO-relevant bei Google Fonts).

### 4. Hintergrundgrafiken

Section-/Container-Backgrounds stehen **nicht** als `<img>` im HTML, sondern ebenfalls in `post-{id}.css`:

```bash
curl -s "…/post-{id}.css" | grep -oE 'background-image *: *url\([^)]+\)' | sort -u
```

- In `@media(max-width:…)`-Blöcken derselben Datei liegen oft kleinere responsive Varianten desselben Motivs — die größte Variante ist meist das Original.
- Falls das CSS nichts liefert, im HTML nachsehen:
  - Inline: `grep -oE 'style="[^"]*background[^"]*url\([^)]+\)[^"]*"' /tmp/site.html`
  - Elementor-Slideshow-Hintergründe: `grep -oE 'data-settings="[^"]*background_slideshow[^"]*"'` (JSON-kodiert im Attribut)

### 5. Assets in Originalgröße

Alle Assets liegen unter `wp-content/uploads/`. WordPress-Größensuffixe wie `-300x300` oder `-1024x768` vor der Dateiendung entfernen, um das Original zu laden:

`bild-800x600.jpg` → `bild.jpg`

## Grenzen

- Passwortgeschützte/gestagte Seiten: curl braucht ggf. Cookies/Auth.
- Dynamische Styles (per JS gesetzt) tauchen im CSS nicht auf — dann Browser-DevTools bzw. Browser-Automation nutzen.
- Lizenz-/Urheberrecht der Assets prüfen, bevor sie übernommen werden.
