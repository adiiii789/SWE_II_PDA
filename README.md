![Tests](https://github.com/adiiii789/SWE_II_PDA/actions/workflows/tests.yml/badge.svg)

# EVE – Enhanced Virtual Entity

EVE ist ein persönlicher KI-Assistent als Desktop-Anwendung für **macOS und Windows**. Das Programm
läuft im Hintergrund und zeigt ein Symbol in der macOS-Menüleiste bzw. im Infobereich der
Windows-Taskleiste:

- **Linksklick** öffnet ein Popup mit einem **Anzeigebereich** (oben) und einem **Chat mit dem
  Assistenten** (unten).
- **Rechtsklick** öffnet das Kontextmenü mit „Proaktive Meldung testen“ und „Beenden“.

Als Sprachmodell dient Google **Gemini**, wahlweise ein lokales Modell über **Ollama** oder Claude über
ein eigenes Claude-Abo. Werkzeuge kommen über das **Model Context Protocol (MCP)** hinzu.

## Inhalt

1. [Funktionsumfang](#funktionsumfang)
2. [Installation und Start](#installation-und-start)
3. [Sprachmodell](#sprachmodell)
4. [Keys und Zugangsdaten (`.env`)](#keys-und-zugangsdaten-env)
5. [Funktionen im Detail](#funktionen-im-detail)
6. [Architektur](#architektur)
7. [Erweitern](#erweitern)
8. [Tests](#tests)

---

## Funktionsumfang

| Bereich | Kurzbeschreibung |
|---|---|
| **Chat** | Gespräch mit Gemini, Ollama oder Claude; Werkzeuge per Tool-Calling; feste Befehle (`hilfe`, `uhrzeit`, `system`, `start`, `neu`, `reise`, `morning briefing`) funktionieren auch ohne Modell |
| **Reise-Assistent** | Weg zum nächsten Termin: Vergleich von Auto, Bahn/ÖPNV, Taxi, Fahrrad und zu Fuß nach Preis, Zeit und Wetter, mit Karte und Erinnerung |
| **Morning Assistant** | tägliches Briefing mit Terminen, Wetter, Aktienkursen und Songvorschlag |
| **E-Mail, Kalender, Aufgaben** | Mails lesen, beantworten und senden; Google Kalender und Google Tasks verwalten (über den eigenen MCP-Server) |
| **Proaktive Meldungen** | ein Wächter prüft Postfach, Aufgaben und Kalender und meldet sich von selbst |
| **Sprache** | Spracheingabe (faster-whisper) und Vorlesen (Piper, lokal) - oder mit Mikus eigener Stimme (Edge-TTS + RVC) |
| **Miku (3D-Assistentin)** | Figur aus der MultifunctionalToolbar: **intern** als Bühne im Fenster (Raum, Board, Figur, Chat darüber) oder **extern** als Begleiter daneben; spricht, gestikuliert, läuft zum Board |
| **Internet, Bilder, GIFs** | Websuche und Webseiten lesen (Seite erscheint auf der Anzeige), Bilder- und GIF-Suche mit Kopieren per Klick |
| **Anzeige / Board** | Der Assistent zeigt selbst Tabellen, Listen und kleine Formulare (`show_on_board`); Antippen geht an ihn zurück |
| **Timer und Pomodoro** | Countdown-Timer und Pomodoro-Phasen; am Ende meldet sich der Assistent |
| **Einstellungen** | Antwortstil, Werkzeuge, Stimme, Reise, Zugangsdaten u. v. m. direkt im Popup |
| **Gespeicherte Chats** | Gespräche sind temporär; per Lesezeichen gespeicherte lassen sich später fortsetzen |
| **Oberfläche** | zahlreiche Designs, Ladebildschirm, optionaler 3D-Begleiter neben dem Popup, Denkmodus 💭 |

Die im Projektplan vorgesehenen drei **Fähigkeiten** sind Morning-Briefing, Weg zum nächsten Termin
(Travel) und Organisation von Nachrichten und Terminen („Assistant²“). Umgesetzt sind der
**Morning Assistant** und der **Reise-Assistent**. Für die Organisation stehen die Werkzeuge für
E-Mail, Kalender und Aufgaben bereit; eine eigene Fähigkeit dafür gibt es nicht.

---

## Installation und Start

Voraussetzung ist **Python 3.12 oder 3.13**. Auf beiden Betriebssystemen startet dieselbe `main.py`,
die Plattform wird automatisch erkannt.

### macOS

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python main.py
```

Danach kann auch `Start.command` per Doppelklick verwendet werden. Die Anwendung hat kein
Dock-Symbol. Das Popup öffnet sich unter dem Menüleistensymbol; bei wenig Platz neben der Notch kann
das Symbol von macOS verborgen werden.

### Windows

```bat
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python main.py
```

Danach kann auch `Start.bat` verwendet werden. Das Popup öffnet sich oberhalb des Symbols.

**Autostart ohne Konsolenfenster:** Verknüpfung im Autostart-Ordner (`Win+R` → `shell:startup`) mit
Ziel `<Projekt>\.venv\Scripts\pythonw.exe "<Projekt>\main.py"` und dem Projektordner als „Ausführen in“.
Nicht direkt auf `main.py` verknüpfen: Das öffnet das Programm, das für `.py` eingetragen ist (oft die IDE oder
ein Python ohne die Pakete der `.venv`). Ohne Konsole schreibt EVE ihr Protokoll nach
`%APPDATA%\PersonalDigitalAgent\logs\eve.log` (Ausgaben und Absturzmeldungen: `eve-ausgabe.log`).

### PyCharm

Als Projektinterpreter die lokale Umgebung auswählen (`.venv/bin/python` bzw.
`.venv\Scripts\python.exe`) und `main.py` starten.

### Erster Start

Beim Start öffnet sich das Popup mit einem Ladebildschirm, bis Einstellungen, Assistent und
Sprachmodell bereit sind (`PDA_STARTUP_OPEN_POPUP=0` lässt es geschlossen). Ohne weitere Einrichtung
funktionieren die festen Befehle; für den KI-Chat wird ein Gemini-Schlüssel, ein Ollama-Modell oder
ein Claude-Abo benötigt (siehe [Sprachmodell](#sprachmodell)).

---

## Sprachmodell

### Gemini (Standard)

Standardmäßig verwendet der Assistent **Gemini 3.5 Flash-Lite** über die Google Gemini API. In
[Google AI Studio](https://aistudio.google.com/api-keys) einen API-Schlüssel erstellen und unter
**⚙ Einstellungen → Zugangsdaten** eintragen. Er wird als `GEMINI_API_KEY` in der `.env` gespeichert
und gilt ab der nächsten Nachricht. Eine gesetzte Umgebungsvariable `GEMINI_API_KEY` hat Vorrang und
wird nicht an MCP-Server weitergegeben. Welche Modelle verfügbar sind, hängt von den
[Kontingenten des Google-Projekts](https://ai.google.dev/gemini-api/docs/rate-limits) ab.
Gesprächskontext und benötigte Werkzeugergebnisse (z. B. gelesene Mails) gehen dabei an Google.

### Modellauswahl und Ollama

Das Modell lässt sich im Popup links neben dem Eingabefeld oder per Chat wechseln; die Wahl bleibt
gespeichert. `modelle` zeigt alle Modelle, `modell gemini-3.5-flash` wechselt. Zur Auswahl stehen
Gemini 3.5 Flash-Lite, 3.5 Flash und 3.8 Flash sowie alle **lokal** in [Ollama](https://ollama.com)
installierten Modelle (Präfix `ollama/` bzw. `gemini/`, falls ein Name doppelt vorkommt). Gemini und
Ollama führen getrennte Gesprächsverläufe. `PDA_GEMINI_MODEL` fügt eine weitere Gemini-Modell-ID
hinzu und legt die Vorgabe fest, solange noch kein Modell gespeichert ist.

Für Ollama die Ollama-App oder `ollama serve` starten und ein Modell mit Tool-Calling laden
(z. B. `ollama pull qwen3:8b`). Cloud-Modelle von ollama.com werden nicht angeboten.

### Claude über ein Claude-Abo (optional)

Mit einem Claude-Abo (Pro oder Max) lässt sich Claude ohne API-Schlüssel nutzen. Die Anfragen laufen
über die Claude-Code-Anmeldung des eigenen Rechners; im Projekt liegt weder Schlüssel noch Token.

1. `pip install -r requirements-claude.txt` (bringt Claude Code mit, gut 300 MB)
2. Einmal anmelden: im Terminal `claude` starten und `/login` ausführen
3. Im Popup unter „Claude (Abo)“ ein Modell wählen oder im Chat `modell claude/sonnet`

Zur Auswahl stehen `sonnet` (Vorgabe), `haiku` und `opus`. `PDA_CLAUDE_MODEL` legt die Vorgabe fest,
`PDA_CLAUDE_EFFORT` die Denktiefe (`low` … `max`, Vorgabe `medium`), `PDA_CLAUDE=0` blendet Claude
aus. Claude Code läuft abgeschottet: ohne eigene Werkzeuge (Bash, Dateien, Web), ohne lokale
Claude-Code-Einstellungen und MCP-Server und ohne gespeicherte Sitzungen. Es sieht nur die Werkzeuge
von EVE. Eine gesetzte `ANTHROPIC_API_KEY` wird ignoriert, damit immer das Abo genutzt wird.

### Anbieter festlegen

`PDA_ASSISTANT_BACKEND` wählt den Anbieter: `models` (Standard: Gemini, Ollama und ggf. Claude),
`gemini`, `ollama`, `claude` oder `commands` (nur feste Befehle, ohne Sprachmodell):

```sh
# macOS
PDA_ASSISTANT_BACKEND=commands .venv/bin/python main.py
```

```bat
rem Windows
set PDA_ASSISTANT_BACKEND=commands
.venv\Scripts\python main.py
```

---

## Keys und Zugangsdaten (`.env`)

Alle API-Keys und Zugangsdaten stehen in **einer** Datei `.env` im Projektordner. Sie steht in
`.gitignore` und wird nicht eingecheckt.

- **Im Programm:** ⚙ Einstellungen → **Zugangsdaten**. Dort lassen sich Gemini, openrouteservice,
  DB API, Tankerkönig, Alpha Vantage und die Mail-Passwörter eintragen, ersetzen oder löschen. Ein
  neuer Key gilt ab der nächsten Anfrage, ohne Neustart (nur die Reise-Erinnerung startet bei einem
  neuen openrouteservice-Key erst beim nächsten Programmstart). Gespeicherte Werte zeigt das Formular
  nie an, nur „gespeichert“ oder „fehlt“.
- **Von Hand:** [.env.example](.env.example) nach `.env` kopieren und ausfüllen. Gesetzte
  Umgebungsvariablen haben Vorrang vor der Datei. Auch die übrigen `PDA_…`-Einstellungen (Sprache,
  proaktive Meldungen, Modell) lassen sich in der `.env` setzen; sie gelten nach einem Neustart.

Die `.env` ist Klartext und sollte nur für das eigene Benutzerkonto lesbar sein (unter macOS/Linux
setzt EVE beim Speichern `chmod 600`). Ältere Ablagen (`gemini-api-key.txt`,
`alphavantage-api-key.txt`, `mcp_servers/.env`) übernimmt EVE beim Start einmalig in die `.env`.

---

## Funktionen im Detail

### Sprache

Rechts neben dem Eingabefeld startet 🎤 die Spracheingabe, ein zweiter Klick sendet die Nachricht,
**Escape** bricht ab. Ein kurzer Ton zeigt, dass das Mikrofon zuhört (abschaltbar unter ⚙ → Stimme). Antworten auf gesprochene Nachrichten werden vorgelesen (Escape stoppt das
Vorlesen). Aufnahme, Spracherkennung und Sprachausgabe laufen lokal:

- Spracherkennung: [faster-whisper](https://github.com/SYSTRAN/faster-whisper), Modell `small` (≈ 480 MB)
- Sprachausgabe: [Piper](https://github.com/OHF-Voice/piper1-gpl), Stimme `de_DE-pavoque-low` (≈ 60 MB);
  geht Piper nicht, eine installierte macOS-Stimme bzw. die eingebaute Windows-Stimme

Modell und Stimme werden beim ersten Gebrauch im Datenordner unter `speech` geladen, die erste
Aufnahme dauert deshalb länger. macOS fragt beim ersten Klick auf das Mikrofon nach der
Aufnahmefreigabe (änderbar unter Systemeinstellungen → Datenschutz & Sicherheit → Mikrofon).
Andere Größen und Stimmen über `PDA_WHISPER_MODEL` (`tiny`, `base`, `medium` …), `PDA_PIPER_VOICE`,
`PDA_SPEECH_LANGUAGE` und `PDA_MAC_VOICE` (siehe [backend/config.py](backend/config.py)).

**Sprach-Makro:** **Strg+Alt+Leertaste** (Windows) bzw. **⌘+⌥+Leertaste** (macOS) funktioniert auch bei
geschlossenem Popup. Erster Druck: EVE hört zu (Startton; ohne Ton ein Hinweis am Symbol), zweiter Druck: die Frage geht ab
(spätestens nach 60 Sekunden). Die Antwort meldet sich dann von selbst wie eine proaktive Meldung - das Popup
öffnet sich mit Frage und Antwort im Chat, und sie wird vorgelesen. Anderes Kürzel: `PDA_VOICE_HOTKEY`
(z. B. `Ctrl+Shift+F8`, leer = aus).

Unter ⚙ Einstellungen → **Stimme** lassen sich die Piper-Stimme samt Tempo wählen und vorher
anhören, darunter die Thorsten-Stimmen von Piper, auch die emotionale mit acht Sprechern.
Eine neue Stimme wird beim ersten Vorlesen einmal heruntergeladen (≈ 63–114 MB).

### Reise-Assistent

„Wie komme ich zum nächsten Termin?“ – oder der feste Befehl `reise`. Der Assistent nimmt den
nächsten Termin mit Ort aus Google Calendar. Start ist der Ort des vorigen Termins, beim ersten
Termin des Tages die Heimatadresse (fragt der Assistent beim ersten Mal ab).

**Bewertung:** Verglichen werden Auto, Bahn/ÖPNV (mit Bus und Tram), Taxi, Fahrrad und zu Fuß.
Empfohlen wird das Verkehrsmittel mit den geringsten
**Kosten = Preis + Reisezeit × Zeitwert × Wetterfaktor** (Standard 25 €/h). **Kostenlose
Verkehrsmittel** (zu Fuß, Fahrrad, mit Deutschlandticket auch Bus und Bahn) stehen grundsätzlich
vorn – außer Rad und zu Fuß bei schlechtem Wetter.

**Ansicht:** Je Verkehrsmittel ein Reiter mit Zeiten, Preis, Wegbeschreibung und Karte. Bus und Bahn
zeigen Etappen in Linienfarben, Soll-Zeit und Prognose, Gleis/Steig, Zwischenhalte, Hinweise und
Umstiegszeiten. Die OpenStreetMap-Kacheln lädt das Backend und bettet sie ein (Cache zwei Wochen in
`map_tiles/` im App-Datenordner); das iframe lädt selbst nichts aus dem Netz.

- **Heimweg:** Steht heute kein Termin mit Ort mehr an, zeigt `reise` bis 3 Stunden nach dem letzten
  Termin den Weg nach Hause. Im Chat geht auch „Wie komme ich heim?“.
- **Erinnerung:** 15 Minuten vor der empfohlenen Abfahrt meldet sich EVE von selbst. Kurz vorher
  wird der Weg mit aktuellen Abfahrten und Verspätungen neu berechnet; liegt der nächste Termin im
  selben Gebäude, entfällt die Meldung. Gelesen werden alle sichtbaren Kalender, auch abonnierte.
- **Orte aus dem Kalender:** Steht als Ort nur ein Raum (z. B. „LE1-C3.05 Vorlesung“), lässt sich unter
  ⚙ → Reise → Allgemein ein Ortskürzel eintragen (`LE1 = Lerchenstraße 1, 70174 Stuttgart`) – oder man
  sagt es dem Assistenten. Kürzel mit Regex-Zeichen gelten als regulärer Ausdruck für den ganzen Ort.
- **Wetter:** Bei Regen oder Schnee zählt die Zeit auf dem Rad und zu Fuß doppelt, bei Kälte und
  (nur Rad) starkem Wind zusätzlich ×1,3. Die Vorhersage kommt von Open-Meteo.
- **Bahn/ÖPNV:** Im **VVS-Gebiet** fragt der Assistent die VVS-Auskunft (Echtzeit, Gleise, echter
  Preis), sonst **[Transitous](https://transitous.org)** (deutschlandweit, Tür zu Tür). Fallen beide
  aus, setzt er Zugverbindungen aus den Abfahrtstafeln der DB selbst zusammen (höchstens drei
  Umstiege, Preise als Tarif-Schätzung mit ≈ markiert). Erlaubt sind standardmäßig bis zu zwei
  Umstiege (einstellbar 0–3). Abschalten: `PDA_TRANSITOUS_URL=` bzw. `PDA_VVS_URL=` in der `.env`.

**Einstellungen** unter ⚙ Einstellungen → **Reise**: Heimatadresse, verglichene Verkehrsmittel,
Zeitwert, Puffer, Deutschlandticket, Umstiege, Fußwege, Auto/Taxi, Fahrrad, Wetter, Erinnerung und
Preisschätzung. Gespeichert wird in `preferences.json` im App-Datenordner.

**Einrichtung** – ohne Key fällt nur der betroffene Teil weg; alle Dienste sind kostenlos:

| Dienst | Wofür | Einrichtung |
|---|---|---|
| openrouteservice (Pflicht) | Adressen, Routen und Fahrzeiten für Auto, Taxi, Fahrrad, zu Fuß | Key auf [openrouteservice.org](https://openrouteservice.org/dev/#/signup) → `PDA_ORS_KEY` |
| VVS-Auskunft | ÖPNV im VVS-Gebiet mit Echtzeit und Preis | ohne Key |
| Transitous | Bahn/ÖPNV mit Bus und Tram | ohne Key ([nicht-kommerzielle Nutzung](https://transitous.org/api/)) |
| DB API Marketplace | Ersatz, wenn Transitous ausfällt; Bahnhöfe | [developers.deutschebahn.com](https://developers.deutschebahn.com): „OpenBoards“, „StaDa - Station Data“ und „Timetables“ abonnieren → `PDA_DB_CLIENT_ID`, `PDA_DB_API_KEY` |
| Google Calendar | Termine | siehe [Google Kalender](#google-kalender) |
| Tankerkönig | aktuelle Spritpreise (sonst 1,80 €/l) | Key auf [creativecommons.tankerkoenig.de](https://creativecommons.tankerkoenig.de) → `PDA_TANKERKOENIG_KEY` |
| Open-Meteo | Wetter | ohne Key |

**Grenzen:** openrouteservice kennt keinen Echtzeit-Verkehr, die Autofahrzeit erhält deshalb einen
Stau-Aufschlag (Standard 1,15). Die DB-APIs liefern nur Tafeln und keine Verbindungssuche und keine
Preise; Busse und Straßenbahnen kennen sie nicht.

### Morning Assistant

Unter **⚙ Einstellungen → Proaktive Meldungen → Morning Assistant** das tägliche Briefing aktivieren.
Voreingestellt ist **07:00 Uhr** (lokale Zeit); läuft EVE erst später, wird das Briefing am selben
Tag nachgeholt. Die vier Themen erscheinen als Karten im Anzeigebereich; der Chatbefehl
`morning briefing` ruft das Briefing jederzeit ab.

- **Termine** aus den eingeblendeten Google-Kalendern.
- **Wetter** für den eingestellten Ort: Tiefst- und Höchstwert, Wetterlage und stündliche Werte
  ([Open-Meteo](https://open-meteo.com/en/docs), ohne Key).
- **Aktien:** bis zu fünf Kürzel (z. B. `AAPL, MSFT, IBM`) mit Schlusskurs, Veränderung zum Vortag
  und Kurslinie über bis zu sieben Handelstage. Benötigt einen
  [Alpha-Vantage-Schlüssel](https://www.alphavantage.co/support/#api-key) (`PDA_ALPHAVANTAGE_KEY`;
  kostenlos 25 Anfragen am Tag).
- **Musik:** wechselnder Songvorschlag nach Genre, öffnet sich in Spotify (App oder Browser).

Fällt eine Quelle aus oder fehlt ihr Schlüssel, zeigt EVE die übrigen Teile. Wetter und Börse stehen
zusätzlich als Chat-Werkzeuge bereit (`get_weather_forecast`, `get_stock_quotes`), z. B. „Wie wird
das Wetter morgen in Stuttgart?“.

### MCP-Server und Werkzeuge

Externe MCP-Server werden in [mcp_servers.json](mcp_servers.json) eingetragen – im selben Format wie
bei Claude Desktop:

```json
{
  "mcpServers": {
    "pda":        { "command": "python", "args": ["mcp_servers/pda_server.py"] },
    "filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "C:/Users/me/Documents"] }
  }
}
```

Unterstützt werden Server über **stdio**. `"python"` startet dasselbe Python, mit dem das Programm
läuft; `"disabled": true` schaltet einen Eintrag ab. Nach Änderungen das Programm neu starten.

Der eigene Server [mcp_servers/pda_server.py](mcp_servers/pda_server.py) (offizielles MCP-SDK) bietet
Werkzeuge für Uhrzeit und Rechnen, E-Mail (`send_email`, `list_emails`, `read_email`,
`read_attachment`, `reply_email`, `save_email_draft`, `organize_email`, `delete_email`), Google
Kalender (`list_calendar_events`, `create_calendar_event`, `update_calendar_event`,
`delete_calendar_event`, `find_free_time`, `respond_to_calendar_invitation`), Google Tasks
(`list_tasks`, `create_task`, `update_task`, `complete_task`, `delete_task`, `move_task`,
`create_task_list`) sowie Wetter und Börse. Mit `mcp dev mcp_servers/pda_server.py` lässt er sich
ohne Assistent im Browser ausprobieren. Werkzeuge mit dem Präfix `watch_` sind nur für den Wächter
bestimmt und für das Sprachmodell unsichtbar.

**Rückfrage bei riskanten Aktionen:** Aufgaben löschen, Termine ändern oder löschen, Einladungen
beantworten und Mails löschen führt der Assistent erst aus, wenn die nächste Nachricht zustimmt
(z. B. „ja“). Das ist fest eingebaut: So kann Text aus einer fremden Mail oder Einladung nichts
allein auslösen.

#### E-Mail

In der `.env` den SMTP-Zugang sowie die erlaubten Empfänger (`PDA_MAIL_RECIPIENTS`) eintragen (bei
Gmail mit App-Passwort). Der Assistent kann **nur an diese Adressen** schreiben; steht ein Name davor
(`Anna Müller <anna@example.com>`), reicht beim Senden der Name. Zum **Lesen** (IMAP) werden Server,
Login und Passwort aus dem SMTP-Zugang abgeleitet, abweichend über `PDA_IMAP_*`. Lesen ändert nichts,
Mails bleiben ungelesen. Der Assistent kann außerdem antworten, Entwürfe ablegen, Mails markieren,
archivieren und in den Papierkorb verschieben.

**Anhänge** erscheinen im Chat unter der Antwort und lassen sich öffnen oder in den Download-Ordner
speichern. Den Text von PDF-, Word-, Excel-, PowerPoint- und Textdateien kann der Assistent lesen und
zusammenfassen.

#### Google Kalender

Der Assistent liest Termine aller eingeblendeten Kalender, legt neue an (auch als Serie und mit
Erinnerungen), findet freie Zeit und warnt vor Überschneidungen. Einladen kann er nur Kontakte aus
`PDA_MAIL_RECIPIENTS`. Einmalige Einrichtung:

1. In der [Google Cloud Console](https://console.cloud.google.com/) ein Projekt anlegen und die
   **Google Calendar API** und die **Google Tasks API** aktivieren.
2. Unter *Google Auth Platform* den Zustimmungsbildschirm einrichten und unter *Datenzugriff* die
   Bereiche `calendar.events`, `calendar.readonly` und `tasks` hinzufügen.
3. Unter *Zielgruppe* **Extern** und **Testen** einstellen und die eigene Gmail-Adresse als
   *Testnutzer* eintragen (sonst `403 access_denied`).
4. Unter *Clients* einen OAuth-Client vom Typ **Desktop-App** anlegen und die JSON-Datei herunterladen.
5. Im Projektordner ausführen:
   `.venv/bin/python mcp_servers/google_calendar.py "<Pfad zur JSON-Datei>"` (macOS) bzw.
   `.venv\Scripts\python mcp_servers\google_calendar.py "<Pfad zur JSON-Datei>"` (Windows).
6. Im Browser anmelden und alle Berechtigungen erlauben (Warnung „nicht überprüfte App“ über
   *Erweitert* → *Weiter zu …* überspringen).
7. EVE neu starten. Test: „Was steht diese Woche an?“

Im Status „Testen“ läuft die Anmeldung nach **7 Tagen** ab; dann denselben Befehl ohne Pfad erneut
ausführen. Die Anmeldedaten liegen außerhalb des Repos (Windows: `%APPDATA%\PersonalDigitalAgent\google\`,
macOS: `~/PersonalDigitalAgent/google/`, eigener Ort: `PDA_GOOGLE_DIR`).

#### Google Tasks

Der Assistent liest, erstellt, ändert, erledigt, löscht und verschiebt Aufgaben und Unteraufgaben und
legt neue Listen an. Tasks nutzt dieselbe Anmeldung wie der Kalender.

### Proaktive Meldungen

EVE kann sich **von sich aus** melden. **⌘+⌥+P** (macOS) bzw. **Strg+Alt+P** (Windows) holt den
**Kalender von heute**, auch bei geschlossenem Popup: Das Popup öffnet sich von selbst, die Tagesansicht
erscheint in der Anzeige (intern auf Mikus Board), und das Sprachmodell sagt kurz, was heute noch ansteht -
mit 🔔 im Chat und vorgelesen; „Kalender anzeigen“ im Chat holt die Ansicht zurück. Ohne Sprachmodell listet
EVE die anstehenden Termine selbst auf, ohne Google-Anmeldung meldet sie, warum der Kalender fehlt.
Zum Vorführen ohne Kalender: Rechtsklick aufs Symbol → „Proaktive Meldung testen“. Man kann auf jede
Meldung direkt antworten.

Läuft gerade ein Spiel oder Video im Vollbild, schiebt sich das Popup nicht darunter: Es erscheint ganz oben und ohne
dem Spiel den Fokus zu nehmen (Vollbild-Spiele minimieren sich sonst gern) - auf dem Bildschirm mit dem Symbol oder,
wenn das Spiel dort läuft, unten rechts auf einem anderen Bildschirm ([backend/desktop/foreground.py](backend/desktop/foreground.py)).

Im Betrieb prüft ein **Wächter** ([backend/watcher.py](backend/watcher.py)) alle paar Minuten
Postfach, Aufgaben und Kalender. Einstellbar unter **⚙ Einstellungen → Proaktive Meldungen**:

- **Allgemein:** Prüfabstand, Art der Meldung (Popup, Systembenachrichtigung, nur Chat), Vorlesen,
  Ruhezeit, Wochentage, Höchstzahl pro Stunde.
- **Morning Assistant:** siehe oben.
- **E-Mail:** Das Sprachmodell entscheidet nach eigenen Kriterien, was wichtig ist; eigene Regeln
  (Absender und Wörter für „immer“ und „nie“) haben Vorrang, Newsletter werden erkannt.
- **Aufgaben:** Eine Uhrzeit in Notiz oder Titel (`um 18 Uhr`, `18:30`) gilt am Fälligkeitstag als Termin.
- **Kalender:** bis zu zwei Erinnerungen, ganztägige Termine, neue Einladungen, Filter.

Umgebungsvariablen: `PDA_PROACTIVE_HOTKEY` (z. B. `Ctrl+Shift+F9`, leer = aus),
`PDA_PROACTIVE_SPEAK=0`, `PDA_PROACTIVE_OPEN_POPUP=0`, `PDA_PROACTIVE_WATCH=0` (Wächter aus).

### Einstellungen

**⚙ Einstellungen** öffnet ein Formular über dem ganzen Popup. Gespeichert wird in
`preferences.json` im Datenordner (macOS: `~/Library/Application Support/PersonalDigitalAgent`,
Windows: `%APPDATA%\PersonalDigitalAgent`, eigener Ort: `PDA_APP_DATA_DIR`).

- **Antworten:** Länge, Tiefe, Darstellung, Ton, Anrede, Sprache, Emojis, Rückfragen, Freitext.
- **Werkzeuge:** je Werkzeuggruppe, ob der Assistent sie nutzt, wie ausführlich er Ergebnisse
  wiedergibt und ob oben eine Ansicht erscheint; für E-Mail zusätzlich Felder, Umfang und Rückfrage
  vor dem Senden. Werkzeuge neuer MCP-Server erscheinen automatisch.
- **Proaktive Meldungen, Stimme, Reise, Begleiter, Zugangsdaten:** siehe die jeweiligen Abschnitte.

### Gespeicherte Chats

Ein neues Gespräch ist **temporär**: Es verschwindet bei **＋ Neuer Chat**, beim Wechsel in einen anderen
Chat und beim Beenden. Das **Lesezeichen** oben in der Chatleiste speichert den aktuellen Chat - ab dann
auch jede weitere Nachricht darin; ein zweiter Klick macht ihn wieder temporär (er verschwindet aus der
Liste, bleibt aber im Fenster). Unter ⚙ Einstellungen → **Chats** lässt sich stattdessen
**„Alle Chats automatisch speichern“** einschalten. Der Knopf **Verlauf** im Eingabefeld blendet den
Chatverlauf aus: Nur die Eingabe bleibt, die Ansicht bekommt den Platz - auf der Miku-Bühne verschwindet die
Chat-Karte samt Hintergrund, die Figur ist frei zu sehen. Proaktive Meldungen erscheinen dann über der
Eingabe. Eine neue Nachricht blendet den Verlauf wieder ein. Der Knopf **Chats** (links oben) zeigt alle gespeicherten Chats,
zuletzt benutzte zuerst: Klick setzt einen Chat fort, **＋ Neuer Chat** (oder `neu`) beginnt einen
neuen, der Papierkorb löscht ihn. Ab sechs Chats erscheint ein Suchfeld. Gespeichert wird lokal unter
`chats/` im Datenordner (höchstens 100 Chats, eigener Ort: `PDA_CHATS_DIR`).

### Miku: 3D-Assistentin intern oder extern

Aus dem Projekt *MultifunctionalToolbar* (Plugin „3D Assistent“) übernommen: die Figur Miku mit Raum, Board,
Animationen, Mimik, Lippensync und eigener Stimme. Miku ist eine der Figuren unter ⚙ → Begleiter → Figur (Standard).
Nur mit ihr gibt es oben in der Kopfzeile den Schalter **Intern | Extern** (auch unter ⚙ → Begleiter). Wechselt man auf
Miku, stellt EVE die Stimme auf eine Miku-Stimme um (falls eingerichtet); bei einer anderen Figur kommt die vorige
Stimme zurück und die Darstellung wird „extern“.

- **Intern:** Das Popup wird breiter und zur Bühne. Miku steht im 3D-Raum, rechts das Board - dort erscheinen alle
  Ansichten (Kalender, Reiseplan, Morning-Briefing, Bildersuche, gelesene Webseiten). Der Chat liegt als Karte im
  Streifen unter dem Board, „Chat groß“ zieht ihn hoch. Der Blick folgt dem Mauszeiger auch außerhalb des Fensters.
  ☰ oben rechts in der Bühne öffnet Mikus Steuerung (Gesten, Clips, Raum, Licht, Stationen, Lautstärke).
- **Extern:** Das Popup bleibt wie gewohnt; Miku steht als Begleiter daneben (Figur „Miku“ in ⚙ → Begleiter, dort
  auch die bisherigen GLB-Figuren). Wohin sie geradeaus schaut, stellt ⚙ → Begleiter → „🎯 Blick des Begleiters
  kalibrieren“ ein: danach die Maus 3 s lang dorthin halten (z. B. Bildschirmmitte oder Kamera). Auf der Bühne geht
  das über ☰ → 👀 Blick.

Antwortet der Assistent, spricht Miku die Antwort selbst (Ton im Viewer, der Mund folgt der Lautstärke) und führt
dabei **Aktionen** aus, die das Sprachmodell in eckigen Klammern schreiben darf, z. B.
`[geste.winken] Hallo! [station.Board Mitte] Hier siehst du den Plan.` Welche Gesten, Ausdrücke und Stationen es gibt,
meldet die Figur selbst (`backend/miku/avatar.py`); Chat und Verlauf zeigen den Text ohne Aktionen. Ist keine Figur zu
sehen, liest EVE wie bisher mit Piper vor.

**Stimme:** Unter ⚙ → Stimme stehen neben Piper die Miku-Stimmen (Deutsch, Englisch, Japanisch): Edge-TTS (online)
plus RVC (lokal), als eigener Dienst in [miku_tts/](miku_tts/) mit eigener venv - einmalig `miku_tts\setup_tts.bat`
ausführen (≈ 1,4 GB) oder mit `PDA_MIKU_TTS_DIR` auf eine in der Toolbar eingerichtete Stimme zeigen. Ohne Internet
oder ohne Dienst spricht Piper. Ist eine Miku-Stimme gewählt, lädt EVE sie schon beim Start im Hintergrund und wärmt sie
einmal auf (`PDA_MIKU_TTS_PRELOAD=0` = erst beim ersten Sprechen). Proaktive Meldungen, Erinnerungen und Timer
erscheinen erst, wenn ihr Ton fertig ist (höchstens 90 s, `SPEECH_PREPARE_TIMEOUT_S`): EVE erzeugt vorher genau die
Sätze, die Miku anfordern wird ([backend/miku/speech_plan.py](backend/miku/speech_plan.py)) - sie spricht sofort.
Hat Miku 30 Minuten nichts gesagt, beendet EVE den Stimmdienst und gibt so ≈ 600 MB RAM frei
(`PDA_MIKU_TTS_IDLE_MIN`, `0` = nie). Er lädt wieder, sobald das Popup aufgeht - bis die Antwort kommt, ist er bereit -
oder bevor eine proaktive Meldung erscheint.

**Dateien:** Viewer in [frontend/miku/](frontend/miku/) (three.js, eigenes README), Modelle per **Git LFS**
(`git lfs install`, dann `git lfs pull`). Der lokale Server [backend/miku/server.py](backend/miku/server.py) liefert
nur diesen Ordner aus, nur auf 127.0.0.1 und mit Token für alles Dynamische (Stimme, Vorschaubilder, Einstellungen).
`PDA_MIKU=0` schaltet Miku ganz ab. Der 3D-Raum „Arona room“ ist von C4_62195 (Sketchfab, CC BY 4.0).

**Lizenz des Miku-Modells:** Die Figur (`frontend/miku/assets/models/miku/model.glb`) beruht auf **„Appearance Miku あぴミク“**
von **ままま (mamamana)**, Physik-Setup von アラン・スミシー - <https://piapro.jp/t/KPU3>. Das Modell ist frei
verwendbar, aber **nur für nicht-kommerzielle Zwecke**; der Name des Autors muss genannt werden. Bearbeiten ist im
Rahmen der Piapro Character License (PCL) erlaubt. Appearance Miku © Angel Project/ASCII Media Works Inc.,
Hatsune Miku © Crypton Future Media, Inc. (www.piapro.net). Wer EVE kommerziell nutzen will, muss Miku entfernen
(`PDA_MIKU=0` und die Modelle aus dem Repository) oder vorher die Erlaubnis der Rechteinhaber einholen.

### Internet, Bilder und GIFs, Anzeige, Timer

- **Websuche:** MCP-Server `web` ([mcp_servers/web_server.py](mcp_servers/web_server.py)): `web_search` (DuckDuckGo
  über ddgs, ohne Schlüssel) und `web_fetch` (Text einer Seite, nur öffentliche Adressen). Hat eine Antwort keine
  eigene Ansicht, zeigt die Anzeige die gelesene Seite - an der Stelle, an der die Antwort steht, in einer Sandbox
  ohne Skripte. Abschaltbar unter ⚙ → Begleiter.
- **Bilder- und GIF-Suche:** `image_search` (DuckDuckGo) und `gif_search` (KLIPY, kostenloser Schlüssel unter
  ⚙ → Zugangsdaten). Die Treffer erscheinen als Raster, ein Klick kopiert das Bild bzw. GIF in die Zwischenablage.
  Vorschaubilder lädt EVE selbst (nur JPEG/PNG/GIF/WebP von öffentlichen Adressen); das Modell bekommt nur die Anzahl.
- **Anzeige (Board):** Mit `show_on_board` bringt der Assistent Tabellen, Listen, Anleitungen und kleine Formulare
  selbst auf die Anzeige. Knöpfe und Felder darin funktionieren: Antippen geht als Nachricht „Auf dem Board angetippt:
  …“ an ihn. Das HTML des Modells läuft ohne Skripte und ohne Nachladen aus dem Netz (Content-Security-Policy).
- **Timer und Pomodoro:** `timer_start`, `timer_status`, `timer_cancel`, `pomodoro_start`. Ist die Zeit um, meldet
  sich EVE wie bei einer proaktiven Meldung und sagt den gewünschten Satz.

### Qt-Plugins der Toolbar auf der Anzeige

EVE lädt die Plugins der *MultifunctionalToolbar* direkt aus deren Ordner (`PDA_PLUGINS_DIR`, z. B.
`C:\…\MultifunctionalToolbar\scripts`) - keine Kopie, neue oder geänderte Plugins gelten sofort
([backend/plugins/](backend/plugins/)). Ohne den Ordner gibt es keine Plugins.

- **Werkzeuge:** Was Plugins in `ASSISTANT_TOOLS` anbieten (Timer, Kalender, Dateisuche, Bilder- und GIF-Suche …),
  bekommt der Assistent. Gleichnamige Werkzeuge des PDA (`timer_start`, `image_search`, `gif_search`) treten dann
  zurück - die Plugins haben Vorrang. Umgekehrt beim Kalender: Ist der Google-Kalender angemeldet, treten die
  Werkzeuge des Kalender-Plugins (lokale ICS-Datei) zurück und Termine kommen von Google
  (`PLUGIN_TOOLS_REPLACED_BY_GOOGLE` in backend/config.py). **Rückfall:** EVE frischt alle 10 Minuten die Abos
  des lokalen Kalenders auf (z. B. das iCal-Abo von Google, im Kalender über „Abo (URL)“ mit der privaten
  iCal-Adresse eingetragen) - auch wenn sein Fenster zu ist - und prüft dabei, ob Google antwortet. Bricht die
  Verbindung ab (Anmeldung abgelaufen, offline, Fehler), übernimmt der lokale Kalender mit dem zuletzt geladenen
  Stand, bis Google wieder antwortet ([backend/plugins/calendar_sync.py](backend/plugins/calendar_sync.py),
  `PDA_CALENDAR_SYNC_S`, 0 = aus). Dazu `show_plugin` („zeig mir den Kalender“, „öffne Minesweeper“) und
  `toolbar_list_plugins`.
- **Live auf der Anzeige:** Das bediente Plugin erscheint extern in der Anzeige, intern auf Mikus Board - als echtes
  Qt-Fenster, das verdeckt unter dem Popup liegt. Die Anzeige zeigt laufend Bilder davon (10 pro Sekunde) und gibt
  Maus und Rad zurück; nach einem Klick tippt man direkt hinein. ✕ nimmt es von der Anzeige, es läuft weiter (ein
  Timer meldet sich trotzdem). Meldungen der Plugins (`services.say`, z. B. „Zeit ist um“) spricht EVE bzw. Miku.
- Nicht geladen wird `3D Assistent.py` (das ist Miku selbst; `PDA_PLUGINS_EXCLUDE`). Plugins sind Python-Code aus
  deinem Toolbar-Ordner und laufen im Prozess von EVE.

### Weitere Sprachmodelle und Denkmodus

Neben Gemini, lokalem Ollama und dem Claude-Abo stehen in der Modellauswahl, sobald der Schlüssel unter
⚙ → Zugangsdaten steht:

- **Ollama-Cloud** (`OLLAMA_API_KEY`, ollama.com/settings/keys) - große Modelle, die auf ollama.com laufen.
- **Claude (API)** (`ANTHROPIC_API_KEY`, platform.claude.com; Paket `anthropic` aus requirements-claude.txt) -
  `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5` (`PDA_CLAUDE_API_MODELS`). Die Werkzeuge laufen lokal.

**💭 Denkmodus** neben der Modellauswahl: gründlichere, aber langsamere Antworten (Ollama-Modelle mit Denkmodus wie
qwen3; bei Claude höherer Aufwand). Kleine lokale Modelle schreiben Werkzeuge manchmal als Text
(`[web_search query="…"]`) - EVE führt sie dann trotzdem aus.

### Designs und 3D-Begleiter

Über den Design-Knopf stehen zahlreiche Farbschemata und Stile zur Wahl (u. a. Apple, Glas, Material,
Gameboy, Win 95, Terminal, Cyberpunk, Bauhaus, Papier, Kontrast); jedes Design hat eine eigene Szene
im Ladebildschirm.

Neben dem Popup kann ein **3D-Begleiter** stehen, der den Zustand des Assistenten zeigt (bereit, hört
zu, denkt, spricht). Unter **⚙ Einstellungen → Begleiter** lässt er sich ein- und ausblenden, die
Seite wählen und die **Figur** austauschen. Zur Auswahl steht jede `.glb`/`.gltf` in
[frontend/miku/assets/models/figures/](frontend/miku/assets/models/figures/) (dazu immer die eingebaute Figur); `PDA_COMPANION_MODEL` kann auf
eine andere Datei zeigen, `PDA_COMPANION=0` schaltet den Begleiter ganz ab.

Eine gleichnamige `.json` neben dem Modell passt es an:

```json
{ "title": "Mein Modell", "yaw": 35, "size": 0.85, "lift": -0.17, "hover": false, "eyes": "iris", "iris_hue": [160, 260] }
```

| Feld | Bedeutung | Standard |
|---|---|---|
| `title` | Name in den Einstellungen | Dateiname |
| `yaw` | zusätzliche Drehung in Grad (schaut immer zum Popup) | 0 |
| `size` | Größe relativ zur eingebauten Figur (0.2–3) | 1 |
| `lift` | höher (+) / tiefer (−), in Figurhöhen (−1 bis 1) | 0 |
| `hover` | schweben; `false` = steht und wippt nur leicht | true |
| `eyes` | `glow`: Augen-Textur als Leuchtmaske; `iris`: nur die Iris nimmt die Zustandsfarbe an; `keep`: unverändert | glow |
| `iris_hue` | Farbtonbereich der Iris in Grad | [160, 260] |

Teile namens `Head`/`Kopf` und `Arm_L`/`Arm_R` bewegen sich einzeln, leuchtende Materialien bekommen
die Zustandsfarbe, mitgelieferte Animationen laufen. Empfohlen: unter ~30.000 Polygonen und
Texturen bis 2K; Draco-komprimierte Modelle werden nicht unterstützt.

---

## Architektur

Das Popup ist eine Webseite (HTML/CSS/JavaScript), die in einem eingebetteten Chromium
(Qt WebEngine, PyQt5) läuft. Die Logik ist in Python geschrieben. Eine **Brücke** verbindet beide
Seiten: JavaScript ruft Python-Funktionen auf, als wären es JavaScript-Funktionen, und das Backend
kann von sich aus Ereignisse an das Frontend schicken.

### Ordnerstruktur

```
main.py                 Einstiegspunkt
mcp_servers.json        MCP-Server, deren Werkzeuge der Assistent nutzt
.env.example            Vorlage für die .env (Keys und Zugangsdaten)
mcp_servers/            eigene MCP-Server (eigene Prozesse): pda_server.py, Mail, Kalender, Tasks, Wetter/Börse
frontend/               läuft im Browser: Popup, Einstellungen, Chats, Designs, Begleiter, Ladebildschirm
  miku/                 Miku-Viewer aus der Toolbar (three.js, Raum, Board)
    assets/             alle Bilder und Modelle: models/miku (Figur + .blend), models/room (3D-Raum),
                        models/figures (Begleiter-Figuren), board (Bild + Maske), sky, room2d (gezeichneter Raum als SVG),
                        effects (Lichtnetz, Bodenschatten), backgrounds (Git LFS für miku/room)
  character.js          Bühne (intern) bzw. Miku als Begleiter (extern) im Popup
miku_tts/               Miku-Stimme: Edge-TTS + RVC als eigener Dienst mit eigener venv (setup_tts.bat)
  templates/            Jinja2-Templates für den Anzeigebereich
backend/                läuft in Python
  api.py                Schnittstelle zum Frontend (nur diese Funktionen sieht das JavaScript)
  events.py             Ereignisse vom Backend ans Frontend (Push)
  presenter.py          Antwort des Assistenten → {"text", "html", "attachments"}
  rendering.py, views.py  Ansicht-Anfragen (TemplateView/HtmlView) → HTML
  proactive.py, watcher.py  proaktive Meldungen und Wächter
  speech.py             Spracheingabe und -ausgabe
  config.py, api_keys.py  Einstellungen, Keys aus der .env
  miku/                 Miku: lokaler Server für den Viewer, Stimme, [aktionen], Anleitung für die Figur
  plugins/              Qt-Plugins der Toolbar: Werkzeuge, Fenster live auf der Anzeige
  assistant/            Assistent: Modelle (Gemini, Ollama, Claude), Tool-Schleife, Befehle, Einstellungen
    skills/             Fähigkeiten: travel/ (Reise-Assistent), morning.py (Briefing)
  integrations/         externe Dienste: MCP-Client, Google Calendar, ORS, DB, VVS, Transitous, Wetter …
  bridge/               Verbindung Frontend ↔ Backend (QWebChannel)
  desktop/              Qt-Hülle: Tray-Icon, Popup-Fenster, Begleiter-Fenster, Hotkey, Bildschirmlayout
tests/                  automatische Tests (pytest), gegliedert wie backend/
```

### Frontend und Backend

```
FRONTEND (frontend/, läuft im Browser)      BACKEND (backend/, läuft in Python)

popup.js ── await chat("…") ─────────────►  api.py ──► Assistent (assistant/)
                                                          │  Fähigkeiten (skills/) und
                                                          │  Werkzeuge (MCP, integrations/)
                                                          ▼
iframe   ◄── fertiges HTML ◄── Template (frontend/templates/) + Daten des Assistenten
Chat     ◄── Nachricht ohne Eingabe ◄──── presenter.push(…)   z. B. Morning-Briefing
```

Die beiden Seiten kennen sich nur über **drei Verträge**:

1. **Funktionen:** Jede öffentliche Funktion in [backend/api.py](backend/api.py) ist im Frontend unter
   demselben Namen aufrufbar (`await name(...)`).
2. **Ansicht-Anfragen:** `TemplateView(template, data)` füllt ein Template aus `frontend/templates/`,
   `HtmlView(html)` zeigt eigenes HTML ([backend/views.py](backend/views.py)).
3. **Ereignisse (Push):** `events.publish(name, payload)` im Backend kommt im Frontend bei
   `onPythonEvent(name, handler)` an.

[backend/desktop/application.py](backend/desktop/application.py) ist der *Composition Root*: die
einzige Stelle, an der Tray-Icon, Popup, Brücke und Auslöser erzeugt und per Qt-Signal verbunden
werden. Die Bausteine kennen sich gegenseitig nicht und sind einzeln testbar.

### Brücke JavaScript ↔ Python

- [function_registry.py](backend/bridge/function_registry.py) sammelt alle öffentlichen, in `api.py`
  definierten Funktionen.
- [web_bridge.py](backend/bridge/web_bridge.py) registriert ein `QObject` auf einem `QWebChannel`.
  Aufrufe laufen in **einem Hintergrund-Thread**, damit das Popup bei langsamen Aufrufen (Sprachmodell,
  Web-APIs) nicht einfriert. Ergebnisse kommen als `{"ok": true, "result": …}` bzw.
  `{"ok": false, "error": …}` zurück; Fehler bringen das Programm nicht zum Absturz.
- [bridge_client.js](backend/bridge/bridge_client.js) erzeugt für jede Python-Funktion eine
  gleichnamige globale JavaScript-Funktion, die ein Promise zurückgibt.

### Weg einer Chat-Nachricht

```mermaid
sequenceDiagram
    actor U as Nutzer
    participant JS as popup.js
    participant B as Brücke (bridge/)
    participant API as api.py
    participant A as Assistent
    participant P as presenter / rendering

    U->>JS: Nachricht eingeben
    JS->>B: await chat(text)
    B->>API: chat(text) im Hintergrund-Thread
    API->>A: reply(text)
    alt fester Befehl
        A->>A: direkt beantworten
    else Sprachmodell
        A->>A: Modell ruft per Tool-Calling Werkzeuge auf (MCP, Fähigkeiten)
    end
    A-->>API: AssistantReply(text, view)
    API->>P: present(reply)
    P-->>API: {"text", "html"}
    API-->>B: Ergebnis
    B-->>JS: Promise erfüllt
    JS-->>U: Chat-Blase + neue Ansicht im iframe
```

### Assistent, Tool-Calling und MCP

- `ModelAssistant` ([model_assistant.py](backend/assistant/model_assistant.py)) ist die gemeinsame
  Grundlage für `GeminiAssistant`, `OllamaAssistant` und `ClaudeCodeAssistant`: Systemanweisung aus
  Einstellungen und Kontextwissen, Gesprächsverlauf, Tool-Calling-Schleife mit Rundenbegrenzung und
  Rückfrage bei riskanten Werkzeugen. `ModelPicker` wechselt zwischen den Anbietern.
- **Tool-Calling** ist die Modell-Seite (`LanguageModel`, `ToolCall` in
  [llm.py](backend/assistant/llm.py)), **MCP** die Werkzeug-Seite (`ToolProvider` in
  [tools.py](backend/assistant/tools.py)). Ob hinter einem `ToolProvider` eigener Python-Code oder ein
  MCP-Server steckt, merkt der Assistent nicht. `CompositeToolProvider` bündelt alle Werkzeuge.
- Der MCP-Client ([mcp_client.py](backend/integrations/mcp_client.py)) spricht synchron über stdio
  mit den Servern; startet ein Server nicht, fehlen nur dessen Werkzeuge, stürzt er ab, wird er neu
  gestartet.
- Assistent, Werkzeuge und Präferenzen sind über **Protokolle** (strukturelle Typisierung)
  entkoppelt; [tests/assistant/test_assistant_interfaces.py](tests/assistant/test_assistant_interfaces.py)
  zeigt, dass die Schnittstellen erfüllbar sind und zusammenspielen.

### Sicherheit

- **Templates:** Jinja2 maskiert alle Daten (Autoescaping); fehlende Pflichtdaten fallen sofort auf
  (`StrictUndefined`), Template-Namen mit Pfadanteilen werden abgelehnt.
- **Sandbox:** Das iframe hat `sandbox="allow-scripts"` ohne `allow-same-origin`. Skripte im
  angezeigten HTML kommen nicht an die Popup-Seite und damit nicht an die Python-Funktionen.
- **Chat:** Eigene Nachrichten und fremde Namen (Anhänge, Werkzeuge) werden mit `textContent`
  eingefügt; das Markdown der Antworten wird vor der Anzeige mit DOMPurify bereinigt.
- **E-Mail:** Versand nur an freigegebene Empfänger; Mailtext ist als fremde Daten markiert.
- **Anhänge:** Das Frontend erhält statt Pfaden zufällige IDs; nur Dateien aus dem Anhang-Ordner
  werden angenommen, ausführbare Dateien lassen sich nur speichern, nicht öffnen.
- **Keys:** Das Einstellungsformular erhält nie gespeicherte Werte; geschrieben werden nur bekannte
  Namen ohne Zeilenumbrüche.

---

## Erweitern

| Ziel | Ort / Vorgehen |
|---|---|
| neue Python-Funktion fürs Frontend | `def name(...)` in [backend/api.py](backend/api.py), im JavaScript `await name(...)` |
| neuer Chat-Befehl | Funktion in [backend/assistant/commands.py](backend/assistant/commands.py), in `COMMANDS` eintragen |
| Daten im Anzeigebereich | `TemplateView("default", {"title": …, "text": …, "columns": […], "rows": […]})` zurückgeben |
| neues Template | `frontend/templates/<name>.html.j2` anlegen (Vorlage: `default.html.j2`) |
| eigenes Werkzeug (MCP) | Funktion mit `@mcp.tool()` in [mcp_servers/pda_server.py](mcp_servers/pda_server.py) |
| fremder MCP-Server | Eintrag in [mcp_servers.json](mcp_servers.json) |
| neue Integration | Modul in [backend/integrations/](backend/integrations/__init__.py) (Konvention in der `__init__.py`) |
| neue Fähigkeit | Modul in [backend/assistant/skills/](backend/assistant/skills/__init__.py) mit einem `Skill`, in `SKILLS` eintragen |
| Nachricht ohne Eingabe | `presenter.push(AssistantReply(...))` aus beliebigem Thread |
| neuer Anlass für proaktive Meldungen | `Occasion` in `OCCASIONS` ([backend/proactive.py](backend/proactive.py)) |
| neue Einstellung | `Setting` in [backend/assistant/settings.py](backend/assistant/settings.py) – das Formular entsteht von selbst |

Beispiel – Python-Funktion im Frontend aufrufen:

```python
# backend/api.py
def add(a, b):
    return a + b
```

```js
// frontend/popup.js
const sum = await add(2, 3);
```

Beispiel – Assistent zeigt Daten im Anzeigebereich an (er liefert nur Daten, das Template macht
daraus die Ansicht):

```python
return AssistantReply(
    "Hier ist das Wetter.",
    TemplateView("default", {"title": "Wetter", "text": "18 °C, sonnig"}),
)
```

Funktionen mit `_` am Anfang bleiben privat. Argumente und Rückgabewerte müssen JSON-tauglich sein.

**Bekannte Fallstricke:** Qt 5.15 bringt Chromium 83 mit (kein `gap` bei Flexbox, kein
`replaceChildren()`); Funktionen aus `api.py` laufen im Hintergrund-Thread und dürfen keine
Qt-Widgets anfassen; Qt-Objekte wie die Brücke brauchen eine Python-Referenz; Funktionsnamen aus
`api.py` dürfen nicht mit JavaScript-Funktionen oder HTML-IDs kollidieren.

---

## Tests

```sh
# macOS
.venv/bin/python -m pip install -r requirements-dev.txt
.venv/bin/python -m pytest
```

```bat
rem Windows
.venv\Scripts\python -m pip install -r requirements-dev.txt
.venv\Scripts\python -m pytest
```

`pytest` misst bei jedem Lauf die Testabdeckung ([pytest.ini](pytest.ini), [.coveragerc](.coveragerc))
und schlägt fehl, wenn sie unter **80 %** liegt. Gemini, Ollama, Google, das Postfach und alle
Web-Dienste werden durch Attrappen ersetzt; es braucht weder Schlüssel noch Anmeldung. Neben
Unit-Tests gibt es Integrationstests (echte Brücke im Browser, MCP-Client gegen echte Server) und
Ende-zu-Ende-Tests des Popups. Die Qt-Tests öffnen kurz echte Fenster.

Die Tests laufen bei jedem Push automatisch über GitHub Actions
([.github/workflows/tests.yml](.github/workflows/tests.yml)).
