# wp-static-mirror — Installation

Der Skill erstellt eine 100% visuell akkurate, responsive, statische HTML-Kopie
einer WordPress-Website und fragt vor dem Spiegeln, wie mit dynamischen Elementen
(Formulare, Suche, Shop, Cookie-Banner, Tracking) umgegangen werden soll.

Voraussetzung für die Ausführung: Node.js ≥ 18 (keine npm-Pakete nötig).

## 1. Claude Code — als Plugin (empfohlen)

```
/plugin marketplace add mweber37/claude-skills
/plugin install wp-static-mirror@mweber37-skills
```

## 2. Claude Code — als persönlicher Skill

Das Skill-Verzeichnis nach `~/.claude/skills/` kopieren:

```bash
git clone https://github.com/mweber37/claude-skills.git /tmp/claude-skills
cp -r /tmp/claude-skills/plugins/wp-static-mirror/skills/wp-static-mirror ~/.claude/skills/
```

Windows (PowerShell):

```powershell
git clone https://github.com/mweber37/claude-skills.git $env:TEMP\claude-skills
Copy-Item -Recurse $env:TEMP\claude-skills\plugins\wp-static-mirror\skills\wp-static-mirror $env:USERPROFILE\.claude\skills\
```

## 3. Claude.ai (Web-App)

Den Ordner `skills/wp-static-mirror` als Zip packen und auf claude.ai unter
**Einstellungen → Fähigkeiten/Capabilities → Skills → Skill hochladen** auswählen.

```powershell
Compress-Archive -Path skills\wp-static-mirror -DestinationPath wp-static-mirror.zip
```

Hinweis: In Claude.ai läuft die Ausführung in der Cloud-Sandbox; das Ergebnis
wird als Download bereitgestellt.

## 4. Langdock

Langdock-Assistenten führen keine lokalen Skripte aus — der Assistent arbeitet
als Anleiter: Er analysiert, stellt die Pflicht-Fragen zu dynamischen Elementen
und gibt dem Nutzer die fertigen Skripte + Befehle zum lokalen Ausführen.

1. In Langdock einen neuen **Assistenten** anlegen.
2. Den Inhalt von [`langdock/LANGDOCK.md`](langdock/LANGDOCK.md) (ab „## Rolle")
   als **Anweisungen** einfügen.
3. `scripts/mirror.mjs` und `scripts/serve.mjs` als **Wissensdateien** anhängen.
4. Optional Web-Zugriff aktivieren, damit der Assistent die Ziel-Site selbst
   analysieren kann.

## Warum der Skill auch mit Opus/Sonnet zuverlässig läuft

- Die gesamte komplexe Logik (CDN-Varianten, CSS-Pass, URL-Rewriting, Link-Check)
  steckt in `mirror.mjs` — das Modell orchestriert nur Phasen und interpretiert
  Ausgaben, statt selbst Code zu erfinden.
- Jede Phase ist idempotent und einzeln wiederholbar; Abbrüche sind unkritisch.
- Der Pflicht-Checkpoint (Phase 2) und die Verifikations-Checkliste (Phase 6)
  sind feste Schritte; Erfolgskriterium ist messbar („check: 0 fehlen").
- Bekannte Stolperfallen samt Lösung stehen in
  `skills/wp-static-mirror/references/wordpress-fallstricke.md`.
