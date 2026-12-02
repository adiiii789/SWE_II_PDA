# Architektur – EVE

Ausführliche Beschreibung, wie das Projekt aufgebaut ist und warum. Für den Einstieg (Starten, Testen, wo arbeite ich?) reicht die [README](README.md).

Tray-Anwendung für macOS und Windows: Das Programm läuft im Hintergrund und zeigt ein Icon
in der macOS-Menüleiste bzw. im Infobereich der Windows-Taskleiste.

- **Linksklick** auf das Icon öffnet ein Popup: oben ein Anzeigebereich (iframe) für Daten,
  unten ein Chat mit einem Assistenten.
- **Rechtsklick** öffnet das Kontextmenü mit „Beenden“.

Das Popup ist eine Webseite (HTML/CSS/JavaScript), die in einem eingebetteten Chromium
(Qt WebEngine) läuft. Die Logik ist in Python geschrieben. Eine Brücke verbindet beide Seiten:
JavaScript ruft Python-Funktionen auf, als wären es JavaScript-Funktionen, und das Backend kann
von sich aus Nachrichten an das Frontend schicken.

## Inhalt

1. [Projektziel und Erweiterungspunkte](#projektziel-und-erweiterungspunkte)
2. [Ordnerstruktur](#ordnerstruktur)
3. [Frontend und Backend](#frontend-und-backend)
4. [Programmstart](#programmstart)
5. [Linksklick und Rechtsklick](#linksklick-und-rechtsklick)
6. [Brücke JavaScript ↔ Python](#brücke-javascript--python)
7. [Weg einer Chat-Nachricht](#weg-einer-chat-nachricht)
8. [Frontend](#frontend)
9. [Assistent und Schnittstellen](#assistent-und-schnittstellen)
10. [Konfiguration](#konfiguration)
11. [Tests und Coverage](#tests-und-coverage)
12. [Bekannte Fallstricke](#bekannte-fallstricke)
13. [Kurzanleitung: Erweitern](#kurzanleitung-erweitern)

---

## Projektziel und Erweiterungspunkte

Ziel ist **ein** durchgehender persönlicher KI-Assistent mit Google Gemini. Er
deckt drei Aufgabenbereiche ab, im Code **Fähigkeiten** (Skills) genannt:

| Fähigkeit | Wofür | Integrationen |
|---|---|---|
| `morning` | kurzes Briefing über den Tag | Google Calendar, Open-Meteo, Aktien-API, Musik – Kalender, Wetter und Börse über MCP-Werkzeuge (`watch_calendar_events`, `watch_morning_weather`, `watch_stock_quotes`) |
| `travel` | wie komme ich zum nächsten Termin? | Google Calendar, openrouteservice, DB Timetables, Tankerkönig |
| `organization` („Assistant²“) | Nachrichten verfassen, Tag organisieren | Google Calendar, Gmail, Google Keep |

**Warum ein Assistent statt drei?** Präferenzen, Gesprächsverlauf und Rückfragen gehören zu einer
Person. Google Calendar brauchen alle drei Bereiche, und Anfragen mischen sie oft („Wann muss ich
los, und schreib Max, dass ich später komme“). Das Sprachmodell wählt per Tool-Calling selbst
die passenden Werkzeuge, ein Umschalter oder Router zwischen Assistenten ist nicht nötig.

Der KI-Assistent mit Gemini und MCP-Werkzeugen läuft; die Fähigkeiten selbst und eigene
Integrationen sind **noch nicht umgesetzt**. Jede Anforderung hat einen festen Platz:

| Anforderung | Wo im Code | Stand |
|---|---|---|
| Fähigkeiten (morning, travel, organization) | `backend/assistant/skills/` – je ein `Skill` mit Integrationen, Anweisungen und optionalem Auslöser | travel fertig (`skills/travel/`), morning und organization offen |
| Integrationen (Calendar, Wetter, Gmail …) | `backend/integrations/` – Clients für externe Dienste, als Werkzeuge über die Fähigkeiten | Google Calendar, openrouteservice, DB Timetables, Tankerkönig |
| MCP-Server als Werkzeuge | `MCPToolProvider` in `backend/integrations/mcp_client.py`, Liste in `mcp_servers.json` | fertig (stdio), eigener Server `mcp_servers/pda_server.py` |
| Google Gemini | `GeminiModel` in `backend/assistant/gemini.py`, `GeminiAssistant` in `gemini_assistant.py` | fertig, Modellwahl im Popup |
| Claude (Abo) | `ClaudeCodeModel` in `backend/assistant/claude_code.py`, `ClaudeCodeAssistant` in `claude_code_assistant.py` | fertig, optional (`requirements-claude.txt`) |
| Autonom (z. B. Briefing ohne Eingabe) | `backend/proactive.py`: Anlass → Modell formuliert Meldung → Chat, Systembenachrichtigung, Vorlesen; `api.proactive_message(name)` | proaktive Meldung fertig (Popup öffnet sich von selbst), Test-Makro Strg+Alt+P / Tray-Menü; echte Auslöser offen |
| Kontextwissen, Präferenzen per UI | Speicher: `backend/preferences.py`; Einstellungen (Antworten, Werkzeuge): `backend/assistant/settings.py`, Formular `frontend/settings.js` | Antwort- und Werkzeug-Einstellungen fertig; Kontextwissen (Wohnort …) noch ohne UI |
| Sprachliche Ein- und Ausgabe | `SpeechInput` / `SpeechOutput` in `backend/speech.py` (faster-whisper, Piper bzw. Windows-Stimme) | fertig, Mikrofon-Knopf im Chat |
| Kurze Antworten, Rückfragen | `Assistant.reply()`; der Assistent hält den Gesprächsverlauf | über das Protokoll möglich |
| Langsame Aufrufe (Modell, APIs) | Bridge führt Aufrufe im Hintergrund-Thread aus | fertig |
| PyTest | `pytest.ini`, `requirements-dev.txt` | eingerichtet |

Die Konventionen für Fähigkeiten und Integrationen stehen jeweils in der `__init__.py` des Ordners.

---

## Ordnerstruktur

```
main.py                       Einstiegspunkt – startet das Programm
mcp_servers.json              MCP-Server, deren Werkzeuge der Assistent nutzt
.env.example                  Vorlage für .env: API-Keys und Zugangsdaten (.env wird nicht eingecheckt)
mcp_servers/                  eigene MCP-Server (eigene Prozesse, nicht Teil von backend/)
  pda_server.py               Server mit offiziellem SDK: Uhrzeit, Rechnen, E-Mail senden und lesen
  basic_tools.py              Uhrzeit und Rechnen (ohne Abhängigkeiten)
  mailer.py                   E-Mail per SMTP, nur an freigegebene Empfänger
  inbox.py                    E-Mail und Anhänge lesen per IMAP, nur lesend
  morning_sources.py          Wetter (Open-Meteo) und Börse (Alpha Vantage) für Werkzeuge und Morning-Briefing
  file_text.py                Text aus PDF, Word, Excel, PowerPoint, HTML, Textdateien
  demo_server.py              Server ohne SDK: zeigt das Protokoll, Gegenpart in den Tests

frontend/                     FRONTEND: läuft im Browser (HTML/CSS/JS)
  popup.html/.css/.js         Popup: Anzeige oben, Chat unten
  settings.js                 ⚙ Einstellungen: Formular, allein aus dem Schema von get_settings()
  chats.js                    gespeicherte Chats: Liste, fortsetzen, neu, löschen (list_chats/open_chat …)
  avatar.js                   animierter, runder Avatar (Canvas) – zeigt Bereit/Denkt/Hört zu/Spricht
  appearance.js               Designs (Farbschemata) und Avatar-Stil, Auswahl über den Design-Knopf
  proactive_alert.js/.css     große Einblendung bei proaktiven Meldungen, je Design eigener Auftritt
  loading_screen.js/.css      Ladebildschirm beim Start, hängt am echten Stand aus backend/startup.py
  loading_scenes.js           je Design eine gezeichnete Szene für den Ladebildschirm
  theme.css                   gemeinsame Farben (Standard-Design "Nacht")
  templates/
    default.html.j2           Standard-Template (Titel, Text, Tabelle) – weitere *.html.j2 möglich
    view.css                  gemeinsames Layout der Ansichten

backend/                      BACKEND: läuft in Python
  api.py                      ← Schnittstelle zum Frontend (nur diese Funktionen sieht das JS)
  events.py                   ← Ereignisse vom Backend ans Frontend (Push)
  presenter.py                Antwort des Assistenten → {"text", "html", "attachments"}; push() für autonome Nachrichten
  proactive.py                proaktive Meldungen: Anlässe, Meldung formulieren, an Chat + Benachrichtigung
  startup.py                  Hochfahren im Hintergrund: Einstellungen, Assistent/Werkzeuge, Modell vorladen
  attachments.py              Dateien im Chat (z. B. Mail-Anhänge): öffnen, speichern
  config.py                   alle Einstellungen
  api_keys.py                 API-Keys und Passwörter in der .env: lesen, im Popup setzen (ohne Werte ans Frontend)
  views.py                    Ansicht-Anfragen: TemplateView oder HtmlView
  rendering.py                macht aus einer Anfrage HTML (Jinja2 bzw. eigenes HTML)
  preferences.py              Kontextwissen, persönliche Präferenzen (JsonPreferenceStore)
  chat_history.py             gespeicherte Chats: laufender Chat + Archiv (eine JSON-Datei je Chat)
  speech.py                   Spracheingabe (faster-whisper) und -ausgabe (Piper/Windows-Stimme)
  voice_settings.py           Einstellungen → Stimme: Piper-Stimme, Sprecher und Tempo
  assistant/                  Fachlogik: Assistent hinter dem Chat
    base.py                   Assistant-Protokoll, AssistantReply, ModelSelection
    commands.py               CommandAssistant (feste Befehle, auch im KI-Assistenten gültig)
    llm.py                    LanguageModel-Protokoll
    gemini.py                 GeminiModel: LanguageModel über die HTTPS-API von Google Gemini
    gemini_assistant.py       GeminiAssistant: Verlauf + Tool-Calling-Schleife
    claude_code.py            ClaudeCodeModel: Claude über die Claude-Code-Anmeldung (claude-agent-sdk)
    claude_code_assistant.py  ClaudeCodeAssistant: Werkzeuge über _call_tool, Verlauf als Text
    tools.py                  ToolProvider-Protokoll + CompositeToolProvider
    settings.py               Einstellungen aus dem Popup: Schema, Prüfen, Anweisungen fürs Modell
    skills/                   Fähigkeiten des Assistenten (SKILLS, start_triggers)
      base.py                 Skill-Typ
      travel/                 Reise-Assistent: planner, service, view, tools, reminder
  integrations/               externe Dienste
    mcp_client.py             MCPToolProvider: Werkzeuge eines MCP-Servers (stdio)
    http.py                   JsonHttp: gemeinsamer HTTP-Client (urllib), IntegrationError
    google_calendar.py        Termine lesen (OAuth, Desktop-App)
    geo.py                    Place, Luftlinie
    openrouteservice.py       Adressen + Routen (Auto, Fahrrad, zu Fuß)
    db_timetables.py          DB-Fahrplan: Bahnhöfe, Direktverbindungen
    tankerkoenig.py           Spritpreise
  bridge/                     Verbindung Frontend ↔ Backend (muss nicht angepasst werden)
    function_registry.py      findet die Funktionen aus api.py
    web_bridge.py             Python-Seite der Brücke (QWebChannel)
    bridge_client.js          JS-Seite der Brücke, wird automatisch in jede Seite eingefügt
  desktop/                    Qt-Hülle, in der das Frontend angezeigt wird
    application.py            setzt die Bausteine zusammen
    tray_icon.py              Tray-Icon + Kontextmenü + Systembenachrichtigung, anchor() = Mitte des Icons
    foreground.py             Fenster ohne Klick des Nutzers in den Vordergrund holen (Fokussperre)
    hotkey.py                 globales Tastenkürzel (Test-Makro für proaktive Meldungen)
    popup_window.py           Popup-Fenster + Einfahr-Animation
    layout.py                 Fenstergröße und Zoom der Oberfläche relativ zum Bildschirm
    screens.py                bemerkt Bildschirm-Änderungen zur Laufzeit (Beamer, Auflösung, DPI)
    web_view.py               Browser-Ansicht mit angehängter Brücke

tests/                        automatische Tests (pytest), gegliedert wie backend/
  assistant/  bridge/  desktop/
pytest.ini                    Testkonfiguration (Coverage bei jedem Lauf)
```

Jede Datei hat genau eine Aufgabe (Single-Responsibility-Prinzip).

---

## Frontend und Backend

```
┌──────────────────────────────┐            ┌──────────────────────────────────┐
│ FRONTEND  (frontend/)        │            │ BACKEND  (backend/)              │
│ läuft im Browser             │            │ läuft in Python                  │
│                              │  await     │                                  │
│ popup.js ── chat("system") ──┼──bridge/──►│ api.py ── chat() ──► assistant/  │
│                              │            │     TemplateView/HtmlView   ◄┘   │
│                              │            │              │                   │
│ templates/*.html.j2 ─────────┼────────────┼──► rendering.py (Jinja2)         │
│                              │            │              │                   │
│ iframe.srcdoc ◄── HTML ──────┼◄── JSON ───┤ {"text": ..., "html": ...}       │
└──────────────────────────────┘            └──────────────────────────────────┘
               ▲  angezeigt in
     backend/desktop/  (Tray-Icon, Popup-Fenster, WebView)
```

Die beiden Seiten kennen sich nur über **drei Verträge**:

1. **Funktionen:** Jede öffentliche Funktion in [backend/api.py](backend/api.py) ist im
   Frontend unter demselben Namen aufrufbar (`await name(...)`). Heute gibt es:

   | Funktion | Argument | Rückgabe |
   |---|---|---|
   | `chat(message)` | Text des Nutzers | `{"text": str, "html": str \| null}` – `html` ist die fertig gerenderte Ansicht, `null` = Ansicht beibehalten |
   | `render_view(request)` | Ansicht-Anfrage (siehe unten) | fertiges HTML fürs iframe |
   | `start_view()` | – | HTML der Startansicht |
   | `list_models()` | – | `{"models": [{"name", "tools"}], "current": str \| null}` – leer ohne Sprachmodell |
   | `select_model(name)` | Modellname | Name; Wahl bleibt gespeichert |
   | `speech_support()` | – | `{"input": bool, "output": bool}` – was an Sprache verfügbar ist |
   | `start_recording()` / `stop_recording()` / `cancel_recording()` | – | `stop_recording` liefert den erkannten Text |
   | `speak(text)` / `stop_speaking()` | Text | – (kehrt sofort zurück) |
   | `get_settings()` | – | Schema und Werte der Einstellungen (siehe `backend/assistant/settings.py`) |
   | `save_settings(changes)` | `{"answer": {...}, "tools": {gruppe: {...}}}` | neues Formular; ungültige Werte → Fehler, nichts gespeichert |
   | `reset_settings()` | – | Formular mit Standardwerten |
   | `proactive_message(occasion)` | Anlass, z. B. `"demo"` | Meldung wie bei `chat` plus `"proactive"`, `"title"`; kommt zusätzlich als Push |

2. **Ansicht-Anfragen:** Eine Ansicht wird immer auf eine von zwei Arten angefordert – vom
   Assistenten im Backend ebenso wie vom Frontend über `render_view(request)`:

   ```js
   // Template aus frontend/templates/<template>.html.j2 mit Daten füllen
   await render_view({template: "default", data: {title: "Hallo", text: "Welt"}});

   // eigenes HTML unverändert anzeigen
   await render_view({html: "<h1>Eigenes HTML</h1>"});
   ```

   In Python sind das `TemplateView(template, data)` und `HtmlView(html)` aus
   [backend/views.py](backend/views.py). Welche Daten ein Template erwartet, steht als Kommentar
   oben im Template (siehe [Frontend](#frontend)).

3. **Ereignisse (Push):** Das Backend kann ohne Anfrage Nachrichten schicken. Im Frontend kommen
   sie bei `onPythonEvent(name, handler)` an:

   | Ereignis | Payload | Wirkung im Popup |
   |---|---|---|
   | `assistant_message` | `{"text": str, "html": str \| null}` (wie bei `chat`), proaktiv zusätzlich `"proactive": true, "title"` | Nachricht im Chat, ggf. neue Ansicht; proaktive mit 🔔 markiert |
   | `proactive_notice` | `{"title", "text"}` | nur Backend: Popup öffnet sich von selbst (`application.py`), sonst Systembenachrichtigung |

   Im Backend: `events.publish(name, payload)` aus [backend/events.py](backend/events.py), für
   Assistenten-Nachrichten einfach `presenter.push(reply)`.

Daraus folgt:

- **Wer am Frontend arbeitet**, ändert nur Dateien in `frontend/` und braucht vom Backend nur
  diese drei Verträge.
- **Wer am Backend arbeitet**, ändert vor allem `backend/api.py` und `backend/assistant/`.
  Solange die Verträge gleich bleiben, merkt das Frontend davon nichts.
- **`backend/bridge/` und `backend/desktop/`** sind Infrastruktur und müssen für neue Funktionen
  oder Ansichten nicht angefasst werden.

---

## Programmstart

```
main.py: main()
 ├─ logging einrichten
 ├─ configure_qt()          High-DPI aktivieren, eigenes Taskleisten-Icon (Windows)
 ├─ QApplication(sys.argv)  die Qt-Anwendung (genau eine pro Prozess)
 ├─ Application(qt_app)     ← backend/desktop/application.py
 │   ├─ create_popup()
 │   │   ├─ FunctionRegistry.from_module(api)   sammelt die Funktionen aus api.py
 │   │   ├─ WebView(...)                        Browser-Ansicht
 │   │   │   ├─ web_bridge.attach(...)          Brücke einrichten
 │   │   │   └─ load(frontend/popup.html)
 │   │   └─ PopupWindow(view)                   Fenster um die Ansicht
 │   ├─ TrayIcon(...)                           Icon + Kontextmenü
 │   └─ Signale verbinden:
 │        tray.left_clicked   → popup.toggle_at_anchor
 │        tray.quit_requested → qt_app.quit
 └─ qt_app.exec_()          Event-Schleife läuft bis „Beenden“
```

**[main.py](main.py)** enthält nur den Start. `configure_qt()` ist eine eigene Funktion, weil
diese Einstellungen gesetzt sein müssen, bevor die `QApplication` entsteht. Die Zeile
`application = Application(qt_app)` hält eine Referenz auf das Objekt. Ohne sie würde Python es
wegräumen.

**[backend/desktop/application.py](backend/desktop/application.py)** ist der *Composition Root*: die einzige Stelle, an
der die Bausteine erzeugt und verbunden werden. Die Bausteine kennen sich gegenseitig nicht. Das
Tray-Icon weiß nichts vom Popup und meldet nur per Signal „ich wurde angeklickt“ (lose Kopplung).
Dadurch lässt sich jeder Teil einzeln testen und austauschen.

`Application` erbt bewusst **nicht** von `QApplication`, sondern bekommt sie übergeben. Qt
erlaubt nur eine `QApplication` pro Prozess. Bei Vererbung ließe sich die Klasse in Tests nicht
erzeugen, weil die Tests schon eine eigene `QApplication` haben.

---

## Linksklick und Rechtsklick

**[backend/desktop/tray_icon.py](backend/desktop/tray_icon.py)**

- Unter Windows zeigt Qt das Kontextmenü selbst. Unter macOS öffnet `_on_activated` das
  Menü bei einem Rechtsklick, damit der Linksklick frei bleibt.
- `Trigger` und `DoubleClick` senden `left_clicked`. Das Popup wechselt zwischen offen und ausgeblendet.
- „Beenden“ sendet `quit_requested`. Was daraufhin passiert, entscheidet `application.py`.

**[backend/desktop/popup_window.py](backend/desktop/popup_window.py)**

- `Qt.Tool | Qt.FramelessWindowHint` zeigt ein Fenster ohne Rahmen. Beim Klick daneben blendet
  es sich aus. Der Klick auf das Symbol wird separat verarbeitet.
- Größe und Maßstab sind relativ zum Bildschirm ([layout.py](backend/desktop/layout.py)): Das Popup
  nimmt einen Anteil der Bildschirmhöhe mit festem Seitenverhältnis ein (gleich auf 4:3, 16:10, 16:9 und
  Ultrawide), die Seite wird passend gezoomt (`WebView.set_ui_scale`). Die px-Werte im CSS sind damit
  Entwurfsmaße für 1080p; auf 4K wächst alles mit, auf kleinen Bildschirmen (480p) gilt ein lesbarer
  Mindest-Zoom und eine Mindestgröße (`POPUP_MIN_CSS_SIZE`), `popup.css` stapelt dann Bedienelemente.
- Ändern sich die Bildschirme im Betrieb (Beamer angesteckt/dupliziert, Auflösung, Skalierung),
  meldet [screens.py](backend/desktop/screens.py) das gebündelt, und `adapt_to_screens()` rechnet
  Zoom, Größe und Lage neu - am Symbol, das danach woanders liegen kann.
- Die Öffnungsanimation endet am Symbol, unterhalb der Menüleiste auf dem Mac und oberhalb der
  Taskleiste bei der üblichen Windows-Anordnung.
- `closeEvent` versteckt das Fenster nur, statt es zu zerstören. Der Chat-Verlauf bleibt dadurch
  erhalten, wenn man das Popup wieder öffnet.

---

## Brücke JavaScript ↔ Python

JavaScript im Browser kann Python nicht direkt aufrufen. Qt bietet dafür **QWebChannel**: Man
registriert ein Python-Objekt (`QObject`), und JavaScript bekommt ein Stellvertreter-Objekt,
dessen Methoden Nachrichten an Python schicken und dessen Signale JavaScript empfangen kann. Die
Brücke besteht aus vier Teilen.

### a) `function_registry.py` – Funktionen finden

```python
FunctionRegistry.from_module(api)
```

Die Registry geht alle Einträge des Moduls durch und behält nur die, die

- eine Funktion sind (`inspect.isfunction`),
- **in diesem Modul definiert** wurden (`obj.__module__ == module.__name__`), also keine
  importierten Funktionen,
- **nicht mit `_` beginnen**, also nicht privat sind.

`call(name, args)` ruft die passende Funktion auf oder wirft `UnknownFunctionError`. Die Datei
braucht **kein Qt** und ist deshalb einfach zu testen.

### b) `web_bridge.py` – Python-Seite

- `WebBridge` ist ein `QObject` mit einem Slot und zwei Signalen:
  - **Slot `call(call_id, name, args_json)`:** JavaScript schickt eine Aufruf-Nummer,
    Funktionsname und Argumente. Der Slot gibt die Arbeit nur an einen **Hintergrund-Thread**
    weiter und kehrt sofort zurück. So friert das Popup auch bei langsamen Funktionen
    (Sprachmodell, Web-APIs) nicht ein.
  - **Signal `finished(call_id, json)`:** Wenn die Funktion fertig ist, kommt das Ergebnis als
    JSON-Umschlag zurück:
    - Erfolg: `{"ok": true, "result": ...}`
    - Fehler: `{"ok": false, "error": "Meldung"}`

    Fehler werden abgefangen und protokolliert. Eine fehlerhafte Funktion lässt also nicht das
    Programm abstürzen.
  - **Signal `event(name, json)`:** leitet Ereignisse aus `backend/events.py` ans Frontend weiter.
- Es gibt **genau einen** Hintergrund-Thread. Aufrufe laufen nacheinander ab, deshalb muss der
  Assistent nicht thread-sicher sein. Ein langer Aufruf hält aber die nachfolgenden auf.
- `attach(page, registry, event_bus)` macht vier Dinge:
  1. `WebBridge` mit Hintergrund-Thread erzeugen und auf einem `QWebChannel` unter dem Namen
     `"bridge"` registrieren.
  2. Den Kanal an die Seite hängen.
  3. Die Bridge beim `EventBus` anmelden.
  4. Ein Skript in jede Seite einfügen (`QWebEngineScript`, Zeitpunkt `DocumentCreation`, also
     bevor die Seite ihr eigenes JavaScript ausführt). Es besteht aus:
     - `qwebchannel.js` (Bibliothek von Qt, aus Qts eingebauten Ressourcen),
     - `const __PYTHON_FUNCTIONS__ = ["chat", ...];` (Liste der Funktionsnamen),
     - `bridge_client.js`.
- `attach` gibt eine `BridgeConnection` zurück, die der Aufrufer **behalten muss**. Ohne
  Referenz räumt Python die Bridge weg, und JavaScript sieht ihre Methode nicht mehr.
  `close()` meldet die Bridge ab und beendet den Thread. Danach beantwortet sie Aufrufe nur
  noch mit einem Fehler.

### c) `bridge_client.js` – JavaScript-Seite

```js
for (const name of __PYTHON_FUNCTIONS__) {
  window[name] = (...args) => callPython(name, args);
}
```

Für jede Python-Funktion entsteht eine gleichnamige globale JavaScript-Funktion. Deshalb kann
`popup.js` einfach `await chat(text)` schreiben.

`callPython` vergibt eine fortlaufende Aufruf-Nummer, merkt sich das zugehörige Promise und
schickt `bridge.call(callId, name, JSON)`. Kommt `finished(callId, …)` zurück, wird das passende
Promise erfüllt (`ok: true`) oder mit einem Fehler abgelehnt. Die Verbindung zum Kanal entsteht
erst bei Bedarf, denn erst dann ist `qt.webChannelTransport` sicher verfügbar.

`onPythonEvent(name, handler)` meldet einen Handler für Ereignisse aus dem Backend an und baut
dabei die Verbindung auf, damit Ereignisse auch ohne vorherigen Aufruf ankommen.

**Warum `await`?** Die Antwort von Python kommt asynchron über den Kanal zurück. Jeder Aufruf
braucht daher `await`, und die aufrufende Funktion muss `async` sein.

### d) `web_view.py` – alles zusammen

`WebView` ist ein `QWebEngineView`. Im Konstruktor setzt die Klasse die Hintergrundfarbe (damit
beim Laden nichts weiß aufblitzt), hängt die Brücke an, behält die Referenz darauf und lädt die
HTML-Datei. `close_bridge()` wird beim Beenden der App aufgerufen.

---

## Weg einer Chat-Nachricht

```mermaid
sequenceDiagram
    autonumber
    actor U as Nutzer
    participant JS as popup.js<br/>(Frontend)
    participant BC as bridge_client.js
    participant WB as WebBridge<br/>(Qt-Hauptthread)
    participant T as Hintergrund-Thread
    participant API as api.py
    participant A as Assistent
    participant P as presenter.py<br/>rendering.py

    U->>JS: tippt Nachricht, Enter
    JS->>JS: addMessage(text, "user")
    JS->>BC: await chat(text)
    BC->>WB: bridge.call(id, "chat", JSON) über QWebChannel
    WB->>T: Aufruf übergeben
    Note over WB: kehrt sofort zurück,<br/>das Popup bleibt bedienbar
    T->>API: chat(message)
    API->>A: reply(message) mit dem kompletten Text
    alt fester Befehl (hilfe, uhrzeit, system, start, neu)
        A->>A: direkt beantworten
    else GeminiAssistant
        A->>A: Sprachmodell versteht den Text und<br/>ruft per Tool-Calling MCP-Werkzeuge auf
    end
    A-->>API: AssistantReply(text, view)
    API->>P: present(reply)
    P->>P: Template + Daten zu HTML (Jinja2)
    P-->>API: {"text", "html"}
    API-->>T: Rückgabewert
    T-->>WB: Signal finished(id, JSON)
    WB-->>BC: über QWebChannel
    BC-->>JS: Promise mit dieser id erfüllt
    JS->>JS: showReply: Chat-Blase + iframe.srcdoc = html
    JS-->>U: Antwort sichtbar
```

Die Schritte 1–7 (hin) und 14–19 (zurück) sind reiner Transport: Der Text kommt **unverändert**
im Assistenten an, und die Antwort geht unverändert zurück. Was mit dem Text passiert, entscheidet
allein der Assistent (Schritt 8 bzw. 9). Feste Befehle werden exakt verglichen. Alles andere
bekommt der `GeminiAssistant`: Das Modell versteht den Text und wählt selbst die passenden
Werkzeuge. Eine Antwort des Modells dauert je nach Modell und Rechner einige Sekunden; solange
zeigt der Chat „denkt nach …“.

Dasselbe mit den Code-Stellen, Beispiel: Eingabe **„system“** und Enter.

```
popup.js  sendMessage()
  │  zeigt "system" als Nutzer-Blase an
  │  const reply = await chat("system")
  ▼
bridge_client.js  window.chat → callPython("chat", ["system"])
  │  bridge.call(1, "chat", '["system"]')     über QWebChannel, Aufruf-Nr. 1
  ▼
web_bridge.py  WebBridge.call  → übergibt an den Hintergrund-Thread, kehrt sofort zurück
  │  (Hintergrund-Thread) registry.call("chat", ["system"])
  ▼
api.py  chat("system")
  │  reply = _assistant().reply("system")
  ▼
assistant/commands.py  CommandAssistant.reply
  │  "system" ist in COMMANDS → _system()
  │  → AssistantReply("Hier sind die Systeminfos.",
  │       TemplateView("default", {"title": "System", "columns": [...], "rows": [...]}))
  ▼
presenter.py  present(reply)
  │  renderer().render(reply.view)
  ▼
rendering.py  ViewRenderer.render
  │  frontend/templates/default.html.j2 mit den Daten füllen (Jinja2)
  ▲
  │  Signal finished(1, '{"ok": true, "result": {"text": "...", "html": "<!DOCTYPE html>..."}}')
  ▼
bridge_client.js  Promise von Aufruf-Nr. 1 erfüllen
  ▼
popup.js  showReply(reply)
     addMessage(reply.text, "assistant")   Assistenten-Blase
     showView(reply.html)  →  iframe.srcdoc = html
```

Beim Öffnen holt `popup.js` die Startansicht einmal mit `await start_view()`.

**Nachricht ohne Eingabe (Push):** `presenter.push(reply)` → `events.publish("assistant_message",
{...})` → Signal `event` der Bridge → `onPythonEvent("assistant_message", showReply)` in
`popup.js`. Die Anzeige ist dieselbe wie bei einer Chat-Antwort.

**Proaktive Meldung (EVE meldet sich von sich aus):**

```
Strg+Alt+P (hotkey.py: RegisterHotKey → WM_HOTKEY)  oder  Tray-Menü „Proaktive Meldung testen“
  → ProactiveTrigger.fire()           application.py, eigener Thread – Tray und Tastatur blockieren nicht;
                                      während eine Meldung entsteht, zählt kein weiterer Druck
  → api.proactive_message("demo")
      proactive.compose()             GeminiAssistant.announce(auftrag): Modell formuliert die Meldung
                                      (ohne Werkzeuge). Der Auftrag kommt nicht in den Verlauf, die
                                      Meldung schon – der Nutzer kann direkt antworten.
                                      Ohne Modell: fester Ersatztext des Anlasses.
      proactive.announce()            ASSISTANT_MESSAGE (Chat, 🔔) + PROACTIVE_NOTICE
      speak(text)                     wenn config.PROACTIVE_SPEAK und Sprachausgabe da
  → application.py: PROACTIVE_NOTICE → popup.show_requested (Signal, aus jedem Thread)
      → popup.show_at(tray.anchor(), take_focus=True)
        am Tray-Icon, mit derselben Öffnungsanimation
        (ist das Popup schon offen, bleibt es, wie es ist – die Meldung steht ja im Chat)
    mit PDA_PROACTIVE_OPEN_POPUP=0 stattdessen: tray.notify_requested → Systembenachrichtigung,
                                                Klick darauf → popup.show_requested
```

**Einblendung** (`frontend/proactive_alert.js`): Über Ansicht und Verlauf erscheint ein großes
Ausrufezeichen, dann wächst die Fläche auf und zeigt Titel und Inhalt der Meldung für 10 Sekunden (ein
Klick beendet das früher). Danach schrumpft sie auf die Chat-Nachricht, die erst dann sichtbar wird; was
nicht auf die Fläche passt, liest man dort weiter. Ist das Popup zu, wird sie beim Öffnen nachgeholt. Das
Aussehen pro Design steht in `proactive_alert.css`; ein neues Design ohne eigenen Abschnitt nimmt
automatisch die Grundform in seinen Farben.

**Ladebildschirm** (`frontend/loading_screen.js`, `backend/startup.py`): Beim Laden der Seite ruft das
Frontend `loading_status()` auf. Das startet die Schritte einmalig in einem eigenen Thread (Einstellungen
lesen, Assistent und MCP-Server starten, Sprachmodell vorladen; Cloud-Modelle brauchen das nicht), jeder
Fortschritt kommt als Ereignis `startup_progress`. Ein fehlgeschlagener Schritt hält den Start nicht auf,
der Chat meldet das Problem dann bei der ersten Nachricht. Die Eingabe ist gesperrt, bis das Backend fertig
ist und die Modellliste steht; die Szene bleibt mindestens 2,5 Sekunden, und nach 12 Sekunden im
Modell-Schritt lässt sich das Warten überspringen. Beim Programmstart öffnet sich das Popup dafür von
selbst (`PDA_STARTUP_OPEN_POPUP=0` schaltet das ab). Die Szenen stehen pro Design in `loading_scenes.js`;
ein Design ohne eigene Szene zeigt die von "Nacht". Gezeichnet wird auf ein einziges Canvas mit höchstens
20 Bildern pro Sekunde und gar nicht bei geschlossenem Popup, weil dieselbe Seite die Python-Aufrufe abwickelt.

**Fokus:** Windows gibt einem Programm ohne vorherige Aktion des Nutzers keinen Fokus
(Foreground-Lock). `foreground.py` hängt den
eigenen Thread deshalb kurz an den Eingabe-Thread des Vordergrundfensters (`AttachThreadInput`)
und holt das Popup dann nach vorn. Liegt das Tray-Icon im ausgeblendeten Überlaufbereich, kennt
Windows seine Position nicht – dann öffnet sich das Popup unten rechts am Bildschirm.

Chat und proaktive Meldung teilen sich den Assistenten; `api.py` schützt ihn mit einem Lock, weil
der Auslöser nicht im Bridge-Thread läuft.

**Sicherheit:**

- **Autoescaping:** Bei Templates maskiert Jinja2 alle Daten. Enthalten sie HTML-Code (z. B.
  später aus einem Sprachmodell), wird er nur als Text angezeigt und nicht ausgeführt.
- **Eigenes HTML (`HtmlView`)** wird bewusst **nicht** maskiert – es soll ja als HTML wirken.
  Hier schützt allein die Sandbox. Für Daten, die nicht aus eurem eigenen Code stammen, daher
  lieber ein Template verwenden.
- **Sandbox:** Das iframe hat `sandbox="allow-scripts"` ohne `allow-same-origin`. Selbst ein
  Skript im angezeigten HTML kommt nicht an die Popup-Seite und damit nicht an die
  Python-Funktionen heran.
- **Chat-Blasen:** Texte im Chat werden mit `textContent` eingefügt, nie mit `innerHTML`.

---

## Frontend

- **[popup.html](frontend/popup.html):** oben `<iframe id="view-frame">`, unten der Chat (`#chat-panel`) mit
  Verlauf und Eingabeformular.
- **[popup.css](frontend/popup.css):** Flexbox-Layout. Das iframe bekommt `flex: 3`, der Chat
  `flex: 2`. Nutzernachrichten stehen rechts, Antworten links. `box-sizing: border-box` beim
  iframe verhindert, dass der Rahmen die Seite verbreitert und eine Scrollleiste erzeugt.
- **[theme.css](frontend/theme.css):** Farben als CSS-Variablen. Das Popup bindet die Datei
  ein, und die Templates betten sie in jede Ansicht ein. So steht jede Farbe nur an
  einer Stelle.
- **[appearance.js](frontend/appearance.js):** weitere Designs überschreiben die Variablen aus
  `theme.css`: Farbschemata (Graphit, Hell, Wald, Sand, Klassisch) nur die Farben, Stile
  auch Form, Schatten und Schrift. Die Stile sind in Gruppen sortiert (`THEME_GROUPS`):
  Modern (Apple, Apple Dunkel, Glas, Clay, Material, 3D, Neumorph), Retro (Gameboy, Win 95,
  Terminal, Vaporwave, Zeitung, Art déco), Ausdrucksstark (Maximal, Brutal, Comic, Bauhaus,
  Cyberpunk) und Besonders (Nachhaltig, Papier, Blaupause, E-Reader, Kontrast). Dazu
  kommen eigene, rein statische Regeln in `popup.css` unter `html[data-theme=…]`, optional
  `viewCss` für die Ansicht und `look` für den Avatar (pixel, gloss, still). `showView` gibt das HTML der Ansicht
  mit einem `<style>`-Block dieser Variablen ins iframe (`Appearance.themedHtml`). Die Wahl
  steht nur im Browser-Speicher der Seite (`localStorage`), nicht in den Präferenzen.
- **[avatar.js](frontend/avatar.js):** runde, animierte Kugel in der Kopfzeile, groß während der
  Spracheingabe und klein bei „denkt nach …". `popup.js` meldet nur den Zustand
  (`updateAgentState`), Stile: Nebula, Wellen, Kern.
- **Leistung:** Die Popup-Seite wickelt auch die Python-Aufrufe ab (QWebChannel). Was den
  JavaScript-Thread oder den Compositor dauerhaft beschäftigt, verzögert Antworten bis zu
  Timeouts. Deshalb: Der Avatar zeichnet im Ruhezustand nur ein Bild, sonst höchstens 30 pro
  Sekunde und nur bei sichtbarer Seite; im CSS keine Dauer-Animationen, kein `filter: blur`,
  keine Masken über großen Flächen.
- Qt 5.15.2 bringt **Chromium 83** mit: `gap` bei Flexbox wirkt dort nicht – Abstände in
  Flex-Containern deshalb über `margin`.
- **[popup.js](frontend/popup.js):** `sendMessage` zeigt die Nachricht an, ruft `chat` auf und
  gibt die Antwort an `showReply`. `showReply` zeigt den Text an und wechselt bei Bedarf die
  Ansicht – auch für Nachrichten, die das Backend von sich aus schickt
  (`onPythonEvent("assistant_message", showReply)`). Fehler erscheinen als rote Blase.
- **[templates/](frontend/templates/):** Jinja2-Templates für das iframe, angesprochen über
  ihren Namen ohne Endung (`"default"` → `default.html.j2`). Weitere Templates legt man einfach
  daneben. Templates betten `theme.css` und `view.css` ein (eingebettet statt verlinkt, weil das
  iframe isoliert ist).

  Das Standard-Template **[default.html.j2](frontend/templates/default.html.j2)** zeigt nur die
  Teile, für die es Daten gibt:

  | Variable | Typ | angezeigt als |
  |---|---|---|
  | `title` | Text (Pflicht) | Überschrift |
  | `text` | Text (optional) | Absatz |
  | `columns` | Liste von Texten (optional) | Tabellenkopf |
  | `rows` | Liste von Listen (optional) | Tabelle – ohne Zeilen keine Tabelle |

  Der Assistent liefert nur **Daten**, das Template entscheidet, **wie** sie angezeigt werden
  (Trennung von Daten und Darstellung).

### Rendering – [backend/rendering.py](backend/rendering.py)

`ViewRenderer.render(view)` macht aus einer Ansicht-Anfrage HTML:

- **`HtmlView`:** Das HTML wird unverändert zurückgegeben.
- **`TemplateView`:** `frontend/templates/<template>.html.j2` wird mit `data` gefüllt.
  - **Autoescaping** ist für `.html.j2` aktiv: Daten werden immer als Text ausgegeben.
  - **Fehlende Pflichtdaten fallen sofort auf** (`StrictUndefined`): Fehlt z. B. `title`, gibt
    es einen Fehler statt einer leeren Stelle. Optionale Felder prüft das Template mit
    `{% if feld is defined and feld %}`.
  - **Nur gültige Namen** (Kleinbuchstaben, Ziffern, `_`). Pfade wie `../popup` werden
    abgelehnt, unbekannte Templates werfen `UnknownTemplateError`.

Ungültige Anfragen (weder oder beides von `template`/`html`, falsche Typen) lehnt
`view_from_dict` in [backend/views.py](backend/views.py) mit `InvalidViewRequestError` ab. Die
Fehlermeldung kommt im Frontend als JavaScript-Fehler an.

---

## Assistent und Schnittstellen

### Vertrag mit dem Frontend – [base.py](backend/assistant/base.py)

- `AssistantReply.view`: eine Ansicht-Anfrage (`TemplateView` oder `HtmlView` aus
  [backend/views.py](backend/views.py)) oder `None`. Gerendert wird sie von
  `backend/rendering.py`, nicht vom Assistenten. `START_VIEW` ist die Startansicht.
- `AssistantReply(text, view)`: die Antwort. `view=None` heißt, dass die aktuelle Ansicht
  stehen bleibt.
- `Assistant`: ein **Protocol**. Jede Klasse mit `reply(message) -> AssistantReply` gilt als
  Assistent, ohne erben zu müssen. Geprüft wird die Struktur der Klasse (strukturelle
  Typisierung).

### Feste Befehle – [commands.py](backend/assistant/commands.py)

`CommandAssistant` nutzt ein Wörterbuch `COMMANDS` aus Befehl → (Beschreibung, Funktion). Es
gibt `hilfe`, `uhrzeit`, `system`, `start` und `neu`. `hilfe` erzeugt seine Tabelle direkt aus
`COMMANDS` und ist dadurch immer aktuell. Die Wochentage stehen fest auf Deutsch, damit die
Ausgabe nicht von der Spracheinstellung des Systems abhängt. Der `GeminiAssistant` beantwortet
diese Befehle ebenfalls sofort, ohne das Modell zu fragen; `neu` leert dort zusätzlich den
Gesprächsverlauf.

### Sprachmodell – [llm.py](backend/assistant/llm.py), [gemini.py](backend/assistant/gemini.py)

`GeminiModel` implementiert `LanguageModel` und ruft Googles `generateContent` per HTTPS auf.
Systemanweisungen, Gesprächsverlauf und freigegebene Funktionsbeschreibungen bilden die Anfrage.
Bei Werkzeugaufrufen bleiben die originalen Antwortteile mit ihren Signaturen erhalten. Die
`functionResponse` enthält dieselbe ID wie der zugehörige Aufruf. Den Schlüssel liest
`api_keys.get("GEMINI_API_KEY")` bei jeder Anfrage: Umgebungsvariable, sonst die `.env`.

### Der KI-Assistent – [gemini_assistant.py](backend/assistant/gemini_assistant.py)

```
reply(message):
  1. fester Befehl (hilfe, uhrzeit …)? → sofort beantworten
  2. Modell bestimmen: gespeicherte Gemini-Wahl, sonst konfiguriertes Standardmodell
  3. Nachricht an den Verlauf anhängen
  4. model.chat([Systemanweisung, *Verlauf], alle Werkzeuge)
  5. wants_tools? → für jeden ToolCall tools.call_tool(...)
                   → Ergebnis als "tool"-Nachricht anhängen → zurück zu 4
                   (höchstens ASSISTANT_MAX_TOOL_ROUNDS-mal, danach ohne Werkzeuge)
  6. sonst: AssistantReply(Text, Tabelle der Werkzeugaufrufe oder None)
```

- Die **Systemanweisung** entsteht bei jeder Anfrage neu: Grundanweisung (keine erfundenen
  Ergebnisse), aktuelles Datum mit Uhrzeit, die **Einstellungen** des Nutzers als Sätze
  (`AssistantSettings.instructions`, siehe unten), übriges Kontextwissen aus dem
  `PreferenceStore` und die Anweisungen aller Fähigkeiten.
- **Einstellungen** ([settings.py](backend/assistant/settings.py)): Jede `Setting` beschreibt sich
  selbst – Art des Felds (`choice`, `multi`, `bool`, `number`, `text`), erlaubte Werte, Standard
  und den Satz fürs Modell. Das Popup baut daraus sein Formular, `save()` prüft jeden Wert (alles
  oder nichts). Wirkung im Assistenten:
  - Antwort-Wünsche → Sätze in der Systemanweisung (Länge, Sprache, Emojis … stehen deshalb nicht
    mehr fest in `BASE_INSTRUCTIONS`).
  - Werkzeuggruppe „Nutzen“ aus → Werkzeuge werden dem Modell nicht angeboten; ruft es eines
    trotzdem auf, kommt ein Fehler zurück.
  - „Ergebnis im Chat“, „Darstellung“ und die Mail-Felder → Sätze in der Systemanweisung, nur für
    Werkzeuge, die gerade angeboten werden.
  - „Anzeige oben“ (jede Gruppe) → `_tool_view`: Jedes Werkzeug zeigt sein Ergebnis grafisch über
    `live_view.py` und `business_views.py`. Listen (Kalender, Aufgaben, Postfach) laden nach Änderungen
    neu; eine Änderung ohne passende Liste blendet die Liste ihres Bereichs ein (neuer Termin → Kalender
    des Tages). Alles andere wird eine feste Karte aus den Daten des Werkzeugs (`structuredContent` mit
    `type`): gelesene Mail, Anhang, gesendete Mail/Entwurf, freie Zeit, Wetter, Börse, Uhrzeit,
    Rechnung; Werkzeuge ohne Daten (fremde MCP-Server) zeigen ihren Text als Karte. Feste Karten
    werden nie erneut abgefragt (Börsen-Tageslimit, Mails nie doppelt senden). Liefert ein Werkzeug
    eine eigene Ansicht (`ToolResult.view`, z. B. Reiseplan oder gespeicherte Adresse mit Karte), hat
    die letzte davon Vorrang.
  - Bekannte Gruppen in `TOOL_GROUPS` (E-Mail, Kalender, Aufgaben, Uhrzeit/Rechnen, Reise-Assistent,
    Wetter und Börse); jedes andere Werkzeug bildet automatisch eine Gruppe `tool:<name>` mit den
    Grundeinstellungen.
  - Assistent und Popup nutzen denselben Store (`preferences.default_store()`), sonst würde einer
    die Änderungen des anderen überschreiben.
- **Fehler von Werkzeugen** (auch erfundene Werkzeugnamen) gehen als `"Fehler: …"` an das Modell
  zurück, damit es reagieren kann. **Fehler der Gemini API** (z. B. Schlüssel oder Kontingent) werden zur
  Antwort im Chat; die misslungene Runde verschwindet wieder aus dem Verlauf.
- Der **Verlauf** wird auf `ASSISTANT_MAX_HISTORY` Nachrichten gekürzt, immer an einer
  Nutzernachricht, damit keine `tool`-Nachricht ohne ihren Aufruf übrig bleibt.
- **Modellwahl** (`ModelSelection` aus `base.py`): `available_models`, `current_model`,
  `select_model`. Die Wahl landet als `gemini_model` im `JsonPreferenceStore`
  (`%APPDATA%\PersonalDigitalAgent\preferences.json`).

### Claude über das Abo – [claude_code.py](backend/assistant/claude_code.py)

`ClaudeCodeModel` startet über `claude-agent-sdk` Claude Code als Unterprozess, angemeldet mit dem
Claude-Konto des Rechners. Anders als bei Gemini führt Claude Code die Werkzeugschleife selbst: Die
Werkzeuge des Assistenten laufen als MCP-Server im eigenen Prozess (`create_sdk_mcp_server`), und jeder
Aufruf geht über einen Rückruf an `ModelAssistant._call_tool`. Damit gelten Zustimmung, abgeschaltete
und interne Werkzeuge genauso; `ClaudeCodeAssistant` trägt Aufrufe und Ergebnisse in den Verlauf ein.
Claude Code speichert keine Sitzung; der Verlauf geht bei jeder Anfrage als Text mit, Werkzeugaufrufe
samt Argumenten, damit ein bestätigter Aufruf genau gleich wiederholt wird. Abgeschottet durch
`tools=[]`, `strict_mcp_config`, `setting_sources=[]`, `permission_mode="dontAsk"`, `verbatim_prompts`
und einen leeren Arbeitsordner im Temp-Verzeichnis (Python aus dem Microsoft Store leitet neue Ordner
unter AppData um, die `claude.exe` dann nicht sieht).

### Werkzeuge und Integrationen – [tools.py](backend/assistant/tools.py)

- `ToolSpec(name, description, input_schema)` entspricht einem MCP-Tool und lässt sich direkt
  in die Funktionsbeschreibungen von Gemini übersetzen.
- `ToolResult(content, is_error, attachments, view)`. `view` ist eine eigene Ansicht fürs iframe
  (z. B. der Reiseplan); der Assistent zeigt die letzte mitgelieferte, sonst die Tabelle der
  Werkzeugaufrufe. MCP-Server liefern keine Ansicht.
- `ToolProvider` mit `list_tools()` und `call_tool(name, arguments)`. Das ist entweder eine
  eigene Integration in [backend/integrations/](backend/integrations/__init__.py) (z. B. Wetter)
  oder ein `MCPToolProvider`, der die Tools eines MCP-Servers bereitstellt (siehe unten).
- `CompositeToolProvider([calendar, weather, ...])` bündelt mehrere Provider zu einem. Ein
  Assistent sieht so alle seine Werkzeuge über einen einzigen `ToolProvider`. Aufrufe gehen an
  den Provider, der das Werkzeug anbietet. Doppelte Namen werfen `DuplicateToolError`, unbekannte
  `UnknownToolError`.

### Kontext und Sprache – [preferences.py](backend/preferences.py), [speech.py](backend/speech.py)

- `PreferenceStore` mit `get(key, default)`, `set(key, value)` und `all()` für Kontextwissen
  und persönliche Präferenzen (Wohnort, Verkehrsmittel, Watchlist …). `JsonPreferenceStore`
  speichert sie in `config.PREFERENCES_FILE`. Antwort- und Werkzeug-Einstellungen lassen sich im
  Popup bearbeiten (⚙, `backend/assistant/settings.py`); weiteres Kontextwissen bekommt bei Bedarf
  eigene `Setting`s nach demselben Muster.
- Sprache, bisher nur Vertrag: `SpeechInput.listen() -> str` und `SpeechOutput.speak(text)`. Sprache läuft in Python, weil
  Qt WebEngine keine Spracherkennung mitbringt. Beide dürfen blockieren, denn Bridge-Aufrufe
  laufen im Hintergrund-Thread.

### Auswahl des Assistenten – [\_\_init\_\_.py](backend/assistant/__init__.py)

`create_assistant()` liest `ASSISTANT_BACKEND` aus [config.py](backend/config.py). Der Standard
`"models"` kombiniert Gemini und lokal installierte Ollama-Modelle. `ModelPicker` speichert
die aktive Auswahl und hält getrennte Verläufe für die beiden Anbieter. Beide nutzen denselben
`CompositeToolProvider` für MCP und Fähigkeiten. Ollama wird über die lokale API abgefragt.
Wenn der Dienst ausfällt, bleibt das gewählte Modell aktiv und die Anfrage meldet den Fehler.
[api.py](backend/api.py) hält den Assistenten für die ganze Laufzeit im Cache.

### Gespeicherte Chats – [chat_history.py](backend/chat_history.py)

`api.chat()` hängt Nachricht und Antwort an den laufenden Chat (`ChatHistory`), proaktive Meldungen
ebenso; `ChatStore` schreibt ihn atomar nach `config.CHATS_DIR/<id>.json`, sobald der Nutzer darin
etwas geschrieben hat. Gespeichert wird, was im Chat zu sehen war (Text, bei Antworten mit
„Anzeigen“-Knopf auch das HTML der Ansicht), nicht die Werkzeugaufrufe. `open_chat()` gibt die
Nachrichten fürs Popup zurück und übergibt dem Assistenten das Gespräch als reinen Text
(`ConversationMemory.restore_conversation`, [base.py](backend/assistant/base.py)); feste Befehle wie
`hilfe` bleiben dabei draußen. `ModelPicker` gibt es an alle Anbieter weiter. `api.py` sperrt erst
`_assistant_lock`, dann `_history_lock` – nie umgekehrt.

### Tool-Calling und MCP

Die beiden Begriffe sitzen auf verschiedenen Seiten derselben Kette:

- **Tool-Calling** ist eine Fähigkeit des **Sprachmodells**. Man gibt ihm Werkzeuge (Name,
  Beschreibung, JSON-Schema) mit, und es antwortet statt mit Text strukturiert mit einem Aufruf,
  z. B. `get_weather(city="Mannheim")`. Das Modell führt nichts selbst aus: Der Assistent ruft das
  Werkzeug auf und gibt das Ergebnis als `"tool"`-Nachricht zurück. Gemini unterstützt das über `functionDeclarations` und `functionResponse`.
- **MCP** (Model Context Protocol) ist ein **Protokoll zwischen Programmen**: wie eine Anwendung
  Werkzeuge von einem Server abfragt (`tools/list`) und aufruft (`tools/call`). Das Modell kommt
  darin nicht vor. Nutzen: Ein vorhandener MCP-Server (z. B. für Google Calendar) lässt sich
  einbinden, ohne eigenen API-Code.

```
Gemini ──tool_call: get_weather──► Assistent ──tools/call──► MCP-Server (Wetter)
       ◄──── Ergebnis ──────────────         ◄── Ergebnis ──
  (Tool-Calling: Modell-Seite)              (MCP: Werkzeug-Seite)
```

Im Code: `LanguageModel.chat(messages, tools)` und `ToolCall` (llm.py) sind die Modell-Seite,
`ToolProvider` (tools.py) die Werkzeug-Seite. Ob hinter einem `ToolProvider` eigener
Python-Code oder ein MCP-Client steckt, entscheidet ihr pro Integration – Modell und Assistent
merken davon nichts.

### MCP-Client – [mcp_client.py](backend/integrations/mcp_client.py)

`MCPToolProvider` erfüllt `ToolProvider` und spricht mit **einem** MCP-Server über **stdio**:
Der Server läuft als Unterprozess, jede JSON-RPC-Nachricht ist eine Zeile auf stdin/stdout.

```
erster Zugriff:  Server starten → initialize → notifications/initialized
list_tools():    tools/list (alle Seiten über nextCursor) → [ToolSpec], zwischengespeichert
call_tool():     tools/call {name, arguments} → content[] als Text → ToolResult(text, isError)
```

- Ein Lese-Thread legt alles von stdout in eine Warteschlange; `_exchange` wartet darauf auf die
  Antwort mit der passenden `id` (höchstens `timeout` Sekunden). Dazwischen beantwortet er
  `ping` des Servers, lehnt andere Server-Anfragen ab und verwirft den Werkzeug-Zwischenspeicher
  bei `notifications/tools/list_changed`. stderr des Servers landet im Log (DEBUG).
- **Robust:** Startet ein Server nicht, liefert `list_tools()` eine leere Liste (Warnung im Log),
  statt den ganzen Assistenten lahmzulegen. Stürzt er ab, wird er beim nächsten Zugriff neu
  gestartet. Beim Beenden der App werden alle Server beendet (`atexit`).
- Bewusst **ohne MCP-SDK**: Das SDK ist asynchron, die Bridge ruft aber synchron aus ihrem
  Hintergrund-Thread auf. Server über HTTP (statt stdio) unterstützt der Client nicht.
- `load_mcp_servers(path, base_dir)` liest [mcp_servers.json](mcp_servers.json) im Format von
  Claude Desktop (`{"mcpServers": {name: {command, args, env}}}`, zusätzlich `cwd` und
  `disabled`). `"python"` als `command` bedeutet: dasselbe Python wie das Programm.
- [mcp_servers/pda_server.py](mcp_servers/pda_server.py) ist der eigene MCP-Server, geschrieben
  mit dem offiziellen SDK (`mcp` 2.x, `MCPServer`; in 1.x hieß er `FastMCP`). Aus Name,
  Beschreibung und Typ-Annotationen jeder `@mcp.tool()`-Funktion erzeugt das SDK das Werkzeug samt
  JSON-Schema. Erwartete Fehler wirft man als `ToolError`: Ihr Text kommt als Ergebnis mit
  `isError` beim Modell an. Andere Exceptions verbirgt das SDK. Weil es ein normaler MCP-Server ist, läuft er auch in anderen
  MCP-Clients (Claude Desktop, VS Code, MCP Inspector über `mcp dev`).
- **E-Mail** (`send_email`, Logik in [mailer.py](mcp_servers/mailer.py)): Versand per SMTP,
  Zugangsdaten aus Umgebungsvariablen oder der `.env` im Projektordner. Der Assistent darf nur an
  Adressen aus `PDA_MAIL_RECIPIENTS` schreiben. Das Modell entscheidet selbst über Tool-Aufrufe,
  und eingeschleuster Text (z. B. aus einem Tool-Ergebnis) könnte es sonst an fremde Adressen
  schreiben lassen. Die erlaubten Adressen stehen in der Werkzeugbeschreibung, damit das Modell
  sie kennt.
- **E-Mail lesen** (`list_emails`, `read_email`, Logik in [inbox.py](mcp_servers/inbox.py)): Abruf
  per IMAP mit denselben Zugangsdaten (IMAP-Server aus dem SMTP-Server abgeleitet, abweichend über
  `PDA_IMAP_*`). Der Ordner wird read-only geöffnet und mit `BODY.PEEK` gelesen, Mails bleiben also
  ungelesen; Löschen oder Verschieben gibt es nicht. `list_emails` liefert eine Übersicht mit UIDs
  (höchstens 25), `read_email` den Text einer Mail (HTML wird zu Text, gekürzt auf 8000 Zeichen,
  dazu die Liste der Anhänge). Weil der Mailtext von Fremden stammt, ist er als Daten markiert und
  die Werkzeugbeschreibung verbietet, Anweisungen daraus zu folgen. Verlassen darf man sich darauf
  nicht – die eigentliche Sicherung bleibt die Freigabeliste von `send_email`.
- **Anhänge** (`read_attachment`, Text aus [file_text.py](mcp_servers/file_text.py)): `read_email`
  legt alle Anhänge (bis 25 MB) in `%APPDATA%/PersonalDigitalAgent/attachments/<Ordner>-<UID>/`
  ab und gibt sie zusätzlich als MCP-`resource_link` (file://-URI) zurück; Ablagen älter als 7 Tage
  werden aufgeräumt. `read_attachment(uid, index, part)` liest den Text eines Anhangs – PDF (pypdf,
  höchstens 100 Seiten), Word/PowerPoint (ZIP + XML, Standardbibliothek), Excel (openpyxl), HTML,
  weitergeleitete Mails, Textdateien – in Teilen zu 7000 Zeichen, damit jeder Teil in ein
  Tool-Ergebnis passt. Bilder und eingescannte PDFs haben keinen Text, werden aber angehängt.
  Dateinamen aus der Mail werden bereinigt (keine Pfadanteile, keine unter Windows verbotenen Namen).
- **Wetter und Börse** (`get_weather_forecast`, `get_stock_quotes`, Logik in
  [morning_sources.py](mcp_servers/morning_sources.py)): Open-Meteo ohne Key; Alpha Vantage mit
  `PDA_ALPHAVANTAGE_KEY` aus der `.env` (gelesen wie in `backend/api_keys.py`), höchstens fünf Kürzel,
  geprüft gegen ein enges Muster, mit 1,2 s Abstand zwischen den Anfragen. Die Quellen liefern
  Daten (dict); daraus machen die Werkzeuge Text fürs Modell und die internen `watch_morning_weather` /
  `watch_stock_quotes` JSON fürs Morning-Briefing. Die Darstellung (Kurslinie, Formatierung) bleibt
  in `backend/assistant/skills/morning.py`.
- **Dateien im Chat:** `MCPToolProvider` macht aus jedem `resource_link` ein `Attachment`
  (`ToolResult.attachments`); das Modell sieht nur `[Datei im Chat angehängt: name]`. Der
  `GeminiAssistant` sammelt die Anhänge einer Runde in `AssistantReply.attachments`. `present()`
  meldet sie beim `AttachmentStore` ([backend/attachments.py](backend/attachments.py)) an: Der nimmt
  nur Dateien aus `config.ATTACHMENT_DIR` an (ein anderer MCP-Server kann so keine beliebigen
  Dateien anbieten) und gibt dem Frontend statt des Pfads eine zufällige ID. Im Chat erscheint
  jede Datei mit „Öffnen“ (`api.open_attachment`, Standardprogramm) und „Speichern“
  (`api.save_attachment`, Kopie in den Download-Ordner, nichts wird überschrieben). Ausführbare
  Dateien und Office-Dateien mit Makros (`.exe`, `.js`, `.docm` …) lassen sich nur speichern.
- [mcp_servers/demo_server.py](mcp_servers/demo_server.py) bietet dieselben Rechen- und
  Uhrzeit-Werkzeuge ohne SDK. Er zeigt, wie wenig das Protokoll verlangt, ist in
  `mcp_servers.json` abgeschaltet und dient als Gegenpart in den Tests.

Werkzeugnamen müssen über alle Server eindeutig sein, sonst meldet der `CompositeToolProvider`
einen `DuplicateToolError`.

### Gesamtbild

```
GeminiAssistant (erfüllt Assistant + ModelSelection)
  ├─ model: GeminiModel ──HTTP──► Gemini API (Google)
  ├─ tools: CompositeToolProvider
  │    ├─ MCPToolProvider "pda"  ──stdio──► mcp_servers/pda_server.py (SDK) ──SMTP/IMAP──► Mail
  │    ├─ MCPToolProvider …      ──stdio──► weitere Server aus mcp_servers.json
  │    └─ Werkzeuge der Fähigkeiten (skills/): TravelTools ──HTTP──► Google Calendar, ORS, DB, Tankerkönig
  └─ preferences: default_store() (eine JsonPreferenceStore für die ganze App)
autonom: Auslöser einer Fähigkeit (Skill.start, beim App-Start) → presenter.push(reply),
         z. B. TravelReminder: 15 Min. vor der empfohlenen Abfahrt
proaktiv: Makro oder Wächter (u. a. Morning-Briefing) → api._deliver_proactive → announce()
```

Sind es für ein kleines Modell zu viele Werkzeuge, kann der Assistent später je Anfrage nur die
der passenden Fähigkeit mitgeben. Frontend, Brücke und Popup mussten für den KI-Assistenten nicht
geändert werden, nur die Modellauswahl kam im Popup dazu (Open/Closed-Prinzip).
[tests/assistant/test_assistant_interfaces.py](tests/assistant/test_assistant_interfaces.py) zeigt mit
Beispiel-Implementierungen, dass die Schnittstellen erfüllbar sind und zusammenspielen.

---

## Konfiguration

Alle Einstellungen stehen in [backend/config.py](backend/config.py): Pfade, Name, Icon, Popup-Größe,
Farbe, Animationsdauer und das Assistant-Backend.

- API-Keys und Zugangsdaten stehen nicht im Code, sondern in der `.env` im Projektordner
  (Vorlage [.env.example](.env.example), nicht eingecheckt; im gepackten Programm im
  App-Datenordner, `PDA_ENV_FILE` nennt eine andere Datei) oder in Umgebungsvariablen, die
  Vorrang haben. `config.py` liest beides in `_ENV`, lässt `os.environ` aber unverändert: Die
  MCP-Server lesen dieselbe Datei selbst (`mcp_servers/mailer.py`), bei jedem Aufruf neu.
- Keys liest [api_keys.py](backend/api_keys.py) bei jedem Zugriff neu (`get`), damit ein im
  Popup eingetragener Key ohne Neustart gilt. Der Reise-Dienst wird neu gebaut, sobald sich
  einer seiner Keys ändert. Das Formular (⚙ → Zugangsdaten) bekommt nur `status()` ohne Werte.
  `save` schreibt nur Namen aus `KEYS`, ohne Zeilenumbrüche und Steuerzeichen, atomar und
  unter macOS/Linux mit 0600.

- `ROOT_DIR` wird aus dem Ort der Datei berechnet, nicht aus dem aktuellen Arbeitsordner. Das
  Programm funktioniert deshalb unabhängig davon, von wo es gestartet wird.
- `sys._MEIPASS` ist der Entpack-Ordner, wenn das Programm mit PyInstaller zu einer EXE gepackt
  wird.
- Das Popup-Fenster und der Seitenhintergrund der Web-Ansicht sind durchsichtig
  (`POPUP_BACKGROUND = "transparent"`). Die Seite zeichnet Fläche und Fensterecken selbst: Jedes
  Design legt `--window-shape` fest (`frontend/theme.css`, `frontend/appearance.js`), `popup.css`
  schneidet damit die ganze Seite zu. So sind auch große, geglättete Rundungen möglich (Apple),
  die Windows nativ nicht kann.

---

## Tests und Coverage

```
pip install -r requirements-dev.txt
pytest
```

`pytest` misst bei jedem Lauf die Abdeckung (siehe [pytest.ini](pytest.ini)) und schlägt fehl,
wenn sie unter 80 % liegt (siehe [.coveragerc](.coveragerc)). Die Tests sind als
`unittest.TestCase` geschrieben; pytest führt sie direkt aus. Neue Tests können ebenso im
pytest-Stil (Funktionen mit `assert`) geschrieben werden.

| Testdatei | prüft |
|---|---|
| `test_function_registry` | nur öffentliche, eigene Funktionen werden gefunden |
| `test_web_bridge` | JSON-Umschläge, Fehlerfälle, Hintergrund-Thread, Ereignisse, Verhalten nach `close()` |
| `test_web_view` | **Integration:** echte Seite ruft Python im Hintergrund-Thread auf und empfängt Ereignisse |
| `test_popup_page` | **Ende-zu-Ende:** echter Chat wechselt das iframe, Push-Nachricht erscheint, Einstellungen öffnen, speichern, zurücksetzen |
| `test_popup_window` | Größe, Position, Schließen versteckt nur |
| `test_tray_icon` | Links- und Rechtsklick, Menü, Benachrichtigung |
| `test_application` | Zusammenbau, Klick öffnet Popup, proaktive Meldung öffnet es am Tray-Icon und es bleibt offen, `ProactiveTrigger` |
| `test_hotkey` | Tastenkürzel lesen, Registrieren, echte `WM_HOTKEY`-Nachricht löst aus |
| `test_foreground` | Fenster in den Vordergrund holen, Ablehnung wird protokolliert |
| `test_assistant` | Befehle, Factory; jeder Befehl rendert mit dem echten Template |
| `test_views` | Ansicht-Anfragen aus JSON, ungültige Anfragen |
| `test_rendering` | Template-Auswahl, Standard-Template, eigenes HTML, Autoescaping, ungültige Namen |
| `test_assistant_interfaces` | Sprachmodell- und Tool-Verträge sind erfüllbar |
| `test_gemini` | Gemini-Anfrage, Werkzeugaufrufe mit Signaturen und Modellwechsel (mit HTTP-Attrappen) |
| `test_gemini_assistant` | Tool-Schleife, Rundenbegrenzung, Verlauf, Fehler, Modellwahl (mit Attrappen) |
| `test_mcp_client` | **Integration:** `MCPToolProvider` gegen den echten Demo-Server und Sonderfälle (Absturz, Timeout, ping, Seiten) |
| `test_pda_server` | **Integration:** `MCPToolProvider` gegen den SDK-Server (übersprungen ohne `mcp`) |
| `test_mailer` | Mail-Einstellungen, Freigabeliste, Versand (SMTP gemockt) |
| `test_inbox` | Mails lesen: Einstellungen, Übersicht, Suche, HTML, Kürzen, read-only, Anhänge ablegen und in Teilen lesen, Dateinamen (IMAP nachgebaut) |
| `test_file_text` | Text aus PDF, Word, PowerPoint, Excel, HTML, Mails, Textdateien; defekte Dateien, ZIP-Bomben (Testdateien im Test erzeugt) |
| `test_attachments` | `AttachmentStore`: nur Dateien aus dem Anhang-Ordner, keine ausführbaren öffnen, Speichern ohne Überschreiben |
| `test_demo_mcp_server`, `test_preferences` | Demo-Server direkt, `JsonPreferenceStore` |
| `test_tools` | `CompositeToolProvider`: Bündeln, Weiterleiten, doppelte/unbekannte Werkzeuge |
| `assistant/travel/` | Reise-Assistent: Kostenrechnung, Planung mit Attrappen der Dienste, Werkzeuge, Ansicht, Erinnerung |
| `integrations/` | ORS, DB Timetables, Tankerkönig, Google Calendar mit `FakeHttp`; `JsonHttp` gegen einen lokalen Testserver |
| `test_skills` | `start_triggers`: Auslöser starten und beenden, defekte stoppen die anderen nicht |
| `test_events` | `EventBus`: An- und Abmelden, defekte Handler, Aufruf aus anderem Thread |
| `test_presenter` | Antwort → `{"text", "html", "attachments"}`, `push()` |
| `test_proactive` | Meldung formulieren (Modell/Ersatztext), Chat + Benachrichtigung, `api.proactive_message` |
| `test_interfaces` | Verträge für Präferenzen und Sprache sind erfüllbar |
| `assistant/test_settings`, `test_settings_api` | Einstellungen prüfen, speichern, zurücksetzen, Sätze fürs Modell, Formular, neue Werkzeuge |
| `test_main`, `test_config`, `test_api` | Startlogik (mit Mocks), Dateien vorhanden, API |

[tests/qt_helpers.py](tests/qt_helpers.py) enthält die gemeinsamen Hilfen:

- `qt_app()` liefert die eine `QApplication` und hält sie in einer Modulvariablen fest.
  Der Testrunner gibt Testobjekte nach dem Lauf frei. Hinge die `QApplication` nur an einem
  Testobjekt, würde Python sie zerstören, und der nächste Test stürzte ab.
- `wait_until()` und `run_js()` lassen Qt arbeiten, bis ein Ergebnis aus dem Browser vorliegt.

Die Qt-Tests öffnen kurz echte Fenster, und während eines Laufs taucht kurz ein Tray-Icon auf.

---

## Bekannte Fallstricke

1. **Referenzen auf Qt-Objekte halten.** Bridge, Kanal, `Application` und die `QApplication` in
   Tests brauchen eine Python-Referenz, sonst räumt Python sie weg.
2. **Chromium 83.** Qt 5.15 bringt eine ältere Browser-Version mit. Neuere JavaScript-Funktionen
   wie `replaceChildren()` fehlen dort.
3. **Offscreen-Modus.** Qts Modus ohne sichtbare Fenster (`QT_QPA_PLATFORM=offscreen`) stürzt
   mit WebEngine ab. Deshalb öffnen die Tests echte Fenster.
4. **Funktionen aus `api.py` laufen im Hintergrund-Thread.** Dort keine Qt-Fenster oder -Widgets
   anfassen, die gehören in den Hauptthread. Ergebnisse gehen über den Rückgabewert oder über
   `events.publish(...)` ans Frontend.
5. **Keine Exceptions in Qt-Slots.** Wirft ein Slot (z. B. `WebBridge.call`) eine Exception,
   beendet PyQt das ganze Programm. Slots fangen deshalb alles ab.
6. **Gleiche Namen.** Gibt es in `api.py` und in JavaScript eine Funktion mit demselben Namen,
   überschreibt die eine die andere. Das gilt auch für HTML-IDs: `id="chat"` würde die
   Funktion `chat()` verdecken.

---

## Kurzanleitung: Erweitern

| Ziel | Vorgehen |
|---|---|
| neue Python-Funktion fürs Frontend | in `backend/api.py` `def name(...)` schreiben, in JS `await name(...)` aufrufen |
| neuer Chat-Befehl | in `backend/assistant/commands.py` eine Funktion schreiben, die eine `AssistantReply` zurückgibt, und in `COMMANDS` eintragen |
| Daten im iframe anzeigen | im Assistenten `TemplateView("default", {"title": ..., ...})` zurückgeben, im Frontend `await render_view({template: "default", data: {...}})` |
| eigenes HTML anzeigen | `HtmlView("<...>")` bzw. `await render_view({html: "<...>"})` |
| neues Template | `frontend/templates/<name>.html.j2` anlegen (Vorlage: `default.html.j2`, erwartete Daten oben als Kommentar), dann per `template: "<name>"` ansprechen |
| anderes Gemini-Modell | im Popup auswählen oder `PDA_GEMINI_MODEL` setzen |
| Verhalten des Modells ändern | `BASE_INSTRUCTIONS` in `backend/assistant/gemini_assistant.py` |
| fertigen MCP-Server nutzen | Eintrag in `mcp_servers.json` (Format wie Claude Desktop) |
| eigenes Werkzeug | Funktion mit `@mcp.tool()` in `mcp_servers/pda_server.py` (Docstring = Beschreibung fürs Modell) |
| eigener weiterer MCP-Server | Python-Skript mit dem MCP-SDK nach dem Muster von `pda_server.py`, in `mcp_servers.json` eintragen |
| neue Integration in Python (ohne MCP) | Modul in `backend/integrations/` mit einer Klasse, die `ToolProvider` erfüllt (Konvention in der `__init__.py`) |
| Fähigkeit umsetzen | Modul in `backend/assistant/skills/` mit einem `Skill` (Integrationen, Anweisungen fürs Modell), in `SKILLS` eintragen; optional ein autonomer Auslöser |
| Nachricht ohne Eingabe (autonom) | `presenter.push(AssistantReply(...))` aus beliebigem Thread |
| neuer Anlass für proaktive Meldungen | `Occasion` in `OCCASIONS` (`backend/proactive.py`) eintragen, Auslöser ruft `api.proactive_message("<name>")` – aus beliebigem Thread |
| eigenes Ereignis ans Frontend | Backend: `events.publish("name", {...})`, Frontend: `onPythonEvent("name", handler)` |
| neue Einstellung | `Setting` in `ANSWER_SETTINGS`, `TOOL_SETTINGS` oder bei einer `ToolGroup` (`backend/assistant/settings.py`) – das Formular im Popup entsteht von selbst |
| Zusatzfelder für ein Werkzeug | `ToolGroup(id, Titel, (werkzeugnamen…), extra=(Setting(...),))` in `TOOL_GROUPS` |
| anderer Speicher für Präferenzen | `PreferenceStore` (`backend/preferences.py`) implementieren |
| Sprache | `SpeechInput` / `SpeechOutput` (`backend/speech.py`) implementieren, über Funktionen in `api.py` anbinden |
| Größe oder Farbe ändern | `backend/config.py` (Farbe zusätzlich in `frontend/theme.css`) |

Beispiel für eine neue Frontend-Funktion:

```python
# backend/api.py
def add(a, b):
    return a + b
```

```js
// frontend/popup.js
const sum = await add(2, 3);
```

Funktionen mit `_` am Anfang bleiben privat. Argumente und Rückgabewerte müssen JSON-tauglich
sein (Text, Zahlen, Listen, Dicts).
