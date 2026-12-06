/* stage.js - Bühne: Lage von Raum und Smartboard, Board-Inhalt, Kamera-
   Ausschnitt (Figur links), Mausblick, Panel ein/aus, Debug-Kamera.
   Den Raum selbst (Fenster, Uhr, Tafel, rollbares Board) zeichnet room.js.
   Teil des 3D-Assistenten (siehe viewer.html für die Ladereihenfolge).
   Alle Dateien sind klassische Skripte und teilen sich den globalen Bereich. */

/* =========================================================================
   Einstellungen
   ========================================================================= */
const STAGE = {
  // ---- Breites Layout (Popup breit / Hauptfenster): Figur links, Board rechts ----
  // Hintergrund: null = der gezeichnete Raum aus room.js (Klassenzimmer, rollbares Board).
  // Oder ein eigenes Bild (PNG/JPG, z. B. "assets/stage_background.png") - dann gibt es
  // keinen Raum zum Anklicken und das Board bleibt, wo es im Bild gemalt ist.
  // Raum/Bild werden fensterfüllend skaliert; abgeschnitten wird auf der Seite von
  // "align" gegenüber (rechts bleibt sichtbar).
  background: null,

  align: "right",                       // "right" | "center" | "left"
  // Bildfläche des Smartboards als Anteil von Breite/Höhe des Raums (0..1).
  // Bei eigenem Bild: Pixel-Ecke / Bildgröße, z. B. left = 800 / 1920.
  board: { left: 0.3067, top: 0.1389, width: 0.6313, height: 0.5648 },

  // ---- Schmales Layout: kein Board, Figur mittig ----
  // Umgeschaltet wird, sobald das Fenster schmaler ist als narrowBelowAspect
  // (Breite / Höhe). Im Fenster sieht man den Ausschnitt des Raums um die Figur,
  // das schmale Popup ist durchsichtig (nur Figur und Chat).
  narrowBelowAspect: 1.0,
  narrow: {
    background: null,                   // eigenes Bild nur fürs schmale Layout (sonst: der Raum)
    character: { screenX: 0.5, viewHeight: 2.0, targetY: 0.88 }
  },

  boardStart: "board/start.html",       // Anfangsinhalt des Boards (leer = nichts)
  // Chat sitzt im Streifen unter dem Board (Abstände in Pixeln)
  // minLeft: Chat beginnt frühestens hier (Anteil der Fensterbreite), damit er
  // nicht unter der Figur liegt, auch wenn das Board weiter links anfängt.
  chat: { gap: 10, bottom: 12, side: 8, minHeight: 70, minLeft: 0.36,
          expandedTop: 0.08 },  // aufgeklappt im schmalen Layout: Oberkante (Anteil der Höhe)
  // Wo die Figur im Fenster steht und wie groß sie wirkt
  character: {
    screenX: 0.20,      // horizontale Position (0 = linker Rand, 1 = rechter Rand)
    viewHeight: 2.0,    // sichtbare Höhe in Metern (größer = Figur kleiner)
    targetY: 0.88,      // Höhe des Bildmittelpunkts in Metern
    fov: 30             // Brennweite (kleiner = weniger Verzerrung)
  },
  // Mausblick: Wo muss die Maus stehen, damit die Figur geradeaus schaut?
  //   "screen" = Mitte des Bildschirms, auf dem das Fenster liegt
  //   "window" = Mitte des Fensters
  //   { x, y } = Anteil der Fensterbreite/-höhe (0.5 = Mitte); null bei einer
  //              Achse = Augenhöhe der Figur, z. B. { x: 0.5, y: null }
  // Gilt nur, solange das Layout nicht im Panel kalibriert ist (👀 Blick).
  // Setzt das Plugin den Punkt per setLookCenter(x, y), hat das Vorrang.
  lookCenter: "screen",
  // Blickmitte wandert mit der Figur mit, wenn sie zu einer Station läuft
  // (die Kalibrierung gilt dann relativ zur Figur, nicht fest im Fenster).
  lookFollowsFigure: true,
  // wie stark der Kopf dem Abstand Maus <-> Mittelpunkt folgt
  lookYawScale: 0.55,
  lookLimits: { yaw: 0.7, up: 0.25, down: 0.18 },
  // Wie stark der Kopf nach oben/unten folgt, wenn die Maus über/unter den
  // Augen ist (Maus auf Augenhöhe = geradeaus). Klein halten, sonst wirkt
  // der Blick schnell "zu tief", weil Chat und Board unterhalb liegen.
  lookPitchScale: 0.22,
  groundShadow: { radius: 0.32, opacity: 0.35 }   // weicher Schatten unter den Füßen
};

const stageState = {
  debugCamera: false,     // Kamera mit der Maus drehen/zoomen (nur zum Testen)
  panelVisible: false,
  narrow: false,          // aktuelles Layout
  framing: null           // aktueller (weich nachgeführter) Kamera-Ausschnitt
};

/* =========================================================================
   Raum/Hintergrund + Board-Fläche
   ========================================================================= */
const ROOM_SIZE = { width: 1920, height: 1080 };   // Maße des gezeichneten Raums (room.js)
const stageEl = document.getElementById("stage");
const panelEl = document.getElementById("anim-panel");
const stageImg = document.getElementById("stage-bg");
const narrowImg = document.getElementById("stage-narrow-bg");
// Im Popup ohne Raum im schmalen Layout (viewer.css) - dort ist das Popup durchsichtig (POPUP_TRANSPARENT)
// Begleiter im PDA (pda.js): ebenso nur die Figur, ohne Raum
document.body.classList.toggle("view-popup",
  ["popup", "companion"].includes((new URLSearchParams(location.search).get("mode") || "").toLowerCase()));
const boardEl = document.getElementById("board");
const boardUnitEl = document.getElementById("board-unit");   // Board samt Rahmen und Ständer
const boardFrame = document.getElementById("board-frame");

/** Layout wählen: schmales Fenster -> eigenes Bild ohne Board, Figur mittig. */
function updateLayoutMode() {
  stageState.narrow = window.innerWidth / window.innerHeight < STAGE.narrowBelowAspect;
  document.body.classList.toggle("layout-narrow", stageState.narrow);
}
updateLayoutMode();   // sofort, damit die Figur nicht erst von der falschen Seite hereingleitet

function layoutStage() {
  const iw = STAGE.background ? stageImg.naturalWidth : ROOM_SIZE.width;
  const ih = STAGE.background ? stageImg.naturalHeight : ROOM_SIZE.height;
  const W = window.innerWidth, H = window.innerHeight;
  updateLayoutMode();
  let sw = W, sh = H, left = 0;
  if (iw && ih) {                       // (Bild noch nicht geladen/fehlt: Bühne = Fenster)
    const s = Math.max(W / iw, H / ih);  // "cover": Fenster immer voll
    sw = iw * s; sh = ih * s;
    left = STAGE.align === "right" ? W - sw : STAGE.align === "left" ? 0 : (W - sw) / 2;
    // Schmal: Der Ausschnitt des Raums, in dem die Figur steht, kommt in die Fenstermitte
    if (stageState.narrow && !STAGE.background) left = clamp(W / 2 - STAGE.character.screenX * sw, W - sw, 0);
  }
  Object.assign(stageEl.style, {
    left: left + "px", top: (H - sh) / 2 + "px", width: sw + "px", height: sh + "px",
    fontSize: sw / 100 + "px"           // 1em = 1 % der Raumbreite (Maße in viewer.css)
  });
  const b = STAGE.board;
  Object.assign(boardUnitEl.style, {
    left: b.left * 100 + "%", top: b.top * 100 + "%",
    width: b.width * 100 + "%", height: b.height * 100 + "%"
  });
  // Ständer reicht vom Board bis zum Boden des Raums
  const floor = typeof ROOM !== "undefined" ? ROOM.floorY : 0.87;
  boardUnitEl.style.setProperty("--leg", Math.max(0, (floor - b.top - b.height) * sh / (sw / 100)).toFixed(2) + "em");
  layoutChatAndPanel();
}

/** Lage des Boards an seinem Platz (Fenster-px) - auch wenn es gerade zur Seite gerollt ist.
    Danach richten sich Chat, Stationen und das Plugin auf dem Board. */
function boardHomeRect() {
  const s = stageEl.getBoundingClientRect(), b = STAGE.board;
  const left = s.left + b.left * s.width, top = s.top + b.top * s.height;
  const width = b.width * s.width, height = b.height * s.height;
  return { left, top, width, height, right: left + width, bottom: top + height };
}
/** Board gerade zur Seite gerollt? (room.js) */
function boardIsAside() { return typeof room !== "undefined" && room.boardAside; }

/** Chat genau unter das Board setzen und die Leiste darüber enden lassen,
    damit sich Chat, Board und Gesten-Leiste nie überlappen. */
function layoutChatAndPanel() {
  const chat = document.getElementById("chat-container");
  const c = STAGE.chat, W = window.innerWidth, H = window.innerHeight;
  // Schmales Layout: kein Board -> Chat unten über die ganze Breite, max. ~32 % Höhe
  const r = stageState.narrow
    ? { left: 0, right: W, bottom: H * 0.68 - c.gap }
    : boardHomeRect();
  const left = Math.max(c.side, r.left, stageState.narrow ? 0 : W * c.minLeft);
  const right = Math.min(W - c.side, r.right);
  const free = H - r.bottom - c.gap - c.bottom;          // Platz unter dem Board
  const collapsed = Math.max(c.minHeight, free);
  // Aufgeklappt: feste Höhe bis zur Oberkante des Boards (schmal: fast bis oben)
  const top = stageState.narrow ? H * c.expandedTop : boardHomeRect().top;
  const height = chatExpanded ? Math.max(collapsed, H - c.bottom - top) : collapsed;
  Object.assign(chat.style, {
    left: left + "px", right: "auto", width: Math.max(160, right - left) + "px",
    bottom: c.bottom + "px", maxHeight: height + "px", height: chatExpanded ? height + "px" : ""
  });
  // Seitenleiste endet über dem (eingeklappten) Chat-Bereich
  const panelTop = panelEl.getBoundingClientRect().top || H * 0.07;
  const chatTop = H - c.bottom - collapsed;
  panelEl.style.maxHeight = Math.max(150, chatTop - c.gap - panelTop) + "px";
}

/* Chat auf-/zuklappen (▲/▼ in der Chatzeile) */
var chatExpanded = false;   // var: layoutChatAndPanel() kann schon vorher laufen
const chatExpandButton = document.getElementById("chat-expand");
function setChatExpanded(on) {
  chatExpanded = !!on;
  chatExpandButton.textContent = chatExpanded ? "▼" : "▲";
  chatExpandButton.title = chatExpanded ? "Chat einklappen" : "Chat aufklappen (ganzer Verlauf)";
  document.getElementById("chat-container").classList.toggle("expanded", chatExpanded);
  layoutChatAndPanel();
  const messages = document.getElementById("chat-messages");
  messages.scrollTop = messages.scrollHeight;          // neueste Nachricht bleibt sichtbar
}
chatExpandButton.addEventListener("click", () => setChatExpanded(!chatExpanded));

stageImg.addEventListener("load", layoutStage);
stageImg.addEventListener("error", () => {
  console.warn("Hintergrundbild nicht gefunden: " + STAGE.background);
  stageImg.style.display = "none";
  layoutStage();
});
if (STAGE.background) stageImg.src = STAGE.background;
narrowImg.addEventListener("error", () => {
  console.warn("Hintergrundbild (schmal) nicht gefunden: " + STAGE.narrow.background);
  narrowImg.style.display = "none";
});
document.body.classList.toggle("narrow-image", !!STAGE.narrow.background);
if (STAGE.narrow.background) narrowImg.src = STAGE.narrow.background;
window.addEventListener("resize", layoutStage);

/** Inhalt aufs Board bringen: URL/Dateipfad (iframe) oder HTML-Text (ganzes Dokument, z. B. vom
    KI-Dienst mit Jinja gerendert, oder ein Schnipsel). HTML-Text läuft in einer Sandbox ohne
    Skripte - er kann von Dritten stammen (Werkzeug-Ergebnisse) und soll nicht an die Viewer-Seite.
    keepPlugin: Liegt ein Plugin auf dem Board, bleibt es; der Inhalt kommt danach (nach ✕). */
function showOnBoard(content, keepPlugin) {
  content = String(content || "");
  if (keepPlugin && boardPlugin.active) { boardPlugin.behind = content; return; }
  boardPlugin.active = false;                // neuer Inhalt löst ein Plugin auf dem Board ab
  // Zur Seite gerolltes Board kommt zurück, wenn es etwas zu zeigen gibt (room.js)
  if (content && content !== boardContent && boardIsAside() && ROOM.boardReturnsOnContent) setBoardAside(false);
  boardContent = content;
  const looksLikeUrl = /^(https?:|file:|\.{0,2}\/)|\.html?(\?|#|$)/i.test(content.trim());
  boardEl.classList.toggle("empty", !content);
  if (!content) { boardFrame.removeAttribute("srcdoc"); boardFrame.src = "about:blank"; return; }
  if (looksLikeUrl) {
    boardFrame.removeAttribute("srcdoc");
    boardFrame.removeAttribute("sandbox");
    boardFrame.src = content.trim();
  } else {
    // Sandbox OHNE Skripte (vor srcdoc setzen: gilt ab dieser Navigation). "allow-same-origin" lässt
    // den Inhalt nichts ausführen, erlaubt aber dem Viewer, von außen hineinzuschauen - so bekommt
    // die KI mit, was auf dem Board angetippt oder eingegeben wird (assistant.js: hookBoardInput).
    boardFrame.setAttribute("sandbox", "allow-same-origin");
    boardFrame.srcdoc = /^\s*<(!doctype|html)/i.test(content) ? content
      : "<!doctype html><meta charset='utf-8'>" +
        "<style>body{margin:0;padding:3%;font-family:'Segoe UI',sans-serif;color:#1d2a33}</style>" + content;
  }
}
function clearBoard() { showOnBoard(""); }
// Nach jedem Laden: Eingaben auf HTML-Inhalten (srcdoc) an die KI weiterreichen (assistant.js)
boardFrame.addEventListener("load", () => { if (typeof hookBoardInput === "function") hookBoardInput(); });

/** Webseite aufs Board (board/web.html: Kopfleiste + Sandbox, standardmäßig ohne Skripte).
    Nur http(s); ob die Seite öffentlich ist und eingebettet werden darf, prüft der KI-Dienst. */
function showWebPageOnBoard(url, title, scripts, keepPlugin) {
  if (!/^https?:\/\//i.test(String(url || ""))) return;
  showOnBoard("board/web.html?u=" + encodeURIComponent(url) + "&t=" + encodeURIComponent(title || "") +
              "&js=" + (scripts ? 1 : 0), keepPlugin);
}

/* Plugin auf dem Board: Bedient der Assistent ein Plugin der Toolbar (Timer, Kalender ...),
   lädt das Plugin (3D Assistent.py) board/plugin.html ins Board-iframe - die Seite zeigt laufend
   Bilder des echten Plugin-Fensters und schickt Klicks zurück. Es fragt boardInfo() regelmäßig ab;
   neuer Board-Inhalt (showOnBoard) beendet das, ✕ in der Seite ebenso (hidePluginFromBoard).
   turn:   In dieser Chat-Runde kam ein Plugin aufs Board - Ansichten der Antwort nicht darüber legen.
   behind: Inhalt, der während des Plugins kam (oder vorher da war) - kommt nach ✕ zurück. */
let boardContent = "";
const boardPlugin = { active: false, turn: false, behind: null };
function showPluginOnBoard(url) {
  if (!boardPlugin.active) boardPlugin.behind = boardContent;
  boardPlugin.active = true;
  boardPlugin.turn = true;
  if (boardIsAside()) setBoardAside(false);  // ein Plugin braucht das Board an seinem Platz
  boardEl.classList.remove("empty");
  boardFrame.removeAttribute("srcdoc");
  boardFrame.removeAttribute("sandbox");     // eigene Seite vom Asset-Server, braucht Skripte
  boardFrame.src = url;
}
function hidePluginFromBoard() {
  const behind = boardPlugin.behind;
  boardPlugin.behind = null;
  showOnBoard(behind == null ? STAGE.boardStart : behind);
}
function boardInfo() {
  const r = boardHomeRect();
  return JSON.stringify({ x: r.left, y: r.top, w: r.width, h: r.height,
                          visible: !stageState.narrow && !boardIsAside(), plugin: boardPlugin.active });
}
if (!PDA_HOST) showOnBoard(STAGE.boardStart);   // im PDA schickt das Popup die Startansicht (pda.js)
else boardEl.classList.add("empty");

/* =========================================================================
   Kamera-Ausschnitt: Figur steht links, Board bleibt frei
   ========================================================================= */
/** Ziel-Ausschnitt des aktuellen Layouts (breit: STAGE.character, schmal: STAGE.narrow.character). */
function targetFraming() {
  return Object.assign({}, STAGE.character, stageState.narrow ? STAGE.narrow.character : {});
}

/** Pro Frame: Ausschnitt weich zum Ziel des Layouts bewegen (Figur gleitet
    beim Umschalten breit <-> schmal in die neue Position). */
function updateStageFraming(dt) {
  const target = targetFraming();
  if (!stageState.framing) { stageState.framing = target; applyCameraFraming(); return; }
  const f = stageState.framing;
  let changed = false;
  for (const key of ["screenX", "viewHeight", "targetY", "fov"]) {
    const next = damp(f[key], target[key], 8, dt);
    if (Math.abs(next - f[key]) > 1e-5) changed = true;
    f[key] = Math.abs(next - target[key]) < 1e-4 ? target[key] : next;
  }
  if (changed) applyCameraFraming();
}

function applyCameraFraming() {
  if (!camera || stageState.debugCamera) return;
  const c = stageState.framing || targetFraming();
  const aspect = window.innerWidth / window.innerHeight;
  const halfH = c.viewHeight / 2;
  const dist = halfH / Math.tan(THREE.MathUtils.degToRad(c.fov / 2));
  const halfW = halfH * aspect;
  const tx = (1 - 2 * c.screenX) * halfW;     // Kamera nach rechts schieben -> Figur links
  camera.fov = c.fov;
  camera.aspect = aspect;
  camera.position.set(tx, c.targetY, dist);
  camera.lookAt(tx, c.targetY, 0);
  camera.updateProjectionMatrix();
}

/* =========================================================================
   Mausblick: Kopf schaut zum Mauszeiger (auch Richtung Board)
   ========================================================================= */
const _ndc = new THREE.Vector2(), _headPos = new THREE.Vector3();
let mouseClientX = window.innerWidth * 0.6, mouseClientY = window.innerHeight * 0.4;
var mouseMovedAt = performance.now() / 1000;   // letzte Mausbewegung (s) - idle.js: danach schaut sie sich selbst um
function mouseMovedTo(x, y) {
  if (Math.abs(x - mouseClientX) + Math.abs(y - mouseClientY) > 2) mouseMovedAt = performance.now() / 1000;
  mouseClientX = x; mouseClientY = y;
  if (typeof petMouseMoved === "function") petMouseMoved(x, y);   // Streicheln (pet.js)
}
window.addEventListener("mousemove", (e) => mouseMovedTo(e.clientX, e.clientY));

/** Mausposition von außen setzen (Fensterkoordinaten in px, dürfen auch
    außerhalb des Fensters liegen). Das Plugin ruft das ~30x/s auf, damit der
    Blick auch über dem Board-iframe und über den ganzen Bildschirm folgt. */
function setExternalMouse(x, y) { mouseMovedTo(x, y); }

/** Kopfdrehung (yaw/pitch, Körperraum) zum Mauszeiger (oder zu einem anderen Punkt im Fenster, px). null = kein Ziel.
    Gerechnet wird mit dem Abstand Maus <-> Mittelpunkt (STAGE.lookCenter) auf
    dem Bildschirm: Maus im Mittelpunkt = geradeaus, sonst dreht der Kopf hin. */
function getMouseLook(x = mouseClientX, y = mouseClientY) {
  if (!camera || !rig.head || !modelRoot) return null;
  _ndc.set(x / window.innerWidth * 2 - 1, -(y / window.innerHeight) * 2 + 1);
  const c = lookCenterNdc();
  const L = STAGE.lookLimits;
  // Falls die Figur gedreht ist: links/rechts in Körperrichtung umrechnen
  const facing = Math.cos(modelRoot.rotation.y);
  return {
    yaw: clamp((_ndc.x - c.x) * STAGE.lookYawScale * facing, -L.yaw, L.yaw),
    pitch: clamp((c.y - _ndc.y) * STAGE.lookPitchScale, -L.up, L.down)
  };
}

/** Blickmittelpunkt von außen setzen (Fensterkoordinaten in px, wie bei
    setExternalMouse; darf außerhalb des Fensters liegen). Das Plugin kennt
    Bildschirm und Fensterlage exakt und kann damit die Browser-Schätzung
    ersetzen. setLookCenter(null) = wieder STAGE.lookCenter verwenden. */
let externalLookCenter = null;
function setLookCenter(x, y) {
  externalLookCenter = x == null || y == null ? null : { x: x, y: y };
}

/* =========================================================================
   Lage des Fensters auf dem Bildschirm
   -------------------------------------------------------------------------
   Das Plugin schickt per setScreenInfo() die genaue Lage (Qt kennt sie
   exakt, auch bei mehreren Monitoren). Ohne Plugin wird aus den
   Browser-Angaben geschätzt. Alle Werte in CSS-Pixeln.
   ========================================================================= */
let externalScreenInfo = null;
/** Vom Plugin: linke obere Ecke des Viewers (global) und der nutzbare Bereich
    des Bildschirms, auf dem das Fenster liegt (ohne Taskleiste). */
function setScreenInfo(winLeft, winTop, scrLeft, scrTop, scrWidth, scrHeight) {
  externalScreenInfo = { winLeft, winTop, scrLeft, scrTop, scrWidth, scrHeight };
}
function screenInfo() {
  if (externalScreenInfo) return externalScreenInfo;
  const s = window.screen;
  // Ränder/Titelleiste: Abstand zwischen Außen- und Innenmaß des Fensters
  const border = Math.max(0, (window.outerWidth - window.innerWidth) / 2);
  const titleBar = Math.max(0, window.outerHeight - window.innerHeight - border);
  return {
    winLeft: window.screenX + border, winTop: window.screenY + titleBar,
    scrLeft: s.availLeft != null ? s.availLeft : 0, scrTop: s.availTop != null ? s.availTop : 0,
    // ohne Angaben (sollte nicht vorkommen): Fenster als Bildschirm annehmen
    scrWidth: s.availWidth > 0 ? s.availWidth : window.innerWidth,
    scrHeight: s.availHeight > 0 ? s.availHeight : window.innerHeight
  };
}
/** Punkt auf dem Bildschirm (Anteil 0..1) -> Fensterkoordinaten (px). */
function screenFracToWindow(sx, sy) {
  const i = screenInfo();
  return { x: i.scrLeft + sx * i.scrWidth - i.winLeft, y: i.scrTop + sy * i.scrHeight - i.winTop };
}
/** Mitte des aktuellen Bildschirms in Fensterkoordinaten (px). */
function screenCenterInWindow() { return screenFracToWindow(0.5, 0.5); }

/* =========================================================================
   Kalibrierung des Blickmittelpunkts (Panel: "👀 Blick")
   -------------------------------------------------------------------------
   Popup und Fenster sind unabhängig: Das Plugin öffnet den Viewer mit
   ?mode=popup bzw. ?mode=window, jeder Modus hat seine eigene Kalibrierung
   (und seine eigene Datei). Innerhalb eines Modus getrennt nach Layout:
   "narrow" (schmal) und "wide" (breit, z. B. Popup nach "⇔ Breit").
   Gespeichert als Anteil der Fenstergröße (bewegt sich mit dem Fenster mit;
   Werte außerhalb 0..1 = Punkt liegt außerhalb des Fensters).
   Speicherort: look_calibration_<modus>.json in _a3d/viewer/ über den Server
   des Plugins (überlebt Neustarts), dazu localStorage als Rückfall.
   ========================================================================= */
const VIEW_MODE = (function () {
  const m = (new URLSearchParams(location.search).get("mode") || "window").toLowerCase();
  return m === "popup" || m === "stage" || m === "companion" ? m : "window";
})();
const LOOK_CAL_KEY = "a3d.lookCalibration.v3." + VIEW_MODE;
const LOOK_CAL_FILE = "look_calibration_" + VIEW_MODE + ".json";
const LOOK_LAYOUTS = ["narrow", "wide"];
let lookCalibration = { wide: null, narrow: null };
let lookCalSavedAt = 0;
const lookCalViaServer = /^https?:$/.test(location.protocol);

function cleanLookCalibration(v) {
  const out = { wide: null, narrow: null };
  if (v && typeof v === "object") {
    for (const k of LOOK_LAYOUTS) {
      const p = v[k];
      if (p && isFinite(p.x) && isFinite(p.y)) out[k] = { x: +p.x, y: +p.y };
    }
  }
  return out;
}

function loadLookCalibration() {
  try { lookCalibration = cleanLookCalibration(JSON.parse(localStorage.getItem(LOOK_CAL_KEY) || "null")); }
  catch (e) { /* kein localStorage -> Datei oder nur diese Sitzung */ }
  reloadLookCalibrationFile();
}
/** Datei vom Plugin-Server lesen (hat Vorrang vor localStorage). */
function reloadLookCalibrationFile() {
  if (!lookCalViaServer || Date.now() - lookCalSavedAt < 2000) return;   // eigenes Speichern läuft noch
  fetch(LOOK_CAL_FILE + "?t=" + Date.now(), { cache: "no-store" })
    .then(r => (r.ok ? r.json() : null))
    .then(v => { if (v) { lookCalibration = cleanLookCalibration(v); lookCalibrationChanged(); } })
    .catch(() => { /* noch keine Datei */ });
}
function saveLookCalibration() {
  try { localStorage.setItem(LOOK_CAL_KEY, JSON.stringify(lookCalibration)); } catch (e) { /* ignorieren */ }
  if (lookCalViaServer) {
    lookCalSavedAt = Date.now();
    fetch(LOOK_CAL_FILE, { method: "POST", headers: { "Content-Type": "application/json" },
                           body: JSON.stringify(lookCalibration) })
      .then(r => { if (!r.ok) console.warn("Blick-Kalibrierung: Speichern über das Plugin fehlgeschlagen (" +
                                           r.status + ") - gilt nur bis zum Neustart. Plugin aktualisiert?"); })
      .catch(() => {});
  }
  lookCalibrationChanged();
}
function lookCalibrationChanged() {
  if (typeof updateLookStatus === "function") updateLookStatus();
}
function currentLayoutKey() { return stageState.narrow ? "narrow" : "wide"; }

/** Aktuelle Mausposition als Blickmitte des aktuellen Layouts übernehmen. */
function calibrateLookCenterHere() {
  // Gespeichert wird der Punkt so, als stünde die Figur am Startplatz -
  // dann stimmt er auch, wenn gerade an einer Station kalibriert wird.
  const shift = figureScreenShift();
  const p = { x: (mouseClientX - shift.x) / window.innerWidth, y: (mouseClientY - shift.y) / window.innerHeight };
  lookCalibration[currentLayoutKey()] = p;
  saveLookCalibration();
  return p;
}
/** Kalibrierung verwerfen ("wide", "narrow" oder "all"; Standard: aktuelles Layout). */
function resetLookCalibration(which = currentLayoutKey()) {
  if (which === "all") lookCalibration = { wide: null, narrow: null };
  else lookCalibration[which] = null;
  saveLookCalibration();
}
/** Von außen: Kalibrierung dieses Modus lesen (Objekt) bzw. setzen (Objekt oder JSON-Text). */
function getLookCalibration() { return JSON.parse(JSON.stringify(lookCalibration)); }
function setLookCalibration(cal) {
  lookCalibration = cleanLookCalibration(typeof cal === "string" ? JSON.parse(cal) : cal);
  saveLookCalibration();
}

loadLookCalibration();
// Beim erneuten Öffnen/Fokussieren frisch laden (z. B. nach Neustart des Viewers)
window.addEventListener("focus", reloadLookCalibrationFile);
document.addEventListener("visibilitychange", () => { if (!document.hidden) reloadLookCalibrationFile(); });

/** Blick-Mittelpunkt in NDC (-1..1).
    Reihenfolge: setLookCenter() vom Plugin > Kalibrierung (Modus + Layout) > STAGE.lookCenter */
/** Wie weit die Figur auf dem Bildschirm vom Startplatz weggelaufen ist
    (Fenster-px, auf Augenhöhe gemessen). Am Startplatz: {x: 0, y: 0}. */
const _shiftNow = new THREE.Vector3(), _shiftHome = new THREE.Vector3();
function figureScreenShift() {
  if (!modelRoot || !camera) return { x: 0, y: 0 };
  const h = eyePosition(_headPos).y;
  _shiftNow.set(modelRoot.position.x, h, modelRoot.position.z).project(camera);
  _shiftHome.set(0, h, 0).project(camera);
  return { x: (_shiftNow.x - _shiftHome.x) / 2 * window.innerWidth,
           y: -(_shiftNow.y - _shiftHome.y) / 2 * window.innerHeight };
}

const _lookCenter = new THREE.Vector2();
function lookCenterNdc() {
  const W = window.innerWidth, H = window.innerHeight;
  const lc = STAGE.lookCenter;
  // Blickmitte wandert mit, wenn die Figur zu einer Station läuft (STAGE.lookFollowsFigure)
  const shift = STAGE.lookFollowsFigure ? figureScreenShift() : { x: 0, y: 0 };
  const toNdc = (px, py) => _lookCenter.set((px + shift.x) / W * 2 - 1, -((py + shift.y) / H) * 2 + 1);
  if (externalLookCenter) return toNdc(externalLookCenter.x, externalLookCenter.y);
  const cal = lookCalibration[currentLayoutKey()];
  if (cal) return toNdc(cal.x * W, cal.y * H);
  if (lc === "screen") { const c = screenCenterInWindow(); return toNdc(c.x, c.y); }
  if (lc === "window" || !lc) return toNdc(W / 2, H / 2);
  // { x, y } als Fensteranteil; null bei einer Achse = Augenhöhe der Figur (wandert ohnehin mit)
  const eye = lc.x == null || lc.y == null ? eyePosition(_headPos).project(camera) : null;
  _lookCenter.set(lc.x == null ? eye.x : (lc.x * W + shift.x) / W * 2 - 1,
                  lc.y == null ? eye.y : -((lc.y * H + shift.y) / H) * 2 + 1);
  return _lookCenter;
}

/** Augenposition (Mitte zwischen den Augenknochen, sonst Kopf + 15 cm). */
function eyePosition(out) {
  if (rig.eyeL && rig.eyeR) {
    rig.eyeL.getWorldPosition(out);
    return out.add(rig.eyeR.getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5);
  }
  rig.head.getWorldPosition(out);
  out.y += 0.15;
  return out;
}

/* =========================================================================
   Bodenschatten: weicher Fleck unter den Füßen, folgt der Figur
   ========================================================================= */
let groundShadow = null;
function addGroundShadow() {
  const size = 128, cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const g = cv.getContext("2d");
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(0,0,0,1)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const mat = new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false,
    opacity: STAGE.groundShadow.opacity
  });
  const r = STAGE.groundShadow.radius;
  groundShadow = new THREE.Mesh(new THREE.PlaneGeometry(r * 2, r * 1.2), mat);
  groundShadow.rotation.x = -Math.PI / 2;
  groundShadow.position.y = 0.002;
  groundShadow.renderOrder = -1;
  scene.add(groundShadow);
}
function updateGroundShadow() {
  if (groundShadow && modelRoot) {
    groundShadow.position.x = modelRoot.position.x;
    groundShadow.position.z = modelRoot.position.z + 0.03;
    groundShadow.rotation.z = -modelRoot.rotation.y;
  }
}

/* =========================================================================
   Rechte Leiste ein-/ausblenden
   ========================================================================= */
const panelToggle = document.getElementById("panel-toggle");
function setPanelVisible(visible) {
  stageState.panelVisible = visible;
  panelEl.classList.toggle("collapsed", !visible);
  panelToggle.textContent = visible ? "✕" : "☰";
  panelToggle.title = visible ? "Steuerung ausblenden" : "Steuerung einblenden";
}
panelToggle.addEventListener("click", () => setPanelVisible(!stageState.panelVisible));
setPanelVisible(false);

/* =========================================================================
   Debug-Kamera: mit der Maus drehen (ziehen) und zoomen (Mausrad)
   ========================================================================= */
const debugOrbit = { sph: new THREE.Spherical(), target: new THREE.Vector3(), dragging: false, x: 0, y: 0 };

function setDebugCamera(on) {
  stageState.debugCamera = on;
  renderer.domElement.style.pointerEvents = on ? "auto" : "none";   // sonst klickt man aufs Board
  boardEl.classList.toggle("debug", on);
  if (on) {
    debugOrbit.target.set(modelRoot ? modelRoot.position.x : 0, STAGE.character.targetY, 0);
    debugOrbit.sph.setFromVector3(camera.position.clone().sub(debugOrbit.target));
  } else {
    applyCameraFraming();
  }
}

function applyDebugOrbit() {
  const o = debugOrbit;
  o.sph.phi = clamp(o.sph.phi, 0.15, Math.PI - 0.15);
  o.sph.radius = clamp(o.sph.radius, 0.4, 10);
  camera.position.copy(o.target).add(new THREE.Vector3().setFromSpherical(o.sph));
  camera.lookAt(o.target);
}

function setupDebugCameraControls() {
  const el = renderer.domElement;
  el.addEventListener("mousedown", (e) => {
    debugOrbit.dragging = true; debugOrbit.x = e.clientX; debugOrbit.y = e.clientY;
  });
  window.addEventListener("mouseup", () => { debugOrbit.dragging = false; });
  window.addEventListener("mousemove", (e) => {
    if (!stageState.debugCamera || !debugOrbit.dragging) return;
    debugOrbit.sph.theta -= (e.clientX - debugOrbit.x) * 0.005;
    debugOrbit.sph.phi -= (e.clientY - debugOrbit.y) * 0.005;
    debugOrbit.x = e.clientX; debugOrbit.y = e.clientY;
    applyDebugOrbit();
  });
  el.addEventListener("wheel", (e) => {
    if (!stageState.debugCamera) return;
    e.preventDefault();
    debugOrbit.sph.radius *= 1 + Math.sign(e.deltaY) * 0.1;
    applyDebugOrbit();
  }, { passive: false });
  el.style.pointerEvents = "none";
}
