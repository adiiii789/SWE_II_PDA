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
  // Oder ein eigenes Bild (PNG/JPG, z. B. "assets/backgrounds/stage_background.png") - dann gibt es
  // keinen Raum zum Anklicken und das Board bleibt, wo es im Bild gemalt ist.
  // Raum/Bild werden fensterfüllend skaliert; abgeschnitten wird auf der Seite von
  // "align" gegenüber (rechts bleibt sichtbar).
  background: null,

  align: "right",                       // "right" | "center" | "left"
  // Bildfläche des Smartboards als Anteil von Breite/Höhe des Raums (0..1).
  // Bei eigenem Bild: Pixel-Ecke / Bildgröße, z. B. left = 800 / 1920.
  board: { left: 0.3067, top: 0.1389, width: 0.6313, height: 0.5511 },
  // Aussehen des Boards: ein Bild (Rahmen, Ständer, Rollen, Knopf), frei bearbeitbar, dazu eine Maske
  // gleicher Größe (ebenfalls ein PNG, im Bildprogramm als Ebene über dem Bild bearbeiten):
  //   rot   = Bildfläche: dort erscheint der Inhalt (es zählt das Rechteck um alles Rote)
  //   weiß  = liegt VOR dem Inhalt - Teile des Bilds, die in die Fläche ragen (Kunststoff-Ecken, Schwamm ...)
  //   blau  = Knopf: Klickfläche, dort greift Miku zum Schieben hin
  //   sonst = zählt nicht (die blasse graue Vorlage des Boards in der Maske dient nur zur Orientierung)
  // Deckend malen - halbdurchsichtige Striche zählen nicht. Das Bild wird so skaliert, dass die Bildfläche
  // genau auf "board" liegt; dessen Höhe folgt dem Seitenverhältnis der roten Fläche (boardRect).
  // Die Zahlen hier (Pixel des PNG) gelten nur, solange die Maske lädt oder fehlt. Ist das Board leer,
  // sieht man die Fläche aus dem Bild. Die Rollen stehen bei 1648 px (Boden des Raums).
  boardArt: {
    image: "assets/board/board.png",
    mask: "assets/board/board_mask.png",
    size:   { w: 2624, h: 1650 },
    screen: { x: 149, y: 99, w: 2344, h: 1151 },
    knob:   { x: 14, y: 545, w: 76, h: 215 }
  },
  // Platz für die Figur: Ragt das Board (samt Knopf) in die Figur hinein (kleine Fenster, schmalere
  // Seitenverhältnisse - die Bühne im Popup ist 3:2, der Raum 16:9), rückt es nach rechts und wird
  // nötigenfalls kleiner (Oberkante bleibt). figure = halbe Breite der Figur samt Haaren (Anteil der
  // Fensterhöhe), gap/right = Abstand zur Figur bzw. zum rechten Rand (Anteil der Fensterbreite).
  // null = Board immer genau dort, wo "board" sagt.
  boardFit: { figure: 0.16, gap: 0.012, right: 0.012 },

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
  // Weicher Schatten unter den Füßen: Bild (schwarz, Deckkraft = Schatten; Mitte = unter der Figur),
  // gestreckt auf radius x 0.6 * radius (m). Fehlt das Bild, wird ein runder Verlauf gemalt.
  groundShadow: { radius: 0.32, opacity: 0.35, image: "assets/effects/ground_shadow.png" }
};

const stageState = {
  debugCamera: false,     // Kamera mit der Maus drehen/zoomen (nur zum Testen)
  panelVisible: false,
  narrow: false,          // aktuelles Layout
  framing: null,          // aktueller (weich nachgeführter) Kamera-Ausschnitt
  board: null             // Bildfläche des Boards nach STAGE.boardFit (Anteile der Bühne; layoutStage)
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
  const b = stageState.board = fitBoard(boardRect(), left, (H - sh) / 2, sw, sh, W, H);
  Object.assign(boardUnitEl.style, {
    left: b.left * 100 + "%", top: b.top * 100 + "%",
    width: b.width * 100 + "%", height: b.height * 100 + "%"
  });
  layoutChatAndPanel();
}

/** Ein Rechteck aus STAGE.boardArt (PNG-Pixel) relativ zur Bildfläche: 0..1 = Bildfläche, also
    z. B. x < 0 links davon. Ohne part: das ganze Bild. */
function boardArtPart(part) {
  const a = STAGE.boardArt, s = a.screen, p = part || { x: 0, y: 0, w: a.size.w, h: a.size.h };
  return { x: (p.x - s.x) / s.w, y: (p.y - s.y) / s.h, w: p.w / s.w, h: p.h / s.h };
}

/** Bildfläche des Boards in Anteilen der Bühne: STAGE.board, beim gezeichneten Raum mit der Höhe aus dem
    Seitenverhältnis der Bildfläche im Bild (sonst würde das Bild verzerrt). */
function boardRect() {
  const b = Object.assign({}, STAGE.board), s = STAGE.boardArt && STAGE.boardArt.screen;
  if (s && s.w > 0 && document.body.classList.contains("room-builtin"))
    b.height = b.width * ROOM_SIZE.width / ROOM_SIZE.height * s.h / s.w;
  return b;
}

/** Bild, Vorderteile und Knopf um die Bildfläche legen (in % von #board-unit = Bildfläche). */
function placeBoardArt() {
  const art = document.getElementById("board-art"), grip = document.getElementById("board-grip");
  const front = document.getElementById("board-front");
  const place = (el, r) => Object.assign(el.style, {
    left: r.x * 100 + "%", top: r.y * 100 + "%", width: r.w * 100 + "%", height: r.h * 100 + "%"
  });
  const img = boardArtPart(), knob = boardArtPart(STAGE.boardArt.knob);
  place(art, img);
  place(front, img);
  place(grip, knob);
  // Nachwippen (viewer.css: settle): Bild und Bildfläche drehen um denselben Punkt (Mitte, etwas unter der Fläche)
  art.style.transformOrigin = front.style.transformOrigin =
    ((0.5 - img.x) / img.w * 100).toFixed(2) + "% " + ((1.3 - img.y) / img.h * 100).toFixed(2) + "%";
}
/* Maske zum Board (STAGE.boardArt.mask): Bildfläche (rot), Knopf (blau) und was vor dem Inhalt liegt (weiß).
   Gelesen wird sie in Streifen über ein kleines Canvas (spart Speicher). Die weißen Teile kommen als kleine
   Kacheln aus dem Board-Bild nach #board-front, das über dem Inhalt liegt. */
const BOARD_MASK_TILE = 128;
(function setupBoardArt() {
  document.getElementById("board-art").src = STAGE.boardArt.image;
  placeBoardArt();
  loadBoardMask();
})();

function loadBoardMask() {
  const a = STAGE.boardArt;
  if (!a.mask || MODE === "companion") return;               // als Begleiter gibt es kein Board
  const load = src => new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error(src));
    im.src = src;
  });
  Promise.all([load(a.image), load(a.mask)]).then(([art, mask]) => {
    const W = art.naturalWidth, H = art.naturalHeight, sx = W / mask.naturalWidth, sy = H / mask.naturalHeight;
    const T = BOARD_MASK_TILE, mw = mask.naturalWidth, mh = mask.naturalHeight;
    const strip = document.createElement("canvas");
    strip.width = mw; strip.height = T;
    const sg = strip.getContext("2d");
    const red = [Infinity, Infinity, -1, -1], blue = [Infinity, Infinity, -1, -1], tiles = new Map();
    const grow = (box, x, y) => { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); };
    for (let y0 = 0; y0 < mh; y0 += T) {
      const h = Math.min(T, mh - y0);
      sg.clearRect(0, 0, mw, T);
      sg.drawImage(mask, 0, y0, mw, h, 0, 0, mw, h);
      const d = sg.getImageData(0, 0, mw, h).data;            // wirft bei file:// (fremder Ursprung) -> catch
      for (let y = 0; y < h; y++) for (let x = 0; x < mw; x++) {
        const i = (y * mw + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
        if (d[i + 3] < 200) continue;                             // blasse Vorlage, halbdurchsichtig: zählt nicht
        if (r > 200 && g > 200 && b > 200) {                      // weiß: vor dem Inhalt
          const key = Math.floor(x / T) + "," + (y0 / T);
          let tile = tiles.get(key);
          if (!tile) tiles.set(key, tile = new Uint8ClampedArray(T * T * 4));
          tile[(y * T + x % T) * 4 + 3] = 255;
        } else if (r > 170 && g < 110 && b < 110) grow(red, x, y0 + y);
        else if (b > 170 && r < 110 && g < 150) grow(blue, x, y0 + y);
      }
    }
    // Weiße Teile, die an den Rand der Bildfläche stoßen, ein paar Pixel über den Rand hinaus verlängern:
    // Sonst blitzt genau an der Kante, wo der Inhalt endet, eine halbe Pixelreihe von ihm durch.
    if (red[2] >= 0) {
      const alphaAt = (x, y) => { const t = tiles.get(Math.floor(x / T) + "," + Math.floor(y / T)); return t ? t[((y % T) * T + x % T) * 4 + 3] : 0; };
      const solid = (x, y) => {
        if (x < 0 || y < 0 || x >= mw || y >= mh) return;
        const key = Math.floor(x / T) + "," + Math.floor(y / T);
        if (!tiles.has(key)) tiles.set(key, new Uint8ClampedArray(T * T * 4));
        tiles.get(key)[((y % T) * T + x % T) * 4 + 3] = 255;
      };
      const [x0, y0, x1, y1] = red, E = 4;
      for (let x = x0; x <= x1; x++) for (let k = 1; k <= E; k++) {
        if (alphaAt(x, y0)) solid(x, y0 - k);
        if (alphaAt(x, y1)) solid(x, y1 + k);
      }
      for (let y = y0; y <= y1; y++) for (let k = 1; k <= E; k++) {
        if (alphaAt(x0, y)) solid(x0 - k, y);
        if (alphaAt(x1, y)) solid(x1 + k, y);
      }
    }
    const rect = box => box[2] < 0 ? null : { x: Math.round(box[0] * sx), y: Math.round(box[1] * sy),
      w: Math.round((box[2] - box[0] + 1) * sx), h: Math.round((box[3] - box[1] + 1) * sy) };
    a.size = { w: W, h: H };
    if (rect(red)) a.screen = rect(red); else console.warn("Board-Maske: keine rote Bildfläche - es gelten die Zahlen in STAGE.boardArt");
    if (rect(blue)) a.knob = rect(blue);
    // Vorderteile: Kachel aus dem Board-Bild, nur wo die Maske weiß ist
    const front = document.getElementById("board-front");
    front.textContent = "";
    for (const [key, alpha] of tiles) {
      const [tx, ty] = key.split(",").map(Number), x = tx * T, y = ty * T;
      const tw = Math.min(T, mw - x), th = Math.min(T, mh - y);
      const cut = document.createElement("canvas"), m = document.createElement("canvas");
      cut.width = m.width = tw; cut.height = m.height = th;
      const tmp = new ImageData(T, T); tmp.data.set(alpha);
      m.getContext("2d").putImageData(tmp, 0, 0);
      const cg = cut.getContext("2d");
      cg.drawImage(art, x * sx, y * sy, tw * sx, th * sy, 0, 0, tw, th);
      cg.globalCompositeOperation = "destination-in";
      cg.drawImage(m, 0, 0);
      Object.assign(cut.style, { left: x / mw * 100 + "%", top: y / mh * 100 + "%", width: tw / mw * 100 + "%", height: th / mh * 100 + "%" });
      front.appendChild(cut);
    }
    placeBoardArt();
    layoutStage();
    if (typeof room !== "undefined" && room.boardAside && typeof setBoardAside === "function")
      setBoardAside(true, { instant: true, save: false });       // Lage "zur Seite" hängt an der Knopf-Breite
    console.log("Board-Maske: Bildfläche", JSON.stringify(a.screen), "Knopf", JSON.stringify(a.knob), "-", tiles.size, "Kacheln vor dem Inhalt");
  }).catch(e => console.warn("Board-Maske nicht verwendet (" + (e && e.message || e) + ") - es gelten die Zahlen in STAGE.boardArt"));
}

/** Board-Fläche (Anteile der Bühne) so verschieben/verkleinern, dass Board samt Knopf nicht in die
    Figur ragt (STAGE.boardFit). sl/st/sw/sh = Lage der Bühne, W/H = Fenster (px). */
function fitBoard(b, sl, st, sw, sh, W, H) {
  const f = STAGE.boardFit;
  if (!f || stageState.narrow) return Object.assign({}, b);
  const img = boardArtPart();
  let x = sl + b.left * sw, w = b.width * sw, h = b.height * sh;
  const y = st + b.top * sh;
  const outerL = x + img.x * w, outerR = x + (img.x + img.w) * w;
  const minL = STAGE.character.screenX * W + f.figure * H + f.gap * W;
  if (outerL < minL) {
    const maxR = Math.max(W * (1 - f.right), outerR);          // wegen des rechten Rands nie kleiner als geplant
    const s = Math.max(0.4, Math.min(1, (maxR - minL) / (outerR - outerL)));
    w *= s; h *= s;
    x = minL - img.x * w;
  }
  return { left: (x - sl) / sw, top: (y - st) / sh, width: w / sw, height: h / sh };
}

/** Lage des Boards an seinem Platz (Fenster-px) - auch wenn es gerade zur Seite gerollt ist.
    Danach richten sich Chat, Stationen und das Plugin auf dem Board. */
function boardHomeRect() {
  const s = stageEl.getBoundingClientRect(), b = stageState.board || STAGE.board;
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
  // Zur Seite gerolltes Board kommt zurück, wenn es etwas zu zeigen gibt (room.js: ROOM.fetch). Die
  // Startseite kommt schon beim Laden dieser Datei - room.js ist dann noch nicht da (Board steht ohnehin)
  if (content && content !== boardContent && typeof bringBoardForContent === "function") bringBoardForContent();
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

/* ---- Stellen auf dem Board finden (Zeigestock, gestures.js: pointStickAt) ----
   Gesucht wird im Dokument des Board-iframes (eigene Seiten und HTML-Text sind same-origin), in dieser
   Reihenfolge:
     1. ein Element mit data-ziel="…" (oder data-target), genau dieser Name - für Vorlagen, die Stellen
        ausdrücklich benennen wollen (z. B. <div data-ziel="wetter">)
     2. ein Element mit dieser id
     3. der Text selbst: die erste sichtbare Stelle, an der das Wort steht (genau das Wort, per Range)
   Liegt die Stelle außerhalb des sichtbaren Bereichs, scrollt das Board sie in die Mitte. */
const _normTerm = s => String(s || "").toLowerCase().normalize("NFC").replace(/[_\s]+/g, " ").trim();
function boardTargetRect(term) {
  const want = _normTerm(term);
  if (!want || boardEl.classList.contains("empty") || boardIsAside()) return null;
  let doc;
  try { doc = boardFrame.contentDocument; } catch (e) { return null; }   // fremde Seite (Web-Ansicht)
  if (!doc || !doc.body) return null;
  const visible = r => r.width > 0 && r.height > 0;
  let rect = null, label = "";
  const byAttr = [...doc.querySelectorAll("[data-ziel],[data-target],[id]")].find(el =>
    [el.getAttribute("data-ziel"), el.getAttribute("data-target"), el.id].some(v => v && _normTerm(v) === want));
  if (byAttr) {
    byAttr.scrollIntoView && byAttr.scrollIntoView({ block: "nearest", inline: "nearest" });
    const r = byAttr.getBoundingClientRect();
    if (visible(r)) { rect = r; label = (byAttr.textContent || "").trim().slice(0, 40); }
  }
  if (!rect) {
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue || "";
      const at = text.toLowerCase().normalize("NFC").indexOf(want);
      if (at < 0) continue;
      const parent = node.parentElement;
      if (!parent || /^(script|style|noscript)$/i.test(parent.tagName)) continue;
      const range = doc.createRange();
      range.setStart(node, at);
      range.setEnd(node, Math.min(text.length, at + want.length));
      let r = range.getBoundingClientRect();
      if (!visible(r)) continue;
      const vh = doc.documentElement.clientHeight;
      if (r.bottom < 0 || r.top > vh) {                     // außerhalb: in die Mitte scrollen
        parent.scrollIntoView && parent.scrollIntoView({ block: "center" });
        r = range.getBoundingClientRect();
      }
      rect = r; label = text.substr(at, want.length);
      break;
    }
  }
  if (!rect) return null;
  // iframe-Koordinaten -> Seite (das Board kann per CSS skaliert sein)
  const fr = boardFrame.getBoundingClientRect(), scale = fr.width / Math.max(1, boardFrame.offsetWidth);
  const x0 = fr.left + (boardFrame.clientLeft + rect.left) * scale, y0 = fr.top + (boardFrame.clientTop + rect.top) * scale;
  const out = { x: x0 + rect.width * scale / 2, y: y0 + rect.height * scale / 2,
                w: rect.width * scale, h: rect.height * scale, label };
  // nur, was im sichtbaren Board liegt
  if (out.x < fr.left || out.x > fr.right || out.y < fr.top || out.y > fr.bottom) return null;
  return out;
}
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
  if (boardIsAside()) bringBoardForContent(true);  // ein Plugin braucht das Board an seinem Platz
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
/** Ersatz, falls das Bild fehlt: runder Verlauf von schwarz zu durchsichtig. */
function paintGroundShadow() {
  const size = 128, cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const g = cv.getContext("2d");
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(0,0,0,1)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(cv);
}
function addGroundShadow() {
  const S = STAGE.groundShadow;
  const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, opacity: S.opacity });
  groundShadow = new THREE.Mesh(new THREE.PlaneGeometry(S.radius * 2, S.radius * 1.2), mat);
  groundShadow.rotation.x = -Math.PI / 2;
  groundShadow.position.y = 0.002;
  groundShadow.renderOrder = -1;
  groundShadow.visible = false;                     // erst mit Bild - sonst kurz ein dunkles Rechteck
  const show = map => { mat.map = map; mat.needsUpdate = true; groundShadow.visible = true; };
  if (!S.image) show(paintGroundShadow());
  else new THREE.TextureLoader().load(S.image, show, undefined, () => {
    console.warn("Schattenbild nicht gefunden, wird gemalt: " + S.image);
    show(paintGroundShadow());
  });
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
