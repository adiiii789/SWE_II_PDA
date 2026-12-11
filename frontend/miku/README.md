# 3D-Assistent – Dateiübersicht

> **Im PDA (EVE):** Dieser Viewer kommt aus der MultifunctionalToolbar (`scripts/_a3d/viewer/`) und läuft hier als
> Bühne im Popup (`viewer.html?mode=stage`, Darstellung „intern“) oder als Begleiter neben dem Popup
> (`?mode=companion`, „extern“). Ausgeliefert wird er vom lokalen Server `backend/miku/server.py`; die Verbindung
> zum Popup steht in `js/pda.js` (Gegenstück `frontend/character.js`). Chat, Sprachmodell, Spracheingabe und die
> Wahl der Stimme übernimmt EVE - Abschnitte unten zum Panel „🤖 KI-Assistent“, zu `3D Assistent.py`,
> Plugins auf dem Board gelten nur dort. Die Blender-Skripte (`_a3d/blender/`) liegen in der Toolbar; für diesen
> Viewer und die .blend hier startet man sie über `bake/bake_pda.py` (siehe „Viewer-Animationen nach Blender übertragen“).
> Die Einstellungen des Viewers (Blick, Stationen, Raum, Lautstärke) speichert EVE unter
> `%APPDATA%\PersonalDigitalAgent\miku`. Modelle (`assets/models/`) liegen per Git LFS im Repository; der Raum
> „Arona room“ ist von C4_62195 (Sketchfab, CC BY 4.0).

Der Viewer liegt in `scripts/_a3d/viewer/` (Übersicht aller Teile: `../README.md`). Das Plugin `3D_Assistent.py` steuert nur noch die Popup-Größe (`POPUP_WIDTH`, `POPUP_HEIGHT`) und dass das schmale Popup durchsichtig ist (`POPUP_TRANSPARENT`: ohne Popup-Hintergrund und ohne Bild, nur Figur und Chat).

```
_a3d/viewer/
├── viewer.html        Grundgerüst: Panel, Chat, lädt CSS und Skripte
├── css/viewer.css     Aussehen von Panel, Chat, Raum und Board
├── assets/            ALLE Bilder und Modelle
│   ├── models/
│   │   ├── miku/      model.glb (das Modell) + AppearanceMikuBlenderV2.blend (Quelle, mit Stuhl und Zeigestock)
│   │   ├── room/      3D-Raum ("Arona room.glb"; textures/ = Sketchfab-Reste, die GLB hat sie eingebettet)
│   │   └── figures/   Figuren für den Begleiter des PDA (.glb + gleichnamige .json)
│   ├── board/         board.png: Aussehen des Boards, board_mask.png: Bildfläche, Teile davor, Knopf (STAGE.boardArt)
│   ├── sky/           Himmel des 3D-Raums je Tageszeit (day/evening/night.png), frei bearbeitbar
│   ├── room2d/        der gezeichnete Raum als SVG (Wand, Fenster, Uhr, Pflanze, Wolken, Vorhänge), frei bearbeitbar
│   ├── effects/       water_glint.png (Lichtnetz auf dem Wasser), ground_shadow.png (Schatten unter der Figur),
│   │                  zzz.svg ("Z" über dem Kopf, wenn sie schläft)
│   └── backgrounds/   alte Hintergrundbilder (nur noch für `STAGE.background`, siehe unten)
├── board/             Inhalte fürs Smartboard (HTML-Seiten, start.html = Startseite) - das Aussehen: assets/board/
├── bake/              Animationen nach Blender übertragen: bake.html/bake.js (Aufnahme), bake_pda.py (Start)
├── vendor/            three.js r147 (lokal, damit es ohne Internet läuft)
└── js/
    ├── toon-shader.js Anime-Shader: TOON_STYLES (Farben, Sättigung), Materialgruppen, Licht, GLOW (Leuchten nachts)
    ├── bloom.js       Lichthof um Leuchtendes (nachts): zweiter Durchgang, weichzeichnen, addieren
    ├── core.js        gemeinsame Variablen (Szene, Kamera, Mixer) und Chat
    ├── pose.js        Rig-Knochen, Helfer (dir, aim, rotate, turnHead), Ablauf pro Frame (updatePose)
    ├── motion.js      EASE, keys(): Easing-Kurven, Keyframes, Feder-Glättung (smoothDamp)
    ├── hands.js       HAND_POSES: Fingerposen (locker, Faust, Zeigen ...), orientPalm()
    ├── idle.js        natürliches Idle: IDLE (Armhaltung, Atmen, Wiegen, Standbein wechseln, Umschauen)
    ├── gestures.js    GESTURE_GROUPS: Gesten + Moderation, Gesten beim Sprechen
    ├── pet.js         PET: Streicheln am Kopf (Augen ><, Kopf neigt sich)
    ├── walk.js        WALK: Gehen und Stehen – Schritte, Becken, Fuß-IK, Armschwung
    ├── stations.js    STATIONS_DEFAULT: Punkte, zu denen die Figur läuft (walkTo)
    ├── clips.js       CLIPS: Blender-Animationen aus der GLB, Kategorien, Überblenden
    ├── sit.js         SIT: Sitzen im Code (hinsetzen, sitzen, aufstehen) - Vorlage der Sitzen_*-Clips
    ├── chair.js       CHAIR: Requisiten (Stuhl, Zeigestock) und der Ablauf Stuhl holen -> sitzen -> aufstehen
    ├── sleep.js       SLEEP: nachts müde werden, gähnen, sich strecken, im Sitzen einschlafen und aufwachen
    ├── read.js        READ: im Sitzen ein Buch lesen und umblättern (Requisit Prop_Buch)
    ├── physics.js     SPRING_CHAINS + COLLIDERS: Haar- und Krawatten-Physik, Kollisionskörper
    ├── cloth.js       CLOTH: Rock und Ärmel nach festen Regeln (keine Physik, kein Nachschwingen)
    ├── voice.js       VOICE: Stimme (lokaler Miku-TTS über das Plugin), Lautstärke, Mund folgt dem Audio
    ├── formants.js    FORMANTS: Vokal aus dem Klang der Stimme (Formanten) für den Lippensync
    ├── face.js        LIPSYNC, VISEMES: Lippensync, Blinzeln, Taste M
    ├── expressions.js MORPHS, EXPRESSIONS: Mimik aus Shape Keys (Original- und eigene Namen)
    ├── actions.js     [kategorie.funktion] im Chat ausführen
    ├── assistant.js   KI-Antworten (Ollama/MCP über scripts/_a3d/ai), Spracheingabe 🎤
    ├── panel.js       Bedienpanel (Darstellung, Idle/Laufen, Clips nach Kategorie, Mimik, Mausblick)
    ├── stage.js       STAGE: Lage von Raum und Board, Figur-Position, Mausblick, Debug-Kamera
    ├── room.js        ROOM: der Raum (Fenster, Uhr, Licht, Pflanze, Tafel) und das rollbare Board
    ├── room3d.js      ROOM3D: 3D-Raum aus assets/models/room/ (falls vorhanden), Himmel, Wasser
    └── main.js        Setup, Modell laden, Kamera, Render-Schleife – startet alles
```

## Wo stelle ich was ein?

| Was                              | Datei            | Konstante                    |
|----------------------------------|------------------|------------------------------|
| Schattenfarben, Sättigung, Rim   | toon-shader.js   | `TOON_STYLES`                |
| Helligkeit des Lichts            | toon-shader.js   | `LIGHTING`                   |
| Armhaltung, Atmen, Umschauen     | idle.js          | `IDLE`                       |
| Neue Geste hinzufügen            | gestures.js      | `GESTURE_GROUPS`             |
| Standbein wechseln (wie oft, wie stark) | idle.js   | `IDLE.shift…`, `IDLE.freeFoot…` |
| Wie lange sie der stillen Maus nachschaut | idle.js | `IDLE.mouseIdle`             |
| Lauftempo, Schritthöhe, Abrollen | walk.js          | `WALK`                       |
| Wie „lebendig“ gehaltene Gesten sind | gestures.js  | `GESTURE.live`, `GESTURE.shoulder` |
| Raum: Wind, Tageszeiten, Licht auf der Figur | room.js | `ROOM`                    |
| Zeichnung des Raums (Wand, Fenster, Uhr …) | assets/room2d/*.svg | Wolken: `ROOM_ART` (room.js) |
| Farben des Raums je Tageszeit    | css/viewer.css   | `#room { --wall-top … }`     |
| Bildrate (höchstens … Bilder/s)  | toon-shader.js   | `renderStyle.maxFps` (Panel „🎨 Darstellung“) |
| Lichtnetz auf dem Wasser, Bodenschatten | assets/effects/ | `ROOM3D.water.glintImage`, `STAGE.groundShadow.image` |
| Müde werden und einschlafen: wann, wie lange | sleep.js | `SLEEP` (Panel → „😴 Müde und schlafen“), Bild `SLEEP.zzz` |
| Lesen im Sitzen: wann, wie lange, Umblättern, Griffe | read.js | `READ` (Panel → „📖 Lesen“) |
| Haar-Steifigkeit                 | physics.js       | `SPRING_CHAINS`              |
| Kollision mit dem Körper         | physics.js       | `COLLIDERS`                  |
| Rock und Ärmel: Hängen, Abstand, Ärmel folgt Hand | cloth.js | `CLOTH` (Formen: `COLLIDERS.sleeves`, `.legs`) |
| Rock liegt im Sitzen auf den Oberschenkeln | cloth.js | `CLOTH.drape` |
| Schatten unter dem Rock (Wäsche, Haut oberhalb des Saums) | toon-shader.js | `UNDER_SKIRT` (`shade: 1` / `skinShade: 1` = aus) |
| Idle und Gesten aus Blender oder aus dem Code | clips.js | `CLIPS.idleFromBlender`, `CLIPS.gesturesFromBlender` |
| Sprechtempo, Mundöffnung         | face.js          | `LIPSYNC`                    |
| Mundform aus der Stimme (Vokale aus dem Klang) | formants.js | `FORMANTS` (Panel → 🔊 Stimme) |
| Board-Fläche, eigenes Hintergrundbild | stage.js    | `STAGE.board`, `STAGE.background` |
| Aussehen des Boards (PNG), Platz für die Figur | stage.js | `STAGE.boardArt`, `STAGE.boardFit` |
| Bildfläche, Teile vor dem Inhalt, Knopf | assets/board/board_mask.png | rot / weiß / blau (s. „Der Raum“) |
| Wann sie sich setzt, Stuhl tragen/abstellen | chair.js | `CHAIR.idleMinutes`, `CHAIR.carry`, `CHAIR.releaseAt` |
| Zeigestock auf Stellen des Boards: Abstand, Antippen, zurückgehen | gestures.js | `STICK` |
| Sitzhaltung (Becken, Hände), Dauer      | sit.js           | `SIT`                        |
| Position/Größe der Figur         | stage.js         | `STAGE.character`            |
| Wo die Figur geradeaus schaut    | stage.js         | `STAGE.lookCenter` ("screen", "window", {x,y}) |
| Überblendzeit, Loop-Standard     | clips.js         | `CLIPS`                      |
| Aufrechte Haltung / Neigung      | idle.js          | `IDLE.lean`, `IDLE.spine`    |
| Wie stark der Oberkörper beim Blick mitdreht | idle.js | `LOOK_SHARE`, `LOOK_TIME` |
| Ausdrücke (Mimik) anpassen/neu   | expressions.js   | `EXPRESSIONS`                |
| Shape-Key-Namen zuordnen         | expressions.js   | `MORPHS`                     |
| Fingerposen                      | hands.js         | `HAND_POSES`                 |
| Easing-Kurven                    | motion.js        | `EASE`                       |

## Eigene Animationen aus Blender

1. Pro Animation eine eigene **Action** anlegen und ihr einen **Fake User** geben.
2. Benennen nach `<Kategorie>_<Name>`, z. B. `Begruessung_Winken`. Getrennt wird
   am ersten `_`, ohne `_` landet der Clip unter „Sonstige“.
3. Danach die .blend in `assets/models/miku/model.glb` umwandeln, siehe nächster Abschnitt.
4. Knochen-, Material- und Shape-Key-Namen sowie die Ruhepose nicht verändern.
5. **Rock und Ärmel** sind keine Physik. Während eines Clips gelten sie genau so, wie sie im
   Clip gekeyt sind; ein Durchdringen korrigiert man in Blender. Ohne Clip (Laufen zu einer
   Station) rechnet cloth.js sie nach festen Regeln. **Haare, Pony und Krawatte** sind die
   einzige Physik: Der Viewer rechnet sie live auf die Clip-Pose (damit sie auf Mausblick und
   Laufen reagieren) – nicht von Hand keyen.
6. **Gesicht (Shape Keys) im Clip:** geht, siehe unten „Gesichts-Keys“.

### Modell umwandeln: .blend → model.glb

Der Viewer liest nicht die .blend, sondern `assets/models/miku/model.glb`. Nach jeder Änderung in Blender:

1. **In Blender speichern** (Strg+S). Umgewandelt wird die gespeicherte Datei – Blender darf
   offen bleiben, aber was nicht gespeichert ist, fehlt in der GLB.
2. **PowerShell im Projektordner öffnen** (`SWE_II_PDA`, z. B. in PyCharm unten „Terminal“) und
   eingeben (das Skript liegt in der Toolbar, das Ziel steht nach `--`):

   ```
   & "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" -b frontend\miku\assets\models\miku\AppearanceMikuBlenderV2.blend --python ..\MultifunctionalToolbar\scripts\_a3d\blender\blend_export_glb.py -- frontend\miku\assets\models\miku\model.glb
   ```

   (In der normalen Eingabeaufforderung `cmd` dasselbe ohne das `&` am Anfang.)
   `-b` heißt: Blender startet ohne Fenster, wandelt um und beendet sich wieder.
3. **Warten** – etwa eine Minute. Harmlos und normal sind:
   - am Anfang eine lange Fehlermeldung von `mmd_tools`, endet mit
     `AttributeError: 'module' object has no attribute 'ActionFCurves'` (das alte MMD-Add-on läuft
     unter Blender 5.3 nicht mehr, wird aber nicht gebraucht),
   - viele Zeilen `WARNING: Baking animation because of unsupported constraints`.

   Am Ende muss stehen:

   ```
     Gesichts-Keys in 8 Clip(s): Board_Heranziehen, Board_Schieben, ...
   GLB exportiert: ...\assets\models\miku\model.glb (13.2 MB, 21 Actions)
   ```

   „Gesichts-Keys in … Clip(s)“ nennt alle Clips mit gekeytem Gesicht – fehlt einer, liegen seine
   Keys nicht in der Action (Reiter „A3D“ in Blender zeigt das). Die Zahl der Actions = alle
   Actions mit Fake User. Fehlt ein Clip, hat er keinen Fake User.
   Steht dort `WARNUNG: Action 'default_idle' fehlt`, **nicht weiterarbeiten** – die Ruhelage
   wäre falsch (Arme nicht unten). `default_idle` muss in der .blend bleiben (mit Fake User).
4. **Viewer neu laden** (F5 im Browser bzw. Viewer neu starten).

Die alte `model.glb` wird dabei überschrieben. Zurück zum letzten committeten Stand geht mit
`git checkout -- frontend/miku/assets/models/miku/model.glb`; wer vorher sichern will, kopiert die
Datei einfach weg. Als Ziel kann man auch eine andere Datei angeben (nach `--` am Ende, z. B.
`... blend_export_glb.py -- C:\Temp\test.glb`), um erst mal zu prüfen. Ohne Ziel schreibt das
Skript in den Viewer der Toolbar (`scripts/_a3d/viewer/models/model.glb`), nicht hierher.

**Nicht über Blenders Menü „File → Export → glTF“ exportieren.** Das Skript stellt vorher die
Ruhelage her (alle Knochen auf null, dann `default_idle` Bild 0), setzt alle Shape Keys auf 0 und
sorgt dafür, dass jeder Clip genau seine eigenen Gesichts-Keys bekommt. Über das Menü fehlt das:
Reste des zuletzt abgespielten Clips landen in der Ruhelage, und die Gesichts-Keys fehlen oder
laufen in alle Clips gleichzeitig.

### Gesichts-Keys (Shape Keys) in einem Clip

Shape Keys gehören in **dieselbe Action** wie die Knochen des Clips. In Blender 5 hat eine Action
dafür mehrere *Slots*: einen für die Armature (`OB…_arm`) und einen für die Shape Keys (`KEKey`).

In Blender haben die Shape Keys eine **eigene** Action-Zuweisung, getrennt von der Armature: Stellt
man an der Armature einen anderen Clip ein, bleiben die Shape Keys bei der alten Action, und die
Gesichts-Keys landen im falschen Clip. Das gleicht das Add-on `blender/a3d_gesicht_sync.py` aus:

- Installieren: Bearbeiten → Einstellungen → Add-ons → Pfeil oben rechts → „Von Datenträger
  installieren…“ → `a3d_gesicht_sync.py` → Haken setzen (einmalig, gilt für jede Datei).
- Danach ist es egal, wo man den Clip wechselt: im Action Editor (Armature oder Mesh ausgewählt –
  der Action Editor wechselt sonst nur die Action des ausgewählten Objekts) oder im Shape Key
  Editor. Armature, Mesh und Shape Keys bekommen immer denselben Clip; beim Öffnen gilt die Armature.
  In Blender ohne Fenster (Export, Backen) tut das Add-on nichts.
- Seitenleiste der 3D-Ansicht (Taste N) → Reiter **A3D**: zeigt den Clip und wie viele
  Gesichts-Kurven darin sind. Liegen Gesichts-Keys in einem anderen Clip, holt
  „Gesichts-Keys hierher holen“ sie in den aktuellen Clip (Bildnummern bleiben gleich).

Keyen: Clip an der Armature wählen, Mesh „Appearance Miku“ auswählen, im Shape Key Editor (Dope
Sheet) oder in den Objektdaten → Shape Keys den Wert einstellen und Key setzen (Taste I über dem
Wert). Beim ersten Key legt Blender in der Action den Slot `KEKey` an. Nur den Wert verschieben
reicht nicht: ohne Key überschreibt der Clip ihn beim nächsten Bildwechsel (oder der Wert geht beim
Clip-Wechsel verloren). Bequemer: Auto-Keying (runder Aufnahmeknopf in der Zeitleiste) - dann wird
jede Änderung sofort gekeyt. Beim Clip-Wechsel setzt das Add-on das Gesicht auf 0, danach zeigt es
genau die Keys des neuen Clips; ein Clip ohne Gesichts-Keys hat also ein neutrales Gesicht.

Beim Export (`blend_export_glb.py`) kommt das Gesicht in denselben GLB-Clip wie die Knochen.
Von Hand eingestellte, ungekeyte Shape-Key-Werte werden dabei auf 0 gesetzt, nur Keys zählen.
Neu backen (`bake_to_blend.py --only …`) ersetzt nur die Knochen, die Gesichts-Keys bleiben.

Im Viewer: Der Clip setzt seine Shape Keys, die Live-Mimik (Blinzeln, Lippensync, Stimmung,
Streicheln, Panel) wird damit **verodert**: Wert = `max(Clip, Code)`, nie über 1 (clips.js
`morphWithClip`). Hat der Clip einer Geste ein eigenes Gesicht, entfällt die im Code hinterlegte
Gesten-Mimik (`face` in GESTURES). Die Regler unter „🧪 Shape Keys“ setzen ihren Wert weiterhin fest.
Schließt der Clip die Augen (`X)`, `kind`, `>:)`, `-_-`, `Azusa` - Liste `EYE_CLOSERS` in
expressions.js), blinzelt sie nur noch den Rest (`clipEyeClosedness`), wie bei der Mimik aus dem Code.

Während ein Clip läuft, sind das prozedurale Idle, die lockere Fingerpose und das
Rock-Ausweichen der Hände aus. Der Mausblick wird weiterhin oben drauf gerechnet.

### Idle und Gesten aus Blender

Standardmäßig kommt das Idle aus Blender (`CLIPS.idleFromBlender`, Schalter „🎞 Idle aus
Blender“ im Panel):

- Das Idle sind alle Clips der Kategorie `Idle`. Sie laufen nacheinander in **Namensreihenfolge**,
  jeder einmal, dann der nächste, danach wieder von vorn. Ein einzelner Idle-Clip läuft in
  Schleife. Die Reihenfolge legt man über den Namen fest, z. B. `Idle_1_Ruhig`,
  `Idle_2_Strecken`, `Idle_3_Lebendig`. Einen neuen Ablauf baut man also, indem man in
  Blender eine Action `Idle_…` anlegt; Code muss man dafür nicht ändern.
- Übergänge: Zwischen zwei Idle-Clips blendet der Viewer `CLIPS.idleFade` Sekunden über
  (Standard 0,8 s). Weiche Übergänge entstehen am besten im Clip selbst: Beginnt und endet
  jeder Idle-Clip in derselben neutralen Haltung, ist das Überblenden unsichtbar.
- Live dazu kommen nur der Blick (Maus, Umschauen, Augen), Blinzeln, Mimik, Lippensync und
  die Haarphysik. Deshalb im Idle-Clip den Kopf nicht umherschauen lassen.
- Gesten (`playGesture`, auch `[gesture.…]` im Chat) spielen ihren gebackenen Clip
  (`Geste_*`, `Moderation_*`, `Board_*`), wenn es ihn gibt (`CLIPS.gesturesFromBlender`). Danach
  geht es weiter im Idle. Beim Board schieben/heranziehen rollt das Board bei einem festen Anteil
  der Clipdauer los (`BOARD_MOVE_AT` in room.js: Bild der Berührung / letztes Bild). Wo Miku dafür steht,
ergibt sich aus der Reichweite der Hände im Clip (`BOARD_REACH` in room.js, Meter): Die Hände landen
auf dem Knopf. Greift sie nach einer Änderung in Blender daneben, dort nachstellen. Ausnahmen,
  die im Code bleiben: Gesten beim Laufen (ein Clip würde die Figur anhalten) und das Streicheln.
- Laufen zu einer Station rechnet weiter der Code (Schrittlänge, Fuß-IK, Drehen zum Ziel).
  Nach der Ankunft geht es mit dem Idle aus Blender weiter.

## Viewer-Animationen nach Blender übertragen (bake/)

Idle, Laufen, Sitzen und alle Gesten sind im Viewer gerechnet (idle.js, walk.js, sit.js, gestures.js). Mit
`bake_to_blend.py` landen sie als Actions in `assets/models/miku/AppearanceMikuBlenderV2.blend`, wo man sie
bearbeiten und wieder als GLB exportieren kann. Das Skript liegt in der Toolbar; für diesen Viewer startet man es
über `bake/bake_pda.py` (lenkt es auf `frontend/miku` und die .blend hier, an der Toolbar ändert sich nichts).
Blender vorher speichern und schließen. Im Projektordner:

```
python frontend\miku\bake\bake_pda.py --only Sitzen,Stuhl,Zeigestock --export-glb
```

`--only` backt nur Clips, deren Name eines der Wörter enthält - alle anderen Actions (auch selbst bearbeitete)
bleiben, wie sie sind. `--export-glb` schreibt danach gleich `assets/models/miku/model.glb`.

1. Ein unsichtbarer Edge öffnet `bake/bake.html` (dieselben Skripte wie der Viewer, ohne Renderer),
   rechnet jede Animation mit fester Bildrate und virtueller Uhr durch (deterministisch, `BAKE.seed`)
   und schickt alle Knochen-Transformationen als JSON zurück.
2. Blender (ohne Fenster) schreibt daraus Actions (`blend_import_bake.py`): `Idle_Atmen` (zwei
   Atemzüge mit Wiegen), `Idle_Lebendig` (30 s mit Standbeinwechseln und Eigenheiten), beide
   nahtlose Schleifen ohne Umschauen, `Laufen_Klassisch` / `Laufen_Schritte` (Schleifen), `Geste_*`,
   `Moderation_*`, `Board_*`, `Sitzen_Hinsetzen` / `Sitzen_Idle` (Schleife) / `Sitzen_Aufstehen` und
   `Stuhl_Abstellen` – also schon im Namensschema `<Kategorie>_<Name>` von oben.
   Vorher wird eine Sicherung der .blend nach `%TEMP%\a3d_bake\` kopiert.

Was dabei passiert und zu beachten ist:

- Die Beine werden über die Fuß-IK des Rigs gekeyt (`LegIK.L/R` folgen dem Knöchel), dazu FK auf
  allen Knochen. Die Knie werden vorher zu reinen Scharnieren gemacht (bake.js `hingeFixLeg`),
  weil das Rig dem Knie nur die X-Beugung erlaubt. Nach dem Import prüft das Skript die
  ausgewertete Pose (inkl. IK) gegen den Viewer und meldet die größte Abweichung in mm.
- Rock und Ärmel werden nach den festen Regeln aus cloth.js gekeyt, ohne Physik und ohne
  Nachschwingen. Die Ärmelglocke sitzt fest am Unterarm und folgt der Handdrehung zur Hälfte,
  so bleibt die Hand in der Glocke; liegt sie am Rock, kippt sie höchstens 1,2 cm nach außen.
  Der Rock hängt anteilig nach unten, wenn sich das Becken neigt, und folgt dem Oberschenkel:
  Bewegt sich das Bein auf ein Rockteil zu, dreht das Teil voll mit, sonst nur leicht. Danach
  weicht er Ärmelglocken und Händen nach innen aus, abgewogen gegen die Beine, wo nötig seitlich
  am Bein vorbei; die Beine sind die harte Grenze. Die Ausweichlage ändert sich höchstens mit
  `CLOTH.dodgeSpeed` (vorher sprangen die Seitenteile bis 27° in einem Bild). Die Arme
  bleiben, wo die Animation sie hinlegt.
- Haare und Krawatte werden nicht gekeyt (`BAKE.physics` in bake.js, Standard aus): Der Viewer
  rechnet sie live auf die Clip-Pose; gebackene Haarbewegung käme doppelt dazu. In Blender
  hängen sie darum in Ruhelage. Mimik (Shape Keys) wird nicht aufgezeichnet. Von Hand gesetzte
  Gesichts-Keys einer Action bleiben beim Neu-Backen erhalten (nur die Knochenkurven werden ersetzt).
- Beim Aufzeichnen sind „Idle/Gesten aus Blender“ aus (bake.js), es wird alles im Code gerechnet.
- Keys werden je Knochen ausgedünnt: Alle Kurven eines Knochens haben Keys auf denselben Bildern,
  und zwar nur auf jedem 3. Bild (`--grid`, 10 Keys/s), damit sie in Blender in Spalten liegen.
  Erlaubter Fehler ist der Drehwinkel des Knochens (`--tol-deg`, Standard 0,4°; Finger 1°, Rock
  und Ärmel 0,6°) bzw. 1 mm Position (`--tol-loc`). Reicht das Raster nicht (z. B. wenn ein Fuß
  aufsetzt), kommt genau dort ein Key dazu. `--dense` keyt jedes Bild. Schleifen haben ein
  Schlussbild gleich dem ersten (Vorschau-Bereich 1..N).
- Eigene Änderungen an einer gebackenen Action gehen beim nächsten Lauf verloren (die Action wird
  ersetzt). Entweder umbenennen (Actions ohne die Eigenschaft `a3d_source` werden nicht
  angefasst, mit `--keep-existing` gar keine) oder nur einzelne Clips neu backen: `--only Winken`.
- `--export-glb` exportiert danach gleich `model.glb` (in der Toolbar) (Actions-Modus, nur Deform-Knochen) –
  vorher mit den eigenen Export-Einstellungen vergleichen.

Die bisherige GLB wurde ohne „Use Rest Position Armature“ exportiert: Ihre Ruhelage ist die
Pose, die beim Export in Blender eingestellt war (Arme unten), nicht die A-Pose des Rigs. Das
Skript erkennt beides; die Actions sind immer relativ zur Blender-Ruhepose. Beim Export der GLB
sollte die Einstellung aber gleich bleiben, sonst ändert sich die Ruhepose des Viewers (Idle).
Diese Pose ist fest definiert: alle Knochen auf null, dann `default_idle` Bild 0. Beide Skripte
setzen sie vor dem Export und am Ende neu (`set_export_pose` in blend_export_glb.py). Blender lässt
beim Wechsel der Action ungekeyte Kanäle stehen. Ohne das Zurücksetzen landen Reste des zuletzt
abgespielten Clips in der Ruhelage, etwa gekrümmte Finger und schräge Beine, und der Viewer rechnet
dann alle Bewegungen auf einer falschen Grundhaltung.

### Rock und Ärmel nach eigenen Änderungen neu berechnen (`--kleidung`)

Wer in Blender Arme oder Beine eines Clips ändert, dessen Rock passt nicht mehr dazu: Er wurde zur
alten Bewegung berechnet und sticht dann in Ärmel oder Beine. Das Werkzeug rechnet nur die
Kleidung zur neuen Bewegung neu und lässt alle anderen Keys, wie sie sind:

```
python scripts\_a3d\blender\bake_to_blend.py --kleidung Schieben,Heranziehen
```

1. Exportiert die GLB aus der .blend (damit die eigenen Änderungen drin sind).
2. Ein unsichtbarer Edge spielt die genannten Clips Bild für Bild ab, setzt Rock und Ärmel auf
   Ruhelage und rechnet sie mit den Regeln aus cloth.js neu (bake.js `recordClothFromClip`).
3. Blender ersetzt in diesen Actions nur die Keys der sechs Rockteile und der zwei Ärmel
   (`blend_import_bake.py`, merge). Vorher kommt eine Sicherung nach `%TEMP%\a3d_bake\`.
4. Exportiert die GLB erneut.

- Namen wie bei `--only`: Jeder Clip, dessen Name eines der Wörter enthält.
- `--ohne-aermel` lässt eigene Ärmel-Keys stehen und rechnet nur den Rock.
- Eigene Keys am Rock gehen dabei verloren, dafür ist das Werkzeug da.
- Blender muss vorher gespeichert und geschlossen sein, sonst überschreibt das nächste Speichern
  in Blender das Ergebnis.

### Blender-Datei und Skripte (blender/)

Die .blend ist auf Blender 5.3 ohne mmd_tools ausgelegt; Knochen, Actions und Constraints tragen
englische Namen (z. B. `Arm.L`, `Elbow.L`, `Knee.R`, `LegIK.L`, `Twintail1.L`, `Eyes`).

| Skript | Zweck |
|---|---|
| `bake_to_blend.py` | Viewer-Animationen aufzeichnen und als Actions schreiben (s. oben) |
| `blend_import_bake.py` | läuft in Blender: schreibt die Aufzeichnung, prüft Ruhelage und Pose |
| `blend_export_glb.py` | läuft in Blender: exportiert `model.glb` (Ziel nach `--`) mit den festen Einstellungen |
| `blend_cleanup_rename.py` | einmalig ausgeführt: MMD-Reste entfernt, japanische Namen übersetzt (Tabelle im Skript) |

GLB von Hand neu exportieren: siehe oben „Modell umwandeln: .blend → model.glb“.

Die Texturen sind in die .blend eingepackt („Pack Resources“), die Datei braucht also keinen
externen Texturordner mehr.

## Bewegung: Idle, Gehen, Gesten

Dieser Abschnitt beschreibt das im Code gerechnete Idle und Gehen. Es ist die Quelle der
gebackenen Clips und läuft im Viewer, wenn „Idle/Gesten aus Blender“ aus sind, beim Laufen zu
einer Station und bei „🚶 Laufen (auf der Stelle)“. Damit es nicht starr wirkt:

- **Füße stehen fest (Fuß-IK, walk.js).** Die Beine werden jedes Bild so gestellt, dass die Füße
  an ihrem Platz bleiben – egal, was Becken und Oberkörper tun. Dadurch kann die Figur ihr
  **Gewicht verlagern** (Becken wandert über ein Bein, Hüfte und Schultern kippen gegeneinander,
  das andere Bein steht locker), sich verbeugen (Hüfte geht nach hinten) oder in die Knie federn.
- **Laufanimation:** Standard ist wieder die alte (gleichmäßiger Gangzyklus, `WALK.classic = true`,
  Werte in `WALK.old`). Panel → Animationen → „🚶 Alte Laufanimation: aus“ schaltet auf die neue um:
- **Gehen mit echten Schritten (neue Art).** Ein Fuß bleibt stehen, bis der andere aufsetzt; Ferse setzt auf,
  Fußspitze rollt ab. Die Figur läuft weich an, bremst vor dem Ziel ab und dreht sich mit kleinen
  Schritten statt wie auf einem Drehteller. Armschwung, Gegendrehung der Schultern und das Wippen
  des Beckens ergeben sich aus der Stellung der Füße.
- **Idle:** Atmen (einatmen schneller als ausatmen), Arme pendeln einzeln und hängen dem Oberkörper
  nach, Finger bewegen sich leicht, die Augen springen in kleinen Schritten, bei großen
  Blickwechseln blinzelt sie. Steht die Maus `IDLE.mouseIdle` Sekunden still, schaut sie sich
  wieder selbst um statt auf den Zeiger zu starren.
- **Gesten:** Der ganze Körper macht mit (`g.shift()` legt das Gewicht aufs passende Bein), die
  Schulter hebt sich mit dem Arm, der Blick geht dem Arm voraus, und eine gehaltene Pose steht
  nie ganz still.

- **Trägheit (pose.js, `FOLLOW`):** Oberkörper, Kopf und Arme nehmen ihre Zielhaltung nicht sofort
  ein, sondern folgen ihr wie etwas mit Masse – laufen nach, schwingen minimal über und pendeln
  aus, die Hand später als der Oberarm. `FOLLOW.amount = 0` schaltet das ab (zum Vergleichen),
  `speed`/`damping` je Knochen machen es schwerer oder straffer.
- **Kleine Eigenheiten (idle.js, `FIDGETS`):** alle paar Sekunden tief durchatmen, auf die Zehen
  wippen, die Arme schwingen oder die Schultern lockern (`IDLE.fidgetMin/Max`, `fidgetAmount`).

Während ein Clip läuft oder nach „⏹ Stopp (Ruhepose)“ ist die Fuß-IK aus.

**Technik:** Das Plugin zeigt den Viewer mit Qt WebEngine 5.15 (Chromium 83). Neuere CSS-/JS-Kurzformen
(z. B. `inset`, `replaceChildren`, `replaceAll`) gibt es dort nicht – nach Änderungen im Plugin testen,
nicht nur in einem aktuellen Browser.

**Bildrate:** Der Raum liegt unter dem 3D-Canvas. Was sich dort dauernd bewegt (Wolken, Vorhänge), muss
eine eigene kleine Ebene sein und darf nur per `transform`/`opacity` animiert werden; keine
Daueranimation, kein `mix-blend-mode`, kein `filter` in den großen Zeichnungen – sonst halbiert sich
die Bildrate (siehe Kommentar in room.js).

## Stuhl, Sitzen und Zeigestock (chair.js, sit.js)

Ist eine Weile nichts los – kein Chat, keine Antwort, keine Geste, kein Klick, Fenster sichtbar –, holt Miku
sich einen Stuhl und setzt sich (`CHAIR.idleMinutes`, Standard 3; Panel → „🪑 Stuhl“ → „⏳ Setzt sich nach“).
Der Ablauf ist ein kleiner Zustandsautomat (`chair.state`):

| Zustand | was passiert |
|---|---|
| `fetch` | läuft links aus dem Bild (`CHAIR.exitSx`), kommt mit dem Stuhl zurück und trägt ihn vor sich (Hände an der Sitzkante, `CHAIR.carry`, `CHAIR.grips`) |
| `place` | stellt ihn ab: Clip `Stuhl_Abstellen`; der Stuhl folgt dabei den Händen, bis er auf dem Boden steht (spätestens bei `CHAIR.releaseAt`) |
| `ready` | Stuhl steht hinter ihrem Startplatz, sie geht vor ihn (vorbei an der Vorderkante, zuletzt rückwärts) |
| `down` → `seated` | `Sitzen_Hinsetzen`, danach `Sitzen_Idle` in Schleife – Blick, Blinzeln, Mimik und Lippen laufen live darüber |
| `up` → `ready` | `Sitzen_Aufstehen`, danach wieder das Idle im Stand |

Im Sitzen hat sie die Knie zusammen und die Hände übereinander im Schoß (sit.js: `SIT.feetTogether`,
`SIT.kneesIn`, `SIT.hand…`). Der Rock legt sich auf die Oberschenkel (cloth.js: `CLOTH.drape`), statt mit
ihnen hochzuklappen. Was man flach von vorn unter der Rockkante doch sieht, liegt im Schatten
(toon-shader.js: `UNDER_SKIRT`). Gemeint sind die Wäsche („Shirt2“, „Shirt design2“) und die Haut oberhalb
des Saums. Das berechnet der Viewer beim Laden, die Modelldatei bleibt unverändert. Ändert man an Haltung
oder Rock-Regeln etwas, danach die Sitz-Clips neu backen (`bake_pda.py --only Sitzen,Stuhl --export-glb`).

Sitzend spricht sie und schaut; Mimik geht auch. Braucht eine Antwort mehr (Geste, Station, Board, Clip), steht
sie vorher auf – die Stimme entsteht derweil (actions.js, stations.js, gestures.js: `ensureStanding`). Kurze
Reaktionen des Popups (Nicken bei einer Antwort) lässt sie im Sitzen aus. Der Stuhl bleibt danach stehen; beim
nächsten Mal setzt sie sich gleich. Panel: hinsetzen/aufstehen, „🧹 Stuhl wegräumen“. Von außen: `chairSitDown()`,
`chairStandUp()`, `chairCarryOut()`, `chairPutAway()` (sofort weg, ohne Tragen), `getChairState()`.

**Wegräumen** (`chairCarryOut`, Zustand `putaway`): Sie steht auf, geht an die Seite des Stuhls (vorbei an
seiner Vorderkante), hebt ihn auf (Clip `Stuhl_Aufheben` = Abstellen rückwärts; der Stuhl folgt ihren Händen,
sobald sie zugreift), trägt ihn links hinaus und kommt ohne ihn zurück. Wird sie unterbrochen, bevor sie ihn
anhebt, bleibt er stehen; trägt sie ihn schon, stellt sie ihn ab.
**Gemerkt:** Wo der Stuhl steht, speichert room.js mit dem Raumzustand (`room_state.json`, Feld `chair`) - nach
einem Neustart steht er wieder dort, und sie setzt sich gleich darauf. Die Zöpfe fallen nicht durch Sitz und Lehne und nicht
durch den Boden (physics.js: `PHYSICS.extraColliders`, `PHYSICS.floor`).

**Requisiten in Blender:** In der .blend gibt es `Prop_Stuhl` (der Stuhl aus „Arona room“, auf Mikus Größe
skaliert, Sitzfläche 0,42 m) und `Prop_Zeigestock` (in der linken Hand). Beide haben einen Armature-Modifier mit
einer Vertexgruppe – der Stuhl hängt an `Root`, der Stock an `Wrist.L` –, darum exportiert `blend_export_glb.py`
sie ohne Änderung mit. In Blender sieht man so beim Bearbeiten der Clips, wo der Stuhl steht und wie der Stock in
der Hand liegt. Im Viewer löst chair.js sie vom Modell: Der Stuhl steht frei im Raum, seine Lage in der .blend ist
die Lage beim Sitzen (verschiebt man ihn dort, sitzt sie im Viewer entsprechend weiter vorn oder hinten – dann
auch `Sitzen_*` anpassen). Der Stock hängt an der Hand und ist nur bei der Geste zu sehen. Angelegt wurden die
Requisiten mit `bake/blend_add_props.py` (Stuhl, Zeigestock) und `bake/blend_add_book.py` (Buch) - beide laufen in
Blender (`blender -b Miku.blend --python …`) und ersetzen vorhandene gleichnamige Objekte.

**Zeigestock:** Geste „🪄 Zeigestock“ (`[geste.zeigestock]`, Clip `Moderation_Zeigestock`): Der Stock fährt aus
der linken Hand, sie zeigt damit zum Board (rechts im Bild) und tippt zweimal an. Welche Geste ein Requisit
braucht: `prop` in GESTURE_GROUPS.

**Zeigestock auf eine bestimmte Stelle:** `[geste.zeigestock(wetter)]` (gestures.js: `pointStickAt`, `STICK`).
1. Sie sucht die Stelle im Board-Inhalt (stage.js: `boardTargetRect`), in dieser Reihenfolge:
   - ein Element mit `data-ziel="wetter"` (oder `data-target`),
   - eine `id`,
   - sonst das Wort selbst im Text, und zwar genau das Wort.

   Liegt es außerhalb des sichtbaren Bereichs, scrollt das Board es in die Mitte.
2. Liegt es außer Reichweite (Arm 0,4 m und Stock 0,6 m), geht sie seitlich hin.
3. Die Stockspitze trifft den Bildschirmpunkt der Stelle (Arm per IK, das Handgelenk dreht den Stock aufs Ziel),
   sie tippt zweimal an und geht danach wieder zurück (`STICK.walkBack`).

Steht das Wort nicht auf dem Board, zeigt sie allgemein dorthin. Das geht nur bei Inhalten, in die der Viewer
hineinsehen kann: eigene Ansichten und HTML. Bei Webseiten und Programmfenstern geht es nicht. Das Sprachmodell
bekommt die Form mit Wort nur bei solchen Ansichten angeboten (backend/miku/avatar.py). Vorlagen fürs Board können
Stellen ausdrücklich benennen, z. B. `<div data-ziel="bahn">🚆 Zug 17:05</div>`. Zum Ausprobieren in der Konsole:
`pointStickAt("wetter")`.

**Clips bearbeiten:** `Sitzen_Hinsetzen`, `Sitzen_Idle`, `Sitzen_Aufstehen`, `Stuhl_Abstellen` und
`Moderation_Zeigestock` sind normale Actions in der .blend. Weitere Sitz-Idles: Actions `Sitzen_Idle_…`
(laufen nacheinander wie die Idle-Clips im Stand, clips.js: `CLIPS.sitCategory`). Ohne die Clips (oder mit
„🎞 Gesten aus Blender“ aus) rechnet sit.js bzw. chair.js dieselben Bewegungen im Code – das ist zugleich die
Vorlage, aus der `bake/bake_pda.py` sie neu backen kann (danach gehen eigene Änderungen an diesen Actions verloren).

## Lesen im Sitzen (read.js)

Sitzt sie und ist nichts los, nimmt sie nach `READ.after` Sekunden (zufällig 35–90) ein Buch, liest eine Weile
(`READ.duration`) und blättert dabei um (`READ.pageEvery`). Jede Aktivität legt das Buch weg – ebenso Aufstehen
und Einschlafen (vorher legt sie es weg). Panel → „📖 Lesen“: „Hinsetzen und lesen“ / „Buch weglegen“, „Liest im
Sitzen von selbst“.

- **Requisiten in der .blend:** `Prop_Buch` (aufgeschlagen, hängt an `UpperBody2`; seine Lage dort ist die
  Lesehaltung) und `Prop_Buch_Seite` (die Seite, die umgeblättert wird). Die Mitte, die Achsen, die Griffpunkte
  der Hände (`READ.grip`) und den Buchrücken als Drehachse bestimmt read.js aus der Geometrie - verschiebt, dreht
  oder ersetzt man das Buch in Blender, folgen Hände und Umblättern von selbst.
- **Clip:** `Sitzen_Lesen` (Schleife, ersetzt beim Lesen das Sitz-Idle). Ohne ihn rechnet read.js die Haltung im
  Code. Die Hände setzt der Code zuletzt genau an den Buchrand (auch mit Clip), dazu Umblättern (die Hand an der
  Seite hebt kurz an), Erscheinen des Buchs und den Blick ins Buch (`READ.lookBoost`).

## Müde werden und einschlafen (sleep.js)

Zu den müden Tageszeiten (`SLEEP.times`, Standard nur nachts; room.js: Tageszeit nach Uhrzeit oder Panel)
läuft es so, wenn nichts los ist:

| Ruhe | was passiert |
|---|---|
| ab `SLEEP.yawnAfter` (1,5 min) | die Augen werden schwer (Ausdruck „sleepy“), ab und zu gähnt sie oder streckt sich (`SLEEP.yawnEvery`) |
| ab `CHAIR.idleMinutes` (3 min) | sie holt den Stuhl und setzt sich (wie tagsüber) |
| ab `SLEEP.sleepAfter` (6 min), sitzend | sie nickt ein: Kopf sinkt, einmal hochnicken, dann fallen die Augen zu; im Schlaf langsamer Atem, Kopf zur Seite, „Zzz“ |

Jede Aktivität weckt sie (Chat, Klick, Taste, eine Antwort; chair.js: `noteActivity`): Sie schreckt kurz
hoch, blinzelt und ist wach. Eine Antwort wartet darauf, braucht sie mehr als Sprechen, steht sie danach wie
gewohnt auf. Gähnen und Strecken sind Gesten („😴 Müde“), die auch im Sitzen gehen (`seated: true` in
GESTURE_GROUPS); das Sprachmodell kann sie ebenfalls nutzen (`[geste.gähnen]`). Gähnt sie von selbst, zählt
das nicht als Aktivität.

**Clips in Blender:** `Sitzen_Einschlafen`, `Sitzen_Schlafen` (Schleife über zwei Atemzüge), `Sitzen_Aufwachen`,
dazu `Geste_Gaehnen` und `Geste_Strecken` (im Stand; im Sitzen rechnet der Code die Geste über der
Sitzhaltung). Fehlen die Schlaf-Clips, rechnet sleep.js dieselben Bewegungen im Code (`applySleepPose`) – das
ist auch die Vorlage zum Neu-Backen: `bake_pda.py --only "schlafen,Aufwachen,Strecken,hnen" --export-glb`
(„hnen“ statt „Gähnen“: Umlaute kommen auf der Kommandozeile nicht immer heil an). Augen und „Zzz“ kommen
immer live aus dem Zustand, nicht aus dem Clip.

**Panel → „😴 Müde und schlafen“:** „Hinsetzen und einschlafen“ / „Aufwecken“, „Nachts müde: an/aus“, Zustand.
Von außen: `fallAsleep()`, `ensureAwake()`, `isAsleep()`. Das „Z“ ist `assets/effects/zzz.svg` – frei
bearbeitbar; wie die drei aufsteigen, steht in viewer.css (`#zzz`).

## Leistung: was der Viewer spart

- **Höchstens 60 Bilder pro Sekunde** (`renderStyle.maxFps`, Panel „🎨 Darstellung“ → „🎞 Bildrate“:
  60 / 30 / wie der Bildschirm; gespeichert in `viewer_settings.json`). Ohne Grenze zeichnet ein 144-Hz-Monitor
  144 Bilder pro Sekunde. Gezeichnet wird jedes n-te Bild des Bildschirms, damit der Takt gleichmäßig bleibt
  (144 Hz → 72, 120 Hz → 60, 165 Hz → 55). Die Haarphysik rechnet ohnehin in festen 1/60-s-Schritten.
- **Leere Shape Keys fallen weg** (main.js: `keepShapeKeysIfUsed`): In Blender ist Miku ein Objekt mit 45
  Shape Keys; im glTF trägt sie darum jedes Material-Teil, auch Körper, Haare und Kleidung, wo sie nichts
  bewegen. three.js legte sie trotzdem als Textur und Puffer auf die Grafikkarte (rund 50 MB Grafik- und
  50 MB Arbeitsspeicher). Jetzt bleiben sie nur an Gesicht, Augen, Pupillen und Highlights. Die GLB und die
  .blend bleiben unverändert; Clip-Spuren für die weggefallenen Keys entfallen mit.
- **3D-Raum:** Teile mit demselben Material werden beim Laden zusammengefasst (`room3dMergeStatic`: 312
  Teile → 13 Meshes, 17 statt 316 Zeichenaufrufe pro Bild), und die Schattenkarten entstehen nur neu, wenn
  sich Licht, Lage oder ein Schalter ändern (`room3dShadowsChanged`) – nicht bei jedem Bild fürs Wasser.
  Ein neuer Raum braucht dafür nichts Besonderes. Neue Regler, die Licht oder Schatten ändern, rufen
  `applyRoom3dLight()` bzw. `room3dShadowsChanged()` auf.
- **Im Popup** stoppt alles, sobald es geschlossen ist; in der Darstellung „extern“ wird die Bühne
  entladen (frontend/character.js).

## Der Raum

Der Hintergrund ist ein gezeichnetes Klassenzimmer hinter der Figur. Klicks gehen durch die Figur
hindurch auf den Raum:

| Was | Klick |
|---|---|
| 🪟 Fenster | auf/zu – offen weht Wind: Vorhänge bauschen sich, Haare und Rock bewegen sich |
| 🕐 Uhr | zeigt die echte Zeit; Miku sagt, wie spät es ist |
| 💡 Lichtschalter | Deckenlampen an/aus (abends und nachts von selbst an) |
| 🪴 Pflanze | raschelt; nach dreimal Gießen blüht sie |
| 🟩 Tafel (hinter dem Board) | mit der Maus malen, der Schwamm wischt |
| 📺 Board | türkiser Knopf links: Klick = Miku läuft hin und schiebt es weg (`Board_Schieben`) bzw. holt es zurück (`Board_Heranziehen`); ziehen = Board rollt direkt mit der Maus |

Der Himmel im Fenster folgt der Uhrzeit (Tag / Abend / Nacht, `ROOM.hours`); das Licht auf der
Figur passt sich an (`ROOM.light`). Miku schaut hin, wenn etwas angeklickt wird.

**Zeichnung bearbeiten:** Der Raum besteht aus SVG-Dateien in `assets/room2d/` (z. B. mit Inkscape
bearbeiten), Koordinaten wie ein 1920 × 1080 großes Bild:

| Datei | Inhalt |
|---|---|
| `back.svg` | Wand, Boden, Deckenlampen, Tafel, Blick aus dem Fenster (Himmel, Sonne, Mond, Sterne, Hügel), Lichtschacht |
| `front.svg` | Fenster (Rahmen, Scheiben, Schiebeflügel), Zifferblatt der Uhr, Lichtschalter, Pflanze |
| `cloud.svg` | eine Wolke – zieht dreimal durchs Fenster (Höhe und Größe: `ROOM_ART.clouds` in room.js) |
| `curtain_left.svg`, `curtain_right.svg` | Vorhänge (wiegen sich, bauschen sich bei offenem Fenster) |
| `clock_hands.svg` | Uhrzeiger `#clock-h`, `#clock-m`, `#clock-s`, gedreht um 520/58 |

Bewegte Teile sind eigene Dateien (Bildrate, siehe oben); deren `viewBox` ist zugleich ihre Lage im Raum.
**Erhalten bleiben müssen** die `id`- und `class`-Angaben (Klicks: `class="hot" data-act="…"`, Animationen,
Tageszeit) und die `<title>` (Tooltip). In den Dateien stehen die Farben für den Tag. Was sich mit der
Tageszeit ändert, trägt eine Klasse `stop-…`, `fill-…` oder `stroke-…`; die Farben für Abend und Nacht
stehen in `css/viewer.css` (`#room.tod-evening`, `#room.tod-night`). Färbt man so ein Teil im Editor um,
schreibt der Editor die Farbe meist fest dazu – dann bleibt es zu jeder Tageszeit so.

Panel → „🏫 Raum“: **Miku schiebt das Board weg / holt es zurück** (sie läuft hin, schiebt bzw.
zieht und geht zurück), Board von selbst rollen, Fenster, Licht, Tageszeit, Tafel wischen und ob
sie mit Worten reagiert (`ROOM.talk`). Neuer Inhalt fürs Board holt ein weggerolltes Board zurück
(`ROOM.boardReturnsOnContent`): Miku läuft hin, zieht es heran und geht zurück an ihren Platz; was sie zur
Antwort sagt, spricht sie erst danach (dann stimmen auch die Zeige-Gesten). Tempo in `ROOM.fetch`:
`walk` (Laufen) und `clip` (Board_Heranziehen) als Faktor, 1 = normal; `slide` = Rollzeit in s;
`miku: false` = das Board rollt von allein (sofort, ohne Warten). Der Zustand steht in `room_state.json`.

**Aussehen des Boards:** `assets/board/board.png` (Rahmen, Ständer, Rollen, Knopf, Fläche; transparenter
Hintergrund) lässt sich frei bearbeiten. Dazu gehört die Maske `assets/board/board_mask.png`, gleich groß wie
das Bild – im Bildprogramm als Ebene darüberlegen und deckend malen:

| Farbe in der Maske | bedeutet |
|---|---|
| rot | Bildfläche: Dort erscheint der Inhalt. Es zählt das Rechteck um alles Rote. |
| weiß | liegt **vor** dem Inhalt: Teile des Bilds, die in die Bildfläche ragen (Kunststoff-Ecken, Schwamm …). Stößt ein Teil an den Rand der roten Fläche, verlängert der Viewer es ein paar Pixel darüber hinaus, damit an der Kante nichts durchblitzt. |
| blau | Knopf: Klickfläche, dort greift Miku zum Schieben hin |
| alles andere | zählt nicht – die blasse graue Vorlage des Boards in der Maske dient nur zur Orientierung |

Neues Bild: Maske dazu anpassen (oder neu malen), Zahlen muss man nicht nachmessen. Die Höhe der Bildfläche
folgt dem Seitenverhältnis der roten Fläche, damit nichts verzerrt. Ist das Board leer, sieht man die Fläche
aus dem Bild samt Kritzeleien. Die Zahlen in `STAGE.boardArt` (stage.js) gelten nur, solange die Maske lädt oder
fehlt. Ragt das Board samt Knopf in die Figur (kleine Fenster, die Bühne im Popup ist 3:2), rückt es nach rechts
und wird nötigenfalls kleiner (`STAGE.boardFit`).

Im schmalen Fenster sieht man den Ausschnitt des Raums um die Figur (ohne Board), das schmale
Popup bleibt durchsichtig.

Von außen: `setBoardAside(true/false)`, `pushBoard(true/false)`, `setWindowOpen(…)`, `setLamp(…)`,
`setDaytime("auto"|"day"|"evening"|"night")`, `wipeChalkboard()`, `getRoomState()`,
`lookAtPoint(x, y, sekunden)`.

## 3D-Raum statt des gezeichneten Raums

Liegt ein Raum-Modell in `assets/models/`, ersetzt es den gezeichneten Raum (room3d.js): Die Figur steht
dann wirklich im Modell, dahinter Himmel, als Boden eine Wasserfläche. Ohne Datei bleibt der
gezeichnete Raum.

Der Boden des Modells (`ROOM3D.floor`, bei „Arona room“ `Cube`) ist ausgeblendet, an seiner
Stelle liegt das Wasser. Was vom Raum unter der Oberseite dieses Bodens liegt, wird abgeschnitten
(`ROOM3D.cutBelowFloor`). Sonst schaut zum Beispiel der schräge Tisch, der über die Bruchkante
hängt, unter dem fehlenden Boden hervor. Das Wasser verdeckt außerdem alles, was unter ihm liegt.

1. Modell als **glTF** oder **GLB** besorgen und ablegen – entweder `assets/models/room.glb` oder den
   entpackten Sketchfab-Ordner als `assets/models/room/` (`scene.gltf`, `scene.bin`, `textures/`) bzw.
   `assets/models/room/Arona room.glb`. Weitere Namen: `ROOM3D.files`.
2. Toolbar neu starten. Panel → „🧊 3D-Raum“ zeigt, ob es geladen wurde.
3. Dort mit den Reglern **Größe, Lage, Drehung und Wasserhöhe** einstellen, bis die Figur am
   gewünschten Platz steht (wird in `room_state.json` gespeichert). Die Figur steht immer bei
   x = 0, z = 0; verschoben wird der Raum um sie herum.

Himmel, Wasser (Lichtnetz) und die Färbung des Raums folgen der Tageszeit (`ROOM3D.looks`; nachts
alles in Blau).

**Tische und Stühle** sind kräftiger gefärbt als im Modell (`ROOM3D.furniture.saturation`, 1 = wie im
Modell, 0 = grau). Panel → „🧊 3D-Raum“ → „Tische und Stühle“ → „Farbsättigung“, gespeichert in
`room_state.json` (`furniture3d`). Welche Materialien dazugehören: `ROOM3D.furniture.materials`. Die
Holztextur wird im Shader gesättigt, vor der Färbung der Tageszeit, damit nachts nicht auch das Blau
kräftiger wird.

**Himmel bearbeiten:** Der Himmel kommt aus `assets/sky/day.png`, `evening.png` und `night.png`
(`ROOM3D.skyImages`) und lässt sich mit jedem Bildprogramm ändern oder austauschen. Der Horizont
liegt auf halber Bildhöhe, da die Kamera waagerecht schaut; die untere Hälfte verdeckt das Wasser.
Das Bild wird auf die ganze Fläche gestreckt, das Seitenverhältnis (1600 × 1024) also beibehalten.
Fehlt ein Bild oder steht `skyImages` auf `null`, malt `room3dSkyTexture` den Himmel wie früher
(Farben aus `ROOM3D.looks`, nachts ohne Wolken, `ROOM3D.nightClouds`).

**Licht im Raum** (`ROOM3D.light`, Panel → „🧊 3D-Raum“ → „Licht im Raum“):
- **Umgebung und Hauptlicht:** Umgebungslicht (Himmel/Boden) und ein Hauptlicht mit Schatten,
  je Tageszeit Sonne, Abendsonne oder Mond (Farbe, Stärke, Richtung in `looks`).
- **Schein der Figur:** Nachts dazu ein türkiser Schein, der der Figur folgt, solange sie leuchtet.
- **Schalter und Regler:** „💡 Raum beleuchten“ (aus = flache Texturen wie früher), „🌑 Schatten“,
  „Helligkeit“, „Schein der Figur“. Gespeichert in `room_state.json` (`light3d`).
- **Mondlicht durchs Fenster:** Ein Lichtkegel fällt von draußen durch das Fenster in der Rückwand;
  Rahmen und Sprossen werfen Schatten, sodass das Fensterkreuz auf Wand und Spinden liegt (tagsüber
  als Sonnenfleck, abends warm, nachts kühl wie Vollmond; Farbe und Stärke je Tageszeit in
  `looks[…].beam` / `beamPower`). Panel → „Mondlicht durchs Fenster“: Stärke (0 = aus), Richtung,
  Höhe, Breite des Kegels und weicher Rand; gespeichert mit dem übrigen Licht. Welches Fenster:
  `ROOM3D.light.window` (Namen der Rahmenteile wie in Blender; fehlen sie, gibt es keinen Lichteinfall).
  Der Boden ist Wasser und wird nicht beleuchtet – das Licht zeigt sich auf Wänden, Spinden, Tafel
  und Tischen.
- **Lampen aus dem Modell:** Das Modell bringt eigene Lampen aus Blender mit
  (KHR_lights_punctual, in Watt, viel zu hell). Sie werden beim Laden entfernt.
- **Wasser:** Es bleibt unbeleuchtet, Schatten fallen also nicht aufs Wasser. „Drehung“ dreht den Raum um den Platz der Figur. Das Board lässt
sich weiter verschieben. Das Lichtnetz auf dem Wasser (Stärke, Maschengröße, Tempo) hat eigene Regler
im selben Panel-Abschnitt; von außen `setRoom3dGlint({ power, size, speed })`. Das Muster selbst ist
`assets/effects/water_glint.png` (`ROOM3D.water.glintImage`): eine Graustufen-Kachel, hell = Licht. Sie
muss nahtlos kachelbar bleiben (linker an rechten, oberer an unteren Rand). Fehlt sie, wird das Netz
beim Start gemalt wie früher. Ebenso `assets/effects/ground_shadow.png`, der weiche Schatten unter der
Figur (schwarz, die Deckkraft ist der Schatten; `STAGE.groundShadow`). Uhr, Pflanze, Fenster und Tafel des gezeichneten Raums gibt es im 3D-Raum
nicht. Abschalten: `ROOM3D.enabled = false` in room3d.js.

**Leuchten bei Nacht:** Panel → „🎨 Darstellung“ → „✨ Leuchten nachts“ (Standard an). Bei
Tageszeit Nacht strahlen die türkisen und blauen Stellen selbst, unabhängig vom gedimmten Licht:
Krawatte, Rocksaum, Ärmelkanten, Strumpfränder, Knielichter, Haare und Augen. Haut und Gesicht nie.
Erkannt wird die Farbe in der Textur (Farbton 158–232°). Stärke je Gruppe, Farbton und Tageszeiten
stehen in `GLOW` (toon-shader.js). Wirkt nur mit dem Anime-Shader.

Dazu kommt ein Lichthof (bloom.js): Die Figur wird ein zweites Mal in halber Auflösung gezeichnet,
nur das Leuchtende. Das wird in drei Stufen weichgezeichnet und auf das Bild addiert, auch über
den Raum dahinter. Die Haare tragen nur wenig dazu bei (`GLOW.bloom`), sonst überstrahlt ihr
Schein die ganze Figur. Das Türkis der Haartextur ist blasser als das der Kleidung, darum
wird die Leuchtfarbe der Haare gesättigt (`GLOW.saturation`, Haare 1.6) – sonst wirken die Haare
nachts weißlich neben Krawatte und Säumen. Regler „🌟 Lichthof (nachts)“ (0 = aus, kostet dann nichts) und
„💡 Helligkeit Figur“ stehen im selben Abschnitt. Beide und der Schalter werden in
`viewer_settings.json` gespeichert (`display`, zusammen mit der Stimme).

Gedacht für „Arona room“ von C4_62195 (Sketchfab, CC BY 4.0 – Urheber nennen, wenn du es
weitergibst). Die Modelldatei liegt nicht im Repository.

## Augen-Ebenen (Tiefen-Vorlauf)

Augenweiß/Lidstrich, Pupillen und Highlights sind halbtransparent. Damit ein
Shape Key, der das Lid davorschiebt (z. B. `X)`, `-_-`), die Augen wirklich
verdeckt, schreibt je ein unsichtbarer Zwilling vorher die Tiefe
(`addDepthPrepass` in toon-shader.js). Schalter im Panel: „Augen verdecken (Tiefe)“.
Flackert etwas an den Augenrändern, `DEPTH_PREPASS_OFFSET` erhöhen.

## Stimme (lokaler Miku-TTS)

`speak(text)` spricht mit Mikus Stimme, sobald der TTS-Dienst eingerichtet ist
(`scripts/_a3d/tts/setup_tts.bat`, Anleitung dort im README). Panel → „🔊 Stimme“:
an/aus, **Lautstärke 0–150 %** (unabhängig von Windows, wird gespeichert),
„▶ Probe“ und der Status des Dienstes. Lange Texte werden in Sätze geteilt:
Satz 1 läuft schon, während Satz 2 erzeugt wird. Die Mundöffnung folgt der
Lautstärke des Audios, die Mundformen kommen weiter aus dem Text. Ohne Dienst
(oder ohne Internet für Edge-TTS) bewegt sich wie bisher nur der Mund.
Von außen: `setVoiceVolume(0..1.5)`, `setVoiceEnabled(true/false)`, `getVoiceStatus()`.

## KI-Assistent (Ollama, MCP, Spracheingabe)

Mit eingerichtetem KI-Dienst (`scripts/_a3d/ai/setup_ai.bat`, Anleitung im README dort)
antwortet die Figur auf Chat-Nachrichten: lokales Sprachmodell aus Ollama, Werkzeuge von
MCP-Servern, Antwort wird gesprochen und ihre `[aktionen]` ausgeführt. **🎤** neben dem
Eingabefeld = sprechen statt tippen (Whisper), Esc bricht ab. **💭** daneben schaltet den
Denkmodus an/aus (gründlicher, aber langsamer). Die KI kann im Internet suchen (MCP-Server `web`). Panel → „🤖 KI-Assistent“:
an/aus, Modell, Ergebnisse aufs Board, neues Gespräch. Ohne Dienst oder mit „KI antwortet:
aus“ spricht die Figur wie bisher, was man tippt. Ist die Miku-Stimme nicht eingerichtet
oder offline, spricht Piper aus dem KI-Dienst. Die Stimme (Miku Englisch/Japanisch/Deutsch,
Piper) wählt man im Panel unter „🔊 Stimme“ (`TTS_VOICES` im Plugin).
Von außen: `askAssistant(text)`, `resetAssistant()`, `getAssistantStatus()`.
Nachrichten ohne Nutzereingabe (Toolbar-`push`, z. B. Erinnerung oder Briefing vom
KI-Dienst) kommen über `PluginWidget.on_push` → `receivePush({text, view})` an: Miku sagt
sie, sobald Figur und Stimme geladen sind.

## Streicheln

Mit der Maus 2–3 Mal über den Kopf hin und her fahren (ohne Klick): Die Augen
gehen zu (`X)`), sie lächelt leicht, neigt den Kopf in die Streichelrichtung
und zieht die Schultern minimal hoch. Etwa 1 s nach der letzten Bewegung hört
es auf. Panel → „🤸 Gesten“: Knopf „🤗 Streicheln“ und Schalter „🖐 Streicheln
mit der Maus“. Von außen: `petHead(sekunden)`. Empfindlichkeit, Trefferbereich
und Stärke der Bewegung: `PET` in pet.js.

## Stationen (Präsentation)

Panel → „📍 Stationen“: Klick auf eine Station und die Figur läuft hin (dreht
sich erst in Laufrichtung, am Ziel in die eingestellte Blickrichtung).
Fest eingebaut: Start, Board links/Mitte/rechts (nur im breiten Layout).
„＋ Station an Mausposition“ legt eigene Punkte an (Countdown wie bei der
Blickmitte, nur die waagerechte Position zählt); der Knopf daneben wechselt die
Blickrichtung am Ziel (👀 Publikum / ↗ rechts / ↖ links), ✕ löscht.
Gespeichert in `_a3d/viewer/stations.json`, getrennt nach breitem und schmalem Layout.
Positionen sind Anteile der Fensterbreite, passen also auch nach „⇔ Breit“.

Für Abläufe aus Python oder vom Board:

```js
await walkTo("Board links");
showOnBoard("board/folie1.html");
playGesture("👉 Nach rechts zeigen");
speak("Hier sehen Sie die Zahlen aus dem dritten Quartal.");
await walkTo({ sx: 0.6, face: "left" });   // beliebiger Punkt
await goHome();
```

Tempo: `WALK.stride` / `WALK.cadence` in walk.js. Feste Stationen anpassen:
`STATIONS_DEFAULT` in stations.js (`board: 0..1` = Anteil der Board-Breite,
`offset` = Versatz als Anteil der Fensterbreite, `face` = Blickrichtung).

## Aktionen im Chat: `[kategorie.funktion]`

Aktionen in eckigen Klammern werden **nicht angezeigt und nicht gesprochen**,
sondern ausgeführt – der Reihe nach, zusammen mit dem Text dazwischen:

```
[geste.winken] Hallo, ich bin Miku! [station.Board Mitte] Hier seht ihr die Zahlen. [mimik.fröhlich] Super, oder?
```

Chat zeigt „Hallo, ich bin Miku! Hier seht ihr die Zahlen. Super, oder?“. Ablauf:
winken + ersten Satz sprechen → zum Board laufen (wartet bis angekommen) →
zweiten Satz sprechen → fröhlich schauen + letzten Satz sprechen.
Eine neue Nachricht bricht den laufenden Ablauf ab.

### Lippensync aus der Stimme (formants.js)

Ohne Stimme kommen die Mundformen aus dem Text (face.js: Buchstaben → Laute, auf die Dauer gestreckt).
Mit Stimme hört der Viewer zu: Aus dem Spektrum des Tons (AnalyserNode in voice.js) liest formants.js
die beiden Formanten F1 und F2 ab (LPC-Hüllkurve) und ordnet sie a/e/i/o/u zu. F1 sagt, wie weit der Mund
offen ist, F2, ob die Lippen breit oder gerundet sind. Die Mundform folgt dann dem, was man hört
(`FORMANTS.mix`, je nach Sicherheit), die Öffnung der Lautstärke. Zischlaute (s, z, sch) zeigen die Zähne.
So treffen die Lippen die Silben, auch wenn die Stimme schneller oder langsamer spricht als geschätzt.
Japanischer Text hat keine Lautregeln, der Mund ging dort früher nur auf und zu; jetzt formt er die Vokale.

- **Sprecher-Anpassung:** Die Analyse merkt sich, wie hoch die Formanten der gerade sprechenden
  Stimme liegen (Miku etwa 20–25 % über einer erwachsenen Frauenstimme), und verschiebt die Vokale
  entsprechend (`FORMANTS.adapt`, höchstens ±0,3 Oktaven). Nach ein, zwei Sätzen passt es.
- **Grenzen:** Ab etwa 380 Hz Grundton (sehr hoch gesungen) misst die LPC die Formanten unsicher. Dann
  entscheidet wieder der Text. Das japanische u ist ungerundet und sieht deshalb eher aus wie ein e.
- **Nachsehen:** Beim Sprechen in der Konsole `voiceVowelInfo()` aufrufen; das zeigt F1, F2, Vokal und Sicherheit.
- **Abschalten:** Panel → „🔊 Stimme“ → „Mundform aus der Stimme“, oder `FORMANTS.enabled = false`.
- **Test:** `tests/miku/formants_check.js` erzeugt Vokale (Quelle-Filter-Modell, normale und hohe
  Stimme) und prüft die Erkennung; läuft in `test_miku.py`, wenn Node installiert ist.

Mit Stimme werden alle Sätze gleich zu Beginn angefordert (`prepareSpeech` in voice.js, zwei
gleichzeitig). Gesten, Mimik, Stimmung, Clips und Board-Aktionen vor einem Textstück starten erst,
wenn dessen Ton fertig ist – genau mit dem ersten Wort. `[station.…]` und `[pause.…]` laufen sofort
und werden abgewartet; der Ton entsteht währenddessen schon.

Schreibweise: `[kategorie.funktion]`, mit Wert `[kategorie.funktion(wert)]`.

| Kategorie | Beispiele | Wirkung |
|---|---|---|
| `geste` | `[geste.winken]`, `[geste.rechts zeigen]`, `[geste.streicheln]` | Geste; Teilwörter des Namens aus dem Panel reichen |
| `station` | `[station.Board Mitte]`, `[station.Start]` | hinlaufen, wartet bis angekommen |
| `mimik` | `[mimik.fröhlich]`, `[mimik.überrascht(4)]` | kurzer Ausdruck, optional Sekunden |
| `stimmung` | `[stimmung.lächeln]`, `[stimmung.neutral]` | Grundstimmung, bleibt |
| `clip` | `[clip.Tanz_Drehen]` | Blender-Animation |
| `board` | `[board.zeige(board/folie2.html)]`, `[board.zeige(<h1>Hi</h1>)]`, `[board.leeren]` | Board-Inhalt |
| `board` | `[board.weg]`, `[board.her]` | Miku schiebt das Board zur Seite / holt es zurück |
| `raum` | `[raum.fenster auf]`, `[raum.licht aus]`, `[raum.nacht]`, `[raum.auto]`, `[raum.tafel wischen]` | Fenster, Licht, Tageszeit, Tafel |
| `pause` | `[pause.1.5]` | warten (Sekunden) |
| `bewegung` | `[bewegung.idle]`, `[bewegung.laufen]`, `[bewegung.stopp]` | Grundbewegung |

- Groß/Klein ist egal, `_` und Leerzeichen sind gleich (`[station.board_mitte]`).
- Nur Klammern mit einer dieser Kategorien sind Aktionen. `[1]` oder
  `[siehe oben]` bleiben normaler Text – auch ein Tippfehler wie
  `[gest.winken]` erscheint im Chat, damit man ihn sieht.
- Geste und Mimik verwechselt (`[expression.explain]`, `[gesture.happy]`): wird in der
  anderen Kategorie gesucht und dort ausgeführt; die geschriebene Kategorie hat Vorrang.
- Bekannte Kategorie, aber unbekannte Funktion (`[geste.tanzen]`): wird
  ausgeblendet und übersprungen, Warnung in der Konsole (F12).
- Mimik: deutsche Namen wie oben oder die Schlüssel aus `EXPRESSIONS` in
  expressions.js; weitere deutsche Wörter in `EXPRESSION_ALIASES` (actions.js).
- Englische Kategorienamen gehen auch (`gesture`, `walk`, `expression`, …),
  siehe `ACTION_CATEGORIES`.

Von außen, z. B. aus Python per `runJavaScript` oder für eine spätere KI-Antwort:

```js
assistantMessage("[geste.nicken] Gern! [station.Board rechts] Da ist es.");  // als „Miku“ in den Chat + ausführen
runActions("[geste.verbeugen] Danke!");                                     // nur ausführen
stripActions("Text [geste.winken]");                                        // -> "Text"
```

Der Absendername steht in `ACTIONS.assistantName` (actions.js).

### Was das Sprachmodell über die Aktionen erfährt (PDA)

Im PDA schickt der Viewer, was die Figur kann und wo sie steht (`avatarAbilities` / `avatarScene` in
assistant.js; pda.js meldet jede Änderung), und `backend/miku/avatar.py` macht daraus den Teil der
Systemanweisung, mit dem das Modell die Aktionen schreibt:

- **Gesten über den Text verteilt:** direkt vor den Satz, zu dem sie passen; etwa eine Aktion pro ein
  bis zwei Sätze, höchstens sechs, dieselbe Geste nie zweimal hintereinander.
- **Wofür eine Geste passt:** `GESTURE_HINTS` in gestures.js (neue Geste: dort eine Zeile dazu).
- **Szene:** Ansicht (Bühne / schmal / Begleiter), Station, ob das Board da oder weggerollt ist, was
  darauf ist und auf welcher Seite es von Miku aus liegt. Daraus folgt die Zeige-Geste zum Board
  (`[geste.nach rechts zeigen]` vom Startplatz aus); für die festen Stationen steht im Prompt, wie das
  Board nach dem Hinlaufen liegt (`STATION_BOARD` in avatar.py). Zeige-Gesten gelten aus Sicht des
  Zuschauers („rechts“ = rechte Bildschirmseite).

## Panel

Jede Überschrift im Panel ist ein Klapp-Abschnitt (▾ offen / ▸ zu), die
Clip-Kategorien sind Unterabschnitte von „🎞 Clips“. Welche Abschnitte offen
sind, merkt sich das Plugin in `_a3d/viewer/panel_state.json`. Standardmäßig offen:
Helligkeit, Darstellung, Blick, Animationen (`PANEL_OPEN_BY_DEFAULT` in panel.js).

„🧪 Shape Keys“ zeigt jeden Shape Key des Modells als Schieberegler (wie in
Blender). Ein Wert > 0 überschreibt Mimik, Lippensync und Blinzeln für diesen
Shape Key; „↺ Alle freigeben“ gibt alle wieder frei. Oben steht, ob der
Viewer mit WebGL 2 läuft (alle Shape Keys gleichzeitig) oder WebGL 1 (max. 8).

## Blickmitte kalibrieren

Panel → „👀 Blick“ (direkt unter „Darstellung“). Popup und Fenster haben
getrennte Kalibrierungen (das Plugin öffnet den Viewer mit `?mode=popup` bzw.
`?mode=window`), jeweils für das schmale und das breite Layout. Kalibriert wird
das gerade aktive Layout – im Popup also erst mit „⇔ Breit“ verbreitern, um
das breite Layout einzustellen.

Nach dem Klick die Maus innerhalb von 3 Sekunden dorthin bewegen, wo die
Figur geradeaus schauen soll (auch außerhalb des Fensters). Klick im Fenster
übernimmt sofort, Esc bricht ab, ↺ setzt auf den Standard (`STAGE.lookCenter`).

- Gespeichert als Anteil der Fenstergröße (wandert mit dem Fenster mit).
- Läuft die Figur zu einer Station, wandert die Blickmitte mit ihr mit
  (`STAGE.lookFollowsFigure`). Kalibriert wird immer relativ zum Startplatz,
  auch wenn sie gerade woanders steht.
- Dateien: `look_calibration_popup.json` / `look_calibration_window.json` in
  `_a3d/viewer/`, geschrieben über den Server des Plugins (`do_POST`). localStorage
  allein reicht nicht, weil der Server bei jedem Start einen neuen Port bekommt.

## Eigenes Hintergrundbild statt des Raums

1. PNG nach `assets/backgrounds/` legen und `STAGE.background` in stage.js darauf setzen (z. B. das alte
   `"assets/backgrounds/stage_background.png"`). `null` = der gezeichnete Raum.
2. Die weiße Board-Fläche im Bild in Pixeln ausmessen (z. B. in Paint) und als
   Anteil der Bildgröße eintragen: `left = x / Bildbreite`, `top = y / Bildhöhe`,
   `width = Breite / Bildbreite`, `height = Höhe / Bildhöhe`.
3. Zum Prüfen im Panel „🎥 Kamera frei (Debug)“ einschalten – die Board-Fläche
   wird dann gestrichelt umrandet.

Mit eigenem Bild gibt es nichts zum Anklicken und das Board lässt sich nicht verschieben (es ist
Teil des Bilds). `STAGE.narrow.background` setzt ein eigenes Bild nur fürs schmale Layout.

## Wichtig

- Die Skripte sind normale `<script>`-Dateien und teilen sich ihre Variablen.
  Die **Reihenfolge in viewer.html** muss erhalten bleiben (z. B. braucht
  `idle.js` die Funktion `dir()` aus `pose.js`, `main.js` startet alles am Ende).
- Eine neue Datei bindest du vor `main.js` in viewer.html ein.
- Von außen (z. B. aus Python per `runJavaScript`) nutzbar:
  `speak(text)`, `stopSpeaking()`, `isSpeaking()`, `playGesture(name)`,
  `walkTo(stationOderPunkt)`, `goHome()`, `getStations()`, `addStation(name, sx, face)`,
  `playAnimation(name)` ("🌿 Natürliches Idle", "🚶 Laufen (auf der Stelle)" oder ein Clipname), `stopAnimation()`,
  `playClip(name, { loop: true/false })`, `stopClip()`, `getClipCategories()`,
  `setLookCenter(x, y)` (Blickmittelpunkt in Fenster-px, `null` = zurück auf `STAGE.lookCenter`),
  `getLookCalibration()`, `setLookCalibration(objOderJson)`, `resetLookCalibration("wide"|"narrow"|"all")`,
  `setScreenInfo(fensterX, fensterY, bildschirmX, bildschirmY, breite, höhe)` (schickt das Plugin), `showOnBoard(urlOderHtml)`, `clearBoard()`,
  `setExpression(name, stärke, sekunden)`, `setMood(name, stärke)`.
- Blickverfolgung: Das Plugin schickt die Mausposition ~30x/s per
  `setExternalMouse(x, y)` an den Viewer. So folgt der Kopf auch über dem
  Board-iframe und außerhalb des Fensters (ganzer Bildschirm). Im normalen
  Browser ohne Plugin folgt er nur innerhalb der Seite.
