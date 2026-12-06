"""Miku - die 3D-Figur aus dem Toolbar-Projekt (MultifunctionalToolbar, scripts/_a3d) im PDA.

Zwei Darstellungen (Präferenz "character", umschaltbar im Popup):
  intern   Das Popup wird zur Bühne: Raum, Figur und Board. Ansichten (Reiseplan, Briefing, Bildersuche …)
           erscheinen auf dem Board, der Chat des PDA liegt darüber (frontend/character.js).
  extern   Miku steht als Begleiter neben dem Popup (backend/desktop/companion_window.py lädt den Viewer
           statt frontend/companion.html, sobald die Figur "Miku" gewählt ist).

Bausteine:
  server.py    lokaler HTTP-Server für den Viewer (frontend/miku/), Stimme, Vorschaubilder, Viewer-Einstellungen
  services.py  Miku-Stimme als eigener Dienst (miku_tts/, eigene venv mit Torch/RVC)
  voices.py    Miku-Stimmen (Edge-TTS-Sprecherin + Tonhöhe) und der Synthesizer dazu
  actions.py   [aktionen] im Antworttext ([geste.winken] …) erkennen und für Chat/Vorlesen entfernen
  avatar.py    Anleitung für das Sprachmodell, welche Aktionen die Figur gerade kann
"""
