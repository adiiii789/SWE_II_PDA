/* room.js - Der Raum: helles Klassenzimmer mit Dingen zum Anklicken und rollbarem Board
   Teil des 3D-Assistenten (siehe viewer.html für die Ladereihenfolge).
   Alle Dateien sind klassische Skripte und teilen sich den globalen Bereich.

   Der Raum ist eine Zeichnung aus SVG-Dateien (assets/room2d/, 1920 x 1080, frei bearbeitbar) und
   liegt wie bisher das Hintergrundbild HINTER der 3D-Figur. Klicks gehen durch die Figur
   hindurch auf den Raum (das 3D-Canvas lässt Mausklicks durch). Liegt ein 3D-Raum vor
   (room3d.js), ersetzt er diese Zeichnung.

   Zum Anklicken:
     🪟 Fenster      auf/zu - bei offenem Fenster weht Wind (Vorhänge, Haare, Rock)
     🕐 Uhr          zeigt die echte Zeit; Klick: Miku sagt, wie spät es ist
     💡 Lichtschalter Deckenlampen an/aus
     🌤 Himmel        folgt der Tageszeit (Tag / Abend / Nacht), im Panel umschaltbar
     🪴 Pflanze      raschelt; nach ein paar Mal Gießen blüht sie
     🟩 Tafel        hinter dem Board: mit der Maus malen, Schwamm wischt
     📺 Board        Knopf links: Klick = Miku schiebt es weg (Clip Board_Schieben) bzw. holt es
                     zurück (Board_Heranziehen); ziehen = Board rollt direkt mit der Maus.
                     Aussehen: assets/board/board.png (STAGE.boardArt in stage.js)

   Von außen (z. B. aus Python per runJavaScript):
     setBoardAside(true/false)    Board rollt zur Seite / zurück
     pushBoard(true/false)        Miku läuft hin und schiebt es weg / zieht es heran
     bringBoardForContent()       neuer Inhalt: Board zurückholen (ROOM.fetch), boardReady() wartet darauf
     setWindowOpen(true/false), setLamp(true/false), setDaytime("auto"|"day"|"evening"|"night")
     wipeChalkboard(), getRoomState()                                                     */

const ROOM = {
  talk: true,                   // Miku sagt etwas zu angeklickten Dingen (z. B. die Uhrzeit)
  boardReturnsOnContent: true,  // neuer Inhalt fürs Board holt ein weggeschobenes Board zurück
  slideSeconds: 1.25,           // so lange rollt das Board
  // Board holen, weil etwas angezeigt werden soll: miku = sie holt es selbst (läuft hin, zieht, geht zurück),
  // false = es rollt von allein. Tempo: walk = Laufen, clip = Board_Heranziehen (1 = normal, 2 = doppelt so
  // schnell), slide = so lange rollt das Board (s). Was sie dazu sagt, spricht sie erst danach (actions.js).
  fetch: { miku: true, walk: 1.8, clip: 1.5, slide: 0.9 },
  wind: 0.55,                   // Stärke des Winds bei offenem Fenster (wirkt auf physics.js)
  // Tageszeit nach der Uhr (Stunde, ab der sie gilt)
  hours: { day: 6, evening: 17, night: 20 },
  // Licht auf der Figur je Stimmung: Farbe + Helligkeit (toon-shader.js: applyLighting)
  light: {
    day:        { color: 0xffffff, level: 1.00 },
    evening:    { color: 0xfff3e8, level: 0.98 },
    night:      { color: 0xd3dcf5, level: 0.78 },   // Lampe aus
    nightLamp:  { color: 0xfff6ea, level: 0.96 }    // Lampe an
  }
};

const room = {
  windowOpen: false, lamp: null,     // lamp: null = automatisch (abends/nachts an)
  daytime: "auto",                   // auto | day | evening | night
  boardAside: false,
  water: 0,                          // wie oft die Pflanze gegossen wurde
  wind: 0, pushToken: 0, pushing: false, fetching: null, drag: null
};
const ROOM_KEY = "a3d.room.v1", ROOM_FILE = "room_state.json";
const roomEl = document.getElementById("room");
const chalkEl = document.getElementById("chalk");
const boardUnit = document.getElementById("board-unit");
const boardGrip = document.getElementById("board-grip");

/* =========================================================================
   Zeichnung: SVG-Dateien in assets/room2d/ - frei bearbeitbar (z. B. Inkscape), Koordinaten wie ein
   1920 x 1080 großes Bild.
   -------------------------------------------------------------------------
   WICHTIG für die Bildrate: Der Raum liegt unter dem 3D-Canvas, das 60x pro Sekunde
   neu gezeichnet wird. Alles, was sich im Raum DAUERND bewegt, darf deshalb nur eine
   kleine eigene Ebene sein, die der Browser bloß verschiebt (transform/opacity) -
   niemals ein Teil der großen Zeichnung, sonst wird sie jedes Bild neu gemalt
   (gemessen: 28 statt 60 Bilder/s). Darum je Ebene eine Datei:
     hinten   (back.svg)          Wand, Boden, Himmel, Tafel            - steht still
     Wolken   (cloud.svg)         dreimal, kleine Ebenen, nur verschoben
     vorne    (front.svg)         Fensterrahmen, Uhr, Schalter, Pflanze  - ändert sich nur bei Klick
     Vorhänge (curtain_*.svg)     zwei kleine Ebenen, nur verzerrt
     Zeiger   (clock_hands.svg)   winzig, 1x pro Sekunde
   Die viewBox der kleinen Ebenen ist ihre Lage im Raum; die Wolken ziehen durch die Fensterscheibe
   (ROOM_ART.sky) in den Höhen und Größen aus ROOM_ART.clouds.
   Keine mix-blend-mode- oder filter-Effekte: Die erzwingen ebenfalls Neuzeichnen.
   Farben je Tageszeit: CSS-Variablen in viewer.css (#room). In den Dateien steht die Farbe für den Tag;
   Elemente mit Klasse stop-…/fill-…/stroke-… bekommen die der aktuellen Tageszeit.
   ========================================================================= */
const ROOM_ART = {
  dir: "assets/room2d/",
  back: "back.svg", front: "front.svg", cloud: "cloud.svg", hands: "clock_hands.svg",
  curtains: { "curtain-l": "curtain_left.svg", "curtain-r": "curtain_right.svg" },   // Klasse -> Datei
  sky: { x: 50, y: 134, w: 372, h: 502 },              // Fensterscheibe: dort ziehen die Wolken
  clouds: [["cloud-a", 180, 1.0], ["cloud-b", 330, 0.7], ["cloud-c", 430, 1.25]]   // Klasse, Höhe (px), Größe
};
const em = v => (v / 19.2).toFixed(3) + "em";      // Zeichnungs-Pixel -> em (1em = 1 % der Raumbreite)

/** SVG-Datei laden -> <svg>-Element für diese Seite (null, wenn sie fehlt oder kaputt ist). */
function loadRoomSvg(name) {
  return fetch(ROOM_ART.dir + name)
    .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
    .then(text => {
      const doc = new DOMParser().parseFromString(text, "image/svg+xml");
      const svg = doc.documentElement;
      if (!svg || svg.localName !== "svg" || doc.getElementsByTagName("parsererror").length) throw new Error("kein gültiges SVG");
      return document.importNode(svg, true);
    })
    .catch(e => { console.warn("Raum: " + ROOM_ART.dir + name + " fehlt oder ist kaputt (" + e.message + ")"); return null; });
}

/** Kleine Ebene an ihre Stelle im Raum setzen - ihre viewBox ist das Rechteck im Raum (px der Zeichnung). */
function placeRoomLayer(svg, className) {
  const vb = svg.viewBox.baseVal;
  if (className) svg.setAttribute("class", className);
  Object.assign(svg.style, { left: em(vb.x), top: em(vb.y), width: em(vb.width), height: em(vb.height) });
  return svg;
}

/** Alle Ebenen laden und in #room setzen (Reihenfolge = von hinten nach vorne). */
async function buildRoomArt() {
  const curtainClasses = Object.keys(ROOM_ART.curtains);
  const files = [ROOM_ART.back, ROOM_ART.front, ROOM_ART.cloud, ROOM_ART.hands].concat(curtainClasses.map(c => ROOM_ART.curtains[c]));
  const [back, front, cloud, hands, ...curtains] = await Promise.all(files.map(loadRoomSvg));
  const parts = document.createDocumentFragment();
  for (const [svg, cls] of [[back, "room-back"], [null, "sky"], [front, "room-front"]]) {
    if (cls === "sky") {
      const S = ROOM_ART.sky, sky = document.createElement("div");
      sky.className = "room-sky";
      Object.assign(sky.style, { left: em(S.x), top: em(S.y), width: em(S.w), height: em(S.h) });
      if (cloud) {
        const vb = cloud.viewBox.baseVal;
        for (const [name, y, scale] of ROOM_ART.clouds) {
          const c = cloud.cloneNode(true);
          c.setAttribute("class", "cloud " + name);
          Object.assign(c.style, { top: em(y - S.y), width: em(vb.width * scale), height: em(vb.height * scale) });
          sky.appendChild(c);
        }
      }
      parts.appendChild(sky);
    } else if (svg) {
      svg.setAttribute("class", cls);
      svg.setAttribute("preserveAspectRatio", "none");    // füllt den Raum wie bisher
      parts.appendChild(svg);
    }
  }
  curtainClasses.forEach((cls, i) => { if (curtains[i]) parts.appendChild(placeRoomLayer(curtains[i], "curtain " + cls)); });
  if (hands) { hands.id = "clock-hands"; parts.appendChild(placeRoomLayer(hands)); }
  roomEl.appendChild(parts);
}

/* =========================================================================
   Tageszeit, Licht, Fenster
   ========================================================================= */
function currentDaytime() {
  if (room.daytime !== "auto") return room.daytime;
  const h = new Date().getHours() + new Date().getMinutes() / 60, H = ROOM.hours;
  return h >= H.night || h < H.day ? "night" : h >= H.evening ? "evening" : "day";
}
function lampIsOn() { return room.lamp == null ? currentDaytime() !== "day" : room.lamp; }

function applyRoomState() {
  const tod = currentDaytime(), lamp = lampIsOn();
  for (const t of ["day", "evening", "night"]) roomEl.classList.toggle("tod-" + t, t === tod);
  roomEl.classList.toggle("lamp-on", lamp);
  roomEl.classList.toggle("window-open", room.windowOpen);
  roomEl.classList.toggle("bloom-flower", room.water >= 3);
  document.getElementById("room-shade").className = "tod-" + tod + (lamp ? " lamp-on" : "");
  // Licht auf der Figur passend zur Stimmung im Raum
  const L = ROOM.light;
  window.roomLight = tod === "night" ? (lamp ? L.nightLamp : L.night) : L[tod];
  if (typeof applyLighting === "function") applyLighting();
  if (typeof room3dApply === "function") room3dApply();           // Himmel und Wasser des 3D-Raums
  if (typeof updateRoomPanel === "function") updateRoomPanel();
}
function setWindowOpen(on) { room.windowOpen = !!on; saveRoom(); applyRoomState(); }
function setLamp(on) { room.lamp = on == null ? null : !!on; saveRoom(); applyRoomState(); }
function setDaytime(mode) {
  room.daytime = ["day", "evening", "night"].includes(mode) ? mode : "auto";
  room.lamp = null;                               // Lampe richtet sich wieder nach der Tageszeit
  saveRoom(); applyRoomState();
}
function getRoomState() {
  return { windowOpen: room.windowOpen, lamp: lampIsOn(), daytime: currentDaytime(), boardAside: room.boardAside };
}

/* Zustand merken (über das Plugin in room_state.json, sonst localStorage) */
function saveRoom() {
  const data = JSON.stringify({ windowOpen: room.windowOpen, lamp: room.lamp, daytime: room.daytime,
                                boardAside: room.boardAside, water: room.water,
                                place3d: typeof savedRoom3dPlace === "function" ? savedRoom3dPlace() : room.place3d,
                                glint3d: typeof savedRoom3dGlint === "function" ? savedRoom3dGlint() : room.glint3d,
                                light3d: typeof savedRoom3dLight === "function" ? savedRoom3dLight() : room.light3d,
                                furniture3d: typeof savedRoom3dFurniture === "function" ? savedRoom3dFurniture() : room.furniture3d,
                                chair: room.chair || null });             // wo der Stuhl steht (chair.js)
  try { localStorage.setItem(ROOM_KEY, data); } catch (e) { /* egal */ }
  if (/^https?:$/.test(location.protocol))
    fetch(ROOM_FILE, { method: "POST", headers: { "Content-Type": "application/json" }, body: data }).catch(() => {});
}
function restoreRoom(v) {
  if (!v || typeof v !== "object") return;
  room.windowOpen = !!v.windowOpen;
  room.lamp = v.lamp == null ? null : !!v.lamp;
  room.daytime = ["day", "evening", "night"].includes(v.daytime) ? v.daytime : "auto";
  room.water = +v.water || 0;
  room.place3d = v.place3d || null;               // Lage des 3D-Raums (room3d.js)
  if (room.place3d && typeof setRoom3dPlace === "function") setRoom3dPlace(room.place3d, false);
  room.glint3d = v.glint3d || null;               // Lichtnetz auf dem Wasser (room3d.js)
  if (room.glint3d && typeof setRoom3dGlint === "function") setRoom3dGlint(room.glint3d, false);
  room.light3d = v.light3d || null;               // Licht im 3D-Raum (room3d.js)
  if (room.light3d && typeof setRoom3dLight === "function") setRoom3dLight(room.light3d, false);
  room.furniture3d = v.furniture3d || null;       // Sättigung von Tischen und Stühlen (room3d.js)
  room.chair = v.chair || null;                   // Stuhl stand noch im Raum (chair.js)
  if (room.chair && typeof restoreChair === "function") restoreChair(room.chair);
  if (room.furniture3d && typeof setRoom3dFurniture === "function") setRoom3dFurniture(room.furniture3d, false);
  applyRoomState();
  if (v.boardAside) setBoardAside(true, { instant: true, save: false });
}

/* =========================================================================
   Miku reagiert auf das, was angeklickt wird
   ========================================================================= */
/** Hinschauen (Mitte des Elements), dazu optional Mimik und ein Satz. */
function roomReact(el, { face, seconds = 2.5, say } = {}) {
  if (el && typeof lookAtPoint === "function") {
    const r = el.getBoundingClientRect();
    lookAtPoint(r.left + r.width / 2, r.top + r.height / 2, seconds);
  }
  if (face && typeof setExpression === "function") setExpression(face, 1, seconds);
  if (say && ROOM.talk && typeof isSpeaking === "function" && !isSpeaking()) {
    if (typeof addMessage === "function") addMessage(ACTIONS.assistantName, say);
    speak(say);
  }
}

const ROOM_ACTIONS = {
  window(el) {
    setWindowOpen(!room.windowOpen);
    roomReact(el, { face: room.windowOpen ? "happy" : "content", seconds: 2.2 });
  },
  clock(el) {
    const d = new Date(), mm = String(d.getMinutes()).padStart(2, "0");
    roomReact(el, { face: "friendly", seconds: 3, say: "Es ist " + d.getHours() + " Uhr " + (mm === "00" ? "" : mm) + "." });
  },
  lamp(el) {
    setLamp(!lampIsOn());
    roomReact(el, { face: lampIsOn() ? "smile" : "surprised", seconds: 1.8 });
  },
  plant(el) {
    room.water++;
    saveRoom();
    el.classList.remove("rustle"); void el.getBoundingClientRect(); el.classList.add("rustle");   // Animation neu starten
    applyRoomState();
    roomReact(el, { face: room.water === 3 ? "happy" : "smile", seconds: 2,
                    say: room.water === 3 ? "Oh, sie blüht!" : "" });
  },
  sponge(el) { wipeChalkboard(); roomReact(el, { face: "content", seconds: 1.5 }); }
};

/* =========================================================================
   Tafel: mit der Maus malen (Canvas über der gezeichneten Tafel)
   ========================================================================= */
const CHALK = { left: 664, top: 189, width: 1082, height: 512 };   // grüne Fläche in der Zeichnung
let chalkCtx = null, chalkLast = null;
function setupChalkboard() {
  chalkEl.width = CHALK.width; chalkEl.height = CHALK.height;
  Object.assign(chalkEl.style, { left: CHALK.left / 19.2 + "%", top: CHALK.top / 10.8 + "%",
                                 width: CHALK.width / 19.2 + "%", height: CHALK.height / 10.8 + "%" });
  chalkCtx = chalkEl.getContext("2d");
  chalkCtx.lineCap = chalkCtx.lineJoin = "round";
  const at = e => { const r = chalkEl.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * CHALK.width, y: (e.clientY - r.top) / r.height * CHALK.height }; };
  chalkEl.addEventListener("pointerdown", e => {
    chalkEl.setPointerCapture(e.pointerId);
    chalkLast = at(e);
    const drawn = document.getElementById("chalkboard");
    if (drawn) drawn.classList.add("used");                         // Hinweistext ausblenden
  });
  chalkEl.addEventListener("pointermove", e => {
    if (!chalkLast) return;
    const p = at(e);
    // Kreide: mehrere dünne, leicht versetzte Striche statt einer glatten Linie
    for (let i = 0; i < 3; i++) {
      const j = () => (Math.random() - 0.5) * 2.4;
      chalkCtx.strokeStyle = "rgba(246,248,244," + (0.35 + Math.random() * 0.3) + ")";
      chalkCtx.lineWidth = 2.5 + Math.random() * 2.5;
      chalkCtx.beginPath(); chalkCtx.moveTo(chalkLast.x + j(), chalkLast.y + j()); chalkCtx.lineTo(p.x + j(), p.y + j()); chalkCtx.stroke();
    }
    chalkLast = p;
    if (typeof lookAtPoint === "function") lookAtPoint(e.clientX, e.clientY, 1.5);   // sie schaut beim Malen zu
  });
  const end = () => { chalkLast = null; };
  chalkEl.addEventListener("pointerup", end);
  chalkEl.addEventListener("pointercancel", end);
}
function wipeChalkboard() {
  chalkEl.classList.add("wipe");                    // kurz ausblenden, dann leeren
  setTimeout(() => { chalkCtx.clearRect(0, 0, CHALK.width, CHALK.height); chalkEl.classList.remove("wipe"); }, 380);
}

/* =========================================================================
   Board: rollt zur Seite und zurück
   -------------------------------------------------------------------------
   Das Board (#board-unit: Rahmen, Bildfläche, Ständer mit Rollen) wird nur per
   transform verschoben - Lage und Größe "zu Hause" bleiben, wie stage.js sie setzt
   (boardHomeRect). Maße in em: 1em = 1 % der Raumbreite (stage.js setzt font-size).
   ========================================================================= */
/** So weit rollt das Board nach rechts (in em): bis nur noch der Knopf am rechten Rand zu sehen ist. */
function boardAsideEm() {
  const b = stageState.board || STAGE.board, knob = boardArtPart(STAGE.boardArt.knob);
  const knobLeft = (b.left + knob.x * b.width) * 100, knobWidth = knob.w * b.width * 100;
  return 100 - 0.3 - knobWidth - knobLeft;
}

function applyBoardOffset(em, animate) {
  boardUnit.classList.toggle("sliding", !!animate);
  boardUnit.style.setProperty("--dx", em.toFixed(3) + "em");
}

/** Board zur Seite (true) oder zurück (false). opts.instant: ohne Animation. */
function setBoardAside(aside, opts = {}) {
  if (!document.body.classList.contains("room-builtin")) return;   // eigenes Hintergrundbild: Board ist Teil des Bilds
  aside = !!aside;
  const changed = aside !== room.boardAside;
  room.boardAside = aside;
  boardUnit.style.setProperty("--slide", (opts.slide > 0 ? opts.slide : ROOM.slideSeconds) + "s");
  applyBoardOffset(aside ? boardAsideEm() : 0, !opts.instant);
  boardUnit.classList.toggle("aside", aside);
  boardGrip.title = aside ? "Miku holt das Board zurück (klicken) - ziehen rollt es direkt"
                           : "Miku schiebt das Board zur Seite (klicken) - ziehen rollt es direkt";
  if (changed && !opts.instant) {                   // leichtes Nachwippen am Ende der Fahrt
    boardUnit.classList.remove("settle"); void boardUnit.offsetWidth; boardUnit.classList.add("settle");
  }
  if (opts.save !== false && changed) saveRoom();
  if (typeof updateRoomPanel === "function") updateRoomPanel();
  if (typeof layoutChatAndPanel === "function") layoutChatAndPanel();
}
function toggleBoard() { setBoardAside(!room.boardAside); }

/* Knopf: klicken = Miku schiebt/zieht (pushBoard), ziehen = Board folgt der Maus und rastet beim Loslassen ein */
function setupBoardGrip() {
  boardGrip.addEventListener("pointerdown", e => {
    if (room.pushing) return;                       // Miku ist gerade dabei - nicht dazwischenfahren
    boardGrip.setPointerCapture(e.pointerId);
    const em = stageEl.getBoundingClientRect().width / 100;
    room.drag = { x: e.clientX, start: room.boardAside ? boardAsideEm() : 0, em, moved: false, cur: 0, v: 0, last: e.clientX };
    room.drag.cur = room.drag.start;
    e.preventDefault();
  });
  boardGrip.addEventListener("pointermove", e => {
    const d = room.drag;
    if (!d) return;
    if (Math.abs(e.clientX - d.x) > 4) d.moved = true;
    if (!d.moved) return;
    d.v = e.clientX - d.last; d.last = e.clientX;
    d.cur = clamp(d.start + (e.clientX - d.x) / d.em, 0, boardAsideEm());
    applyBoardOffset(d.cur, false);
    if (typeof lookAtPoint === "function") lookAtPoint(e.clientX, e.clientY, 1.5);
  });
  const end = () => {
    const d = room.drag;
    if (!d) return;
    room.drag = null;
    if (!d.moved) { roomReact(boardGrip, { seconds: 1.5 }); pushBoard(!room.boardAside); return; }
    // Schwung entscheidet, sonst die nähere Seite
    const aside = Math.abs(d.v) > 3 ? d.v > 0 : d.cur > boardAsideEm() / 2;
    room.boardAside = !aside;                       // damit setBoardAside den Wechsel bemerkt (speichern, Nachwippen)
    setBoardAside(aside);
  };
  boardGrip.addEventListener("pointerup", end);
  boardGrip.addEventListener("pointercancel", end);
}

/** Wann das Board losrollt: Anteil der Clipdauer (0 = Anfang, 1 = Ende). Ändert sich in Blender, wann
    die Hände das Board berühren, hier nachstellen: Bild der Berührung / letztes Bild des Clips. */
const BOARD_MOVE_AT = { push: 0.34, pull: 0.38 };

/** Wie weit die Hände beim Berühren vor der Figurmitte sind (Mitte zwischen beiden Händen, in Metern),
    gemessen in den Clips Board_Schieben / Board_Heranziehen während des Drückens bzw. Ziehens. Danach
    stellt sich Miku so hin, dass die Hände genau am Knopf liegen. Ändert sich in Blender, wie weit sie
    greift, hier nachstellen: Hände zu weit im Board = größer, greift vor dem Knopf in die Luft = kleiner. */
const BOARD_REACH = { push: 0.425, pull: 0.235 };

/** Mitte des Knopfs (Fenster-px, waagerecht) - am Platz des Boards oder zur Seite gerollt. */
function boardKnobScreenX(aside) {
  const r = boardHomeRect(), k = boardArtPart(STAGE.boardArt.knob);
  const x = r.left + (k.x + k.w / 2) * r.width;
  return aside ? x + boardAsideEm() * stageEl.getBoundingClientRect().width / 100 : x;
}

/** Wo Miku zum Schieben (aside = true) bzw. Heranziehen steht (Anteil der Fensterbreite): Hände am Knopf.
    Beim Schieben steht das Board noch an seinem Platz, beim Heranziehen ist es zur Seite gerollt. */
function boardStandX(aside) {
  const W = window.innerWidth, H = window.innerHeight;
  const reachPx = (aside ? BOARD_REACH.push : BOARD_REACH.pull) / STAGE.character.viewHeight * H;
  return clamp((boardKnobScreenX(!aside) - reachPx) / W, 0.04, 0.93);
}

/** Miku macht es selbst: läuft zum Board, schiebt es weg (true) bzw. zieht es heran (false)
    und geht zurück an ihren Platz. Ohne Figur/Board (schmales Layout) rollt es einfach so. */
/** speed (optional, z. B. ROOM.fetch): { walk, clip } = Tempo (1 = normal), slide = Rollzeit des Boards in s.
    Fertig (Promise true), wenn sie wieder an ihrem Platz steht; false = unterwegs abgebrochen. */
async function pushBoard(aside = true, speed = {}) {
  aside = !!aside;
  if (aside === room.boardAside) return true;
  const token = ++room.pushToken;
  room.pushing = true;
  try { return await pushBoardSteps(aside, token, speed || {}); }
  finally { if (token === room.pushToken) room.pushing = false; }
}
async function pushBoardSteps(aside, token, speed) {
  const wait = s => new Promise(r => setTimeout(r, s * 1000));
  const tempo = speed.walk > 0 ? speed.walk : 1, slide = speed.slide;
  if (stageState.narrow || !modelRoot || !(idleEnabled || idleClipActive()) || !document.body.classList.contains("room-builtin")) {
    setBoardAside(aside, { slide });
    return true;
  }
  if (!await walkTo({ sx: boardStandX(aside), face: "right", tempo }) || token !== room.pushToken) return false;
  const name = aside ? "🫸 Schieben" : "🫷 Heranziehen";
  const dur = playGesture(name, gestureNaturalDuration(name) / (speed.clip > 0 ? speed.clip : 1));
  const at = aside ? BOARD_MOVE_AT.push : BOARD_MOVE_AT.pull;
  await wait(dur * at);                                       // Board setzt sich in Bewegung, wenn die Arme drücken/ziehen
  if (token !== room.pushToken) return false;
  setBoardAside(aside, { slide });
  await wait(dur * (1 - at) + 0.2);
  if (token !== room.pushToken || walk.target) return true;
  await walkTo(Object.assign({}, findStation("Start"), { tempo }));    // zurück an ihren Platz
  return true;
}

/** Dauer einer Geste ohne Streckung: Clip aus Blender, sonst die Dauer aus gestures.js (s). */
function gestureNaturalDuration(name) {
  const clip = clipLibrary.clips[gestureClipName(name)];
  return clip ? clip.clip.duration : GESTURES[name].dur;
}

/** Neuer Inhalt fürs Board, das gerade zur Seite gerollt ist: zurückholen (ROOM.fetch) - Miku holt es
    selbst oder es rollt von allein. Sprechen wartet darauf (actions.js: boardReady).
    force: auch wenn ROOM.boardReturnsOnContent aus ist (ein Plugin braucht das Board an seinem Platz). */
function bringBoardForContent(force) {
  if (!boardIsAside() || !(ROOM.boardReturnsOnContent || force)) return;
  const f = ROOM.fetch || {};
  if (!f.miku) { setBoardAside(false, { slide: f.slide }); return; }
  if (room.fetching) return;
  room.fetching = pushBoard(false, f)
    .then(ok => { if (!ok && room.boardAside) setBoardAside(false, { slide: f.slide }); })   // abgebrochen: rollt allein
    .finally(() => { room.fetching = null; });
}
/** Promise: erfüllt, sobald ein laufendes Board-Holen fertig ist (sofort, wenn keins läuft). */
function boardReady() { return room.fetching || Promise.resolve(); }

/* =========================================================================
   Pro Frame + Uhr
   ========================================================================= */
/** Aus der Render-Schleife (main.js): Wind bei offenem Fenster - in Böen, von links nach rechts. */
function updateRoom(dt) {
  const t = performance.now() / 1000;
  const windy = room.windowOpen && !stageState.narrow ? 1 : 0;
  room.wind = damp(room.wind, windy, 1.2, dt);
  const gust = 0.45 + 0.55 * Math.max(0, smoothNoise(t * 0.7, 9.1) + 0.35 * Math.sin(t * 3.1));
  if (typeof PHYSICS !== "undefined" && PHYSICS.wind) PHYSICS.wind.set(ROOM.wind * room.wind * gust, 0, 0.25 * ROOM.wind * room.wind * gust);
}

let lastDaytime = null;
function updateClock() {
  const d = new Date();
  const set = (id, deg) => {
    const hand = document.getElementById(id);       // fehlt, solange clock_hands.svg lädt (oder wenn es sie nicht gibt)
    if (hand) hand.setAttribute("transform", "rotate(" + deg.toFixed(1) + " 520 58)");
  };
  set("clock-h", (d.getHours() % 12 + d.getMinutes() / 60) * 30);
  set("clock-m", (d.getMinutes() + d.getSeconds() / 60) * 6);
  set("clock-s", d.getSeconds() * 6);
  const tod = currentDaytime();
  if (tod !== lastDaytime) { lastDaytime = tod; applyRoomState(); }     // Abend/Nacht bricht an
}

/* =========================================================================
   Panel-Abschnitt "🏫 Raum"
   ========================================================================= */
let updateRoomPanel = null;
function buildRoomSection(panel) {
  panel.appendChild(makeHeading("🏫 Raum"));
  const push = document.createElement("button");
  push.onclick = () => pushBoard(!room.boardAside);
  push.title = "Miku läuft hin und schiebt das Board weg bzw. holt es zurück";
  const roll = document.createElement("button");
  roll.onclick = toggleBoard;
  roll.title = "Board rollt von selbst, ohne Miku (wie Ziehen am Knopf links am Board)";
  const tod = document.createElement("button");
  const order = ["auto", "day", "evening", "night"], names = { auto: "Uhrzeit", day: "Tag", evening: "Abend", night: "Nacht" };
  tod.onclick = () => setDaytime(order[(order.indexOf(room.daytime) + 1) % order.length]);
  const wipe = document.createElement("button");
  wipe.textContent = "🧽 Tafel wischen";
  wipe.onclick = wipeChalkboard;
  // Fenster und Licht lassen sich auch im Raum anklicken - darum hier eigene Knöpfe statt makeToggle
  const win = document.createElement("button"), light = document.createElement("button");
  win.onclick = () => setWindowOpen(!room.windowOpen);
  light.onclick = () => setLamp(!lampIsOn());
  panel.append(push, roll, win, light, tod, wipe,
    makeToggle("💬 Miku reagiert mit Worten", () => ROOM.talk, v => { ROOM.talk = v; }));
  updateRoomPanel = () => {
    push.textContent = room.boardAside ? "🫷 Miku holt das Board zurück" : "🫸 Miku schiebt das Board weg";
    roll.textContent = room.boardAside ? "📺 Board zurückrollen" : "📺 Board zur Seite rollen";
    tod.textContent = "🌤 Tageszeit: " + names[room.daytime] +
      (room.daytime === "auto" ? " (" + names[currentDaytime()] + ")" : "");
    win.textContent = "🪟 Fenster offen: " + (room.windowOpen ? "an" : "aus");
    win.classList.toggle("active", room.windowOpen);
    light.textContent = "💡 Licht: " + (lampIsOn() ? "an" : "aus");
    light.classList.toggle("active", lampIsOn());
  };
  updateRoomPanel();
}

/* =========================================================================
   Start
   ========================================================================= */
(function setupRoom() {
  const builtin = !STAGE.background;                 // eigenes Hintergrundbild -> kein gezeichneter Raum
  document.body.classList.toggle("room-builtin", builtin);
  if (!builtin) return;
  buildRoomArt().then(updateClock);                 // Zeichnung kommt aus assets/room2d/ (lädt nebenher)
  roomEl.addEventListener("click", e => {
    const hot = e.target.closest ? e.target.closest(".hot") : null;
    if (hot && ROOM_ACTIONS[hot.dataset.act]) ROOM_ACTIONS[hot.dataset.act](hot);
  });
  setupChalkboard();
  setupBoardGrip();
  applyRoomState();
  updateClock();
  setInterval(updateClock, 1000);
  try { restoreRoom(JSON.parse(localStorage.getItem(ROOM_KEY) || "null")); } catch (e) { /* egal */ }
  if (/^https?:$/.test(location.protocol))
    fetch(ROOM_FILE + "?t=" + Date.now(), { cache: "no-store" })
      .then(r => (r.ok ? r.json() : null)).then(restoreRoom).catch(() => {});
  layoutStage();
})();
