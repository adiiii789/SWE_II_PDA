"""Qt-Plugins der MultifunctionalToolbar im PDA (Timer, Kalender, Dateisuche, Bildersuche, Spiele …).

Die Plugins bleiben im Ordner der Toolbar (config.PLUGINS_DIR, PDA_PLUGINS_DIR in der .env) - EVE lädt sie von dort,
neue oder geänderte gelten sofort. Ohne den Ordner gibt es keine Plugins.

  catalog.py   Plugins finden, ASSISTANT_TOOLS lesen (per AST, ohne die Dateien auszuführen)
  host.py      Plugin-Fenster verdeckt unter dem Popup, Bilder für die Anzeige, Eingaben zurück (Qt-Hauptthread)
  tools.py     Werkzeuge fürs Sprachmodell: die der Plugins, dazu show_plugin und toolbar_list_plugins
  runtime.py   verbindet alles (Anzeige-Routen am Miku-Server, services-Ersatz für die Plugins)
"""
