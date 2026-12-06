# Miku-Stimme (lokaler TTS-Dienst)

Text → **Edge-TTS** (Microsoft, online, z. B. `de-DE-AmalaNeural`) → **RVC** (lokal, Miku-Stimmmodell) → WAV.
Übernommen aus dem 3D-Assistenten der MultifunctionalToolbar. EVE startet den Dienst selbst beim ersten Sprechen
(`backend/miku/services.py`), sobald er eingerichtet ist; gewählt wird die Stimme unter **⚙ Einstellungen → Stimme**
(„Miku – Deutsch/Englisch/Japanisch“). Geht sie nicht (offline, nicht eingerichtet), spricht Piper.

Der Dienst läuft in einer **eigenen Python-Umgebung** (`venv/` in diesem Ordner): Torch und RVC vertragen sich nicht
mit PyQt5 im Prozess von EVE.

## Einrichten (einmalig, Windows)

1. **Python 3.12 (64 Bit)** von python.org installieren, falls noch nicht vorhanden
   (beim Installer den *py launcher* aktiviert lassen). 3.10 und 3.11 gehen auch.
2. **`setup_tts.bat`** doppelklicken. Die Frage nach DirectML:
   - **N** (Standard): läuft auf der CPU – am zuverlässigsten.
   - **J**: zusätzlich DirectML für AMD-/Intel-Grafikkarten – schneller, aber experimentell.
     Scheitert DirectML beim Sprechen, schaltet EVE automatisch auf CPU um.
3. Das Skript lädt ca. 1–1,4 GB (Pakete + Modelle) und spielt zum Schluss eine
   Probe ab (`test_miku.wav`). Danach **EVE neu starten** und unter ⚙ → Stimme eine Miku-Stimme wählen.

Das Setup kann jederzeit erneut gestartet werden; Fertiges wird übersprungen.

**Schon in der Toolbar eingerichtet?** Dann muss nichts doppelt installiert werden: in der `.env` von EVE
`PDA_MIKU_TTS_DIR=C:\…\MultifunctionalToolbar\scripts\_a3d\tts` eintragen.

macOS/Linux: `python3 setup_tts.py` (ohne DirectML) - nicht getestet.

## Einstellungen – `tts_config.json`

| Schlüssel     | Bedeutung                                                         |
|---------------|-------------------------------------------------------------------|
| `voice`       | Edge-TTS-Sprecherin (EVE gibt sie je gewählter Miku-Stimme mit)    |
| `f0_up_key`   | Tonhöhe in Halbtönen (EVE gibt sie je Stimme mit, `backend/miku/voices.py`) |
| `f0_method`   | `rmvpe` (besser) oder `pm` (schneller)                             |
| `index_rate`  | 0–1, Stärke des Stimm-Index (0 = aus, spart ~0,6 GB Arbeitsspeicher) |
| `protect`     | 0–0,5, schützt S/T/K-Laute vor Verzerrung                         |
| `rate`, `pitch`, `volume` | Edge-TTS vor der Umwandlung; `rate` setzt EVE aus dem Tempo unter ⚙ → Stimme |
| `model`       | Ordner in `models/` (weitere Modelle siehe unten)                  |
| `threads`     | CPU-Kerne für die Berechnung, 0 = automatisch (halbe Kernzahl, max. 4) |
| `low_priority`| `true`: Dienst läuft mit niedriger Priorität                        |

Nach einer Änderung EVE neu starten. Gesprochene Sätze liegen im Cache (`%APPDATA%\PersonalDigitalAgent\miku\tts`).

## Start und Gerät

In der `.env` bzw. als Umgebungsvariable (siehe `backend/config.py`):

| Variable | Bedeutung |
|---|---|
| `PDA_MIKU_TTS_DIR` | Ordner des Dienstes (Standard: dieser Ordner) |
| `PDA_MIKU_TTS_DEVICE` | `auto` (DirectML, falls eingerichtet, sonst CPU), `cpu` oder `dml` |
| `PDA_MIKU=0` | Miku ganz aus (keine Figur, keine Miku-Stimme) |

Gemessen in der Toolbar: RVC rechnet auf einer RX 6900 XT mit DirectML etwa 2,7× schneller als auf der CPU und damit
schneller als Echtzeit. torch-directml rechnet RVCs Anregungsquelle (`SineGen`) falsch - der Dienst rechnet diesen
kleinen Teil deshalb auf der CPU (`_sine_source_on_cpu` in `miku_tts_server.py`).

## Andere Stimmmodelle

Weitere Miku-Varianten liegen im Hugging-Face-Repo `NoCrypt/miku_RVC`:
`setup_tts.bat --model "1b_miku_mellow_rvc_(aple)"` lädt z. B. die sanftere
Version, danach in `tts_config.json` bei `model` eintragen. Jedes andere
RVC-v1/v2-Modell geht auch: Ordner in `models/` mit `.pth` (+ optional `.index`).

## Fehlersuche

- **Nach einem Absturz/harten Neustart des PCs: `repair_tts.bat`** ausführen. Es löscht Caches, legt eine kaputte
  `tts_config.json` neu an, vergleicht alle Modelldateien per Prüfsumme mit Hugging Face und lädt Defektes neu.
- Protokolle: `logs/server.log` (Dienst) und `logs/dienst_start.log` (Start).
- Von Hand starten: `venv\Scripts\python.exe miku_tts_server.py --port 5071` und im Browser
  `http://127.0.0.1:5071/health` öffnen.
- Ohne Internet funktioniert Edge-TTS nicht – dann spricht Piper (für 60 s gleich, `MIKU_TTS_RETRY_AFTER_S`).
- **`WSServerHandshakeError: 403`** von `speech.platform.bing.com`: Microsoft hat das Token-Verfahren geändert,
  edge-tts aktualisieren: `venv\Scripts\python.exe -m pip install -U edge-tts`.

## Hinweise

- Das Stimmmodell ist ein Fan-Modell ohne Lizenzangabe und imitiert die Stimme von Hatsune Miku (Crypton Future
  Media). Für private Nutzung gedacht – vor einer Veröffentlichung die Rechte klären. Es liegt deshalb nicht im
  Repository, `setup_tts.bat` lädt es herunter.
- Edge-TTS nutzt einen Online-Dienst von Microsoft inoffiziell; er kann sich ändern.
- RVC-Code: offizielles Projekt *Retrieval-based-Voice-Conversion-WebUI* (MIT), fester Stand, siehe `RVC_COMMIT`
  in `setup_tts.py`.
