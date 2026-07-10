# claude-skills

Persönliche Skill-Sammlung für [Claude Code](https://claude.com/claude-code), strukturiert als Plugin-Marketplace — installierbar in jeder Claude-Code-Instanz (CLI, Desktop App, IDE-Extension).

## Installation

In einer beliebigen Claude-Code-Session:

```
/plugin marketplace add mweber37/claude-skills
/plugin install design-extraction@mweber37-skills
/plugin install wp-static-mirror@mweber37-skills
```

Danach stehen die Skills in allen Sessions zur Verfügung (z. B. per `/design-extraction` bzw. `/wp-static-mirror` oder automatisch, wenn eine passende Aufgabe erkannt wird).

### Alternative: manuelle Installation als persönlicher Skill

Ohne Plugin-System einfach das Skill-Verzeichnis nach `~/.claude/skills/` kopieren:

```bash
git clone https://github.com/mweber37/claude-skills.git /tmp/claude-skills
cp -r /tmp/claude-skills/plugins/design-extraction/skills/design-extraction ~/.claude/skills/
cp -r /tmp/claude-skills/plugins/wp-static-mirror/skills/wp-static-mirror ~/.claude/skills/
```

## Enthaltene Skills

| Skill | Beschreibung |
|---|---|
| [`design-extraction`](plugins/design-extraction) | Extrahiert Design-Tokens (Farben, Fonts, Hintergrundgrafiken, Assets) aus WordPress-/Page-Builder-Seiten (Elementor, Divi, theme.json) via curl + grep auf die generierten CSS-Dateien. |
| [`wp-static-mirror`](plugins/wp-static-mirror) | Spiegelt eine Live-WordPress-Website als 100% visuell akkurate, responsive, statische HTML-Kopie — offline-fähig, mit erhaltener URL-Struktur und Pflicht-Checkpoint für dynamische Elemente (Formulare, Shop, Cookie-Banner). Inkl. Varianten für Claude.ai und Langdock. |

## Updates

```
/plugin marketplace update mweber37-skills
```
