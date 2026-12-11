/* pda.js - Miku im PDA: Verbindung zwischen Viewer und PDA-Popup.
   Teil des 3D-Assistenten (siehe viewer.html für die Ladereihenfolge; vor main.js).
   Alle Dateien sind klassische Skripte und teilen sich den globalen Bereich.

   Zwei Modi (core.js: MODE, PDA_HOST):
     stage      Bühne im Popup (Darstellung "intern"): Der Viewer läuft als iframe in frontend/popup.html und spricht
                per postMessage mit frontend/character.js. Raum, Figur und Board sind zu sehen; den Chat zeigt das
                Popup (dessen Chat liegt über der Bühne), Ansichten des PDA kommen aufs Board.
     companion  Begleiter neben dem Popup (Darstellung "extern"): eigenes Fenster (backend/desktop/companion_window.py)
                mit der Brücke des PDA - Nachrichten kommen per onPythonEvent("companion"), Meldungen gehen per
                notifyPython("figure"). Nur die Figur, durchsichtig, ohne Raum und Board.

   Vom Popup ({kind, ...}):
     say {text}            sprechen, [aktionen] ausführen (actions.js: runActions)
     stop                  Vorlesen und Ablauf abbrechen
     state {state}         idle | listening | transcribing | thinking | speaking - Mimik dazu
     reply / proactive / hello / error   kleine Gesten
     view {html}           Ansicht des PDA aufs Board (Sandbox mit Skripten, ohne Zugriff auf diese Seite)
     page {url, title}     Webseite aufs Board (board/web.html, Sandbox ohne Skripte)
     to-board {data}       Antwort des Popups an die Ansicht auf dem Board (z. B. "Aufgabe abgehakt")
     pointer {x, y}        Mauszeiger in Koordinaten dieser Seite (der Blick folgt auch außerhalb des iframes)
     volume {value}        Lautstärke 0 .. 1,5 (⚙ → Stimme im PDA)
     calibrate / calibrate-reset   Blickmitte kalibrieren (Countdown, dann zählt die Mausposition) / zurücksetzen
   Ans Popup:
     ready                 Figur geladen (dazu abilities: Gesten, Mimik, Stationen für die [aktionen])
     speaking {value}      spricht gerade / fertig
     layout {...}          wo der Chat liegen soll (Streifen unter dem Board) und ob das Layout schmal ist
     board-message {data}  Nachricht einer Ansicht auf dem Board (Aufgabe abhaken, Bild kopieren, Board-Eingabe …)
*/

const PDA = { ready: false, saying: 0, speaking: false };

function pdaPost(kind, data) {
  const message = Object.assign({ kind }, data || {});
  if (MODE === "stage" && window.parent !== window) {
    window.parent.postMessage({ pda: true, message }, "*");
  } else if (MODE === "companion" && window.notifyPython) {
    notifyPython("figure", message);
  }
}

/** Eigene Nachricht aus dem Viewer (z. B. Board-Eingabe ohne PDA-Ansicht) als Chat-Nachricht ans Popup. */
function pdaSendUserMessage(text) {
  if (MODE === "stage") pdaPost("user-message", { text: String(text || "") });
}

/** Geste per englischem Namen (GESTURE_ALIASES in actions.js) - ohne laufendes Sprechen abzubrechen. */
function pdaGesture(alias) {
  if (!PDA.ready || PDA.saying || typeof GESTURES === "undefined") return;
  if (typeof chairNeedsStandUp === "function" && chairNeedsStandUp()) return;   // sitzt: nicht dafür aufstehen
  const offered = Object.keys(GESTURES).filter(n => !GESTURES[n].internal);
  const name = findBest(GESTURE_ALIASES[alias] || alias, offered);
  if (name) playGesture(name);
}

/** Ansicht des PDA aufs Board: Templates brauchen Skripte (Reiter, Abhaken, Höhe), laufen aber in einer Sandbox
    ohne allow-same-origin - sie kommen nicht an diese Seite und nicht an den Server heran. */
function pdaShowView(html) {
  html = String(html || "");
  boardPlugin.active = false;
  if (html && html !== boardContent) bringBoardForContent();     // weggerolltes Board holen (room.js)
  boardContent = html;
  boardEl.classList.toggle("empty", !html);
  boardFrame.removeAttribute("src");
  boardFrame.setAttribute("sandbox", "allow-scripts");   // vor srcdoc: gilt ab dieser Navigation
  boardFrame.srcdoc = html;
}

async function pdaSay(text) {
  if (!text) return;
  PDA.saying++;
  pdaReportSpeaking();
  try {
    if (typeof setThinking === "function") setThinking(false);
    await runActions(String(text));
  } catch (e) {
    console.warn("Sprechen fehlgeschlagen: " + e.message);
  } finally {
    PDA.saying = Math.max(0, PDA.saying - 1);
    pdaReportSpeaking();
  }
}

function pdaStop() {
  actionToken++;                                    // laufenden Ablauf abbrechen (actions.js)
  stopSpeaking();
  PDA.saying = 0;
  pdaReportSpeaking();
}

function pdaReportSpeaking() {
  const now = PDA.saying > 0 || isSpeaking();
  if (now === PDA.speaking) return;
  PDA.speaking = now;
  pdaPost("speaking", { value: now });
}

function pdaState(state) {
  if (typeof setThinking === "function") setThinking(state === "thinking" || state === "transcribing");
  if (state === "listening" && typeof setExpression === "function") setExpression("curious", 0.7, 1500);
}

function pdaHandle(message) {
  if (!message || typeof message !== "object") return;
  // Alles außer Mauszeiger und Lautstärke heißt: im Popup ist etwas los (chair.js: Zeit bis zum Hinsetzen)
  if (message.kind !== "pointer" && message.kind !== "volume" && typeof noteActivity === "function") noteActivity();
  switch (message.kind) {
    case "say": pdaSay(String(message.text || "")); break;
    case "stop": pdaStop(); break;
    case "state": pdaState(String(message.state || "")); break;
    case "reply": pdaGesture("nod"); break;
    case "proactive": case "hello": pdaGesture("wave"); break;
    case "error": if (typeof setExpression === "function") setExpression("doubtful", 0.8, 1500); break;
    case "view": if (MODE === "stage") pdaShowView(message.html); break;
    case "page": if (MODE === "stage") showWebPageOnBoard(message.url, message.title, false); break;
    case "to-board":
      if (boardFrame.contentWindow && message.data) boardFrame.contentWindow.postMessage(message.data, "*");
      break;
    case "volume": if (isFinite(message.value)) setVoiceVolume(+message.value); break;   // ⚙ → Stimme im PDA
    case "calibrate": if (typeof startLookCalibration === "function") startLookCalibration(); break;
    case "calibrate-reset": if (typeof resetLookCalibration === "function") resetLookCalibration("all"); break;
    case "pointer":
      if (isFinite(message.x) && isFinite(message.y)) setExternalMouse(+message.x, +message.y);
      break;
  }
}

/** Wo der Chat des Popups liegen soll: im Streifen unter dem Board (wie der Chat im Viewer, stage.js). */
function pdaLayout() {
  if (MODE !== "stage") return;
  const c = STAGE.chat, W = window.innerWidth, H = window.innerHeight;
  const r = stageState.narrow ? { left: 0, right: W, bottom: H * 0.68 - c.gap } : boardHomeRect();
  const left = Math.max(c.side, r.left, stageState.narrow ? 0 : W * c.minLeft);
  const right = Math.min(W - c.side, r.right);
  const height = Math.max(c.minHeight, H - r.bottom - c.gap - c.bottom);
  const expandedTop = stageState.narrow ? H * c.expandedTop : boardHomeRect().top;
  pdaPost("layout", { narrow: stageState.narrow, chat: { left, width: Math.max(160, right - left), bottom: c.bottom,
                                                         height, expandedTop } });
}

(function setupPda() {
  if (!PDA_HOST) return;
  // Begleiter: Mauszeiger und Runde kommen aus Python (CompanionWindow), wie bei frontend/companion.js
  window.Companion = {
    pointer: (x, y) => setExternalMouse(x, y),
    screen: (...info) => setScreenInfo(...info),   // Lage auf dem Bildschirm: Blickmitte "Bildschirmmitte"
    resume: () => {},
    drive: () => {}
  };
  // Bühne: Mauszeiger aus dem Popup (frontend/character.js reicht ihn weiter)
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (MODE === "stage" && event.source === window.parent && data && data.pda) { pdaHandle(data.message); return; }
    // Ansichten auf dem Board melden sich wie im Popup ({source: "eve-view"}) - weiter ans Popup
    if (event.source === boardFrame.contentWindow && data && data.source === "eve-view") {
      pdaPost("board-message", { data });
    }
  });
  if (MODE === "companion" && window.onPythonEvent) {
    onPythonEvent("companion", pdaHandle);
    notifyPython("companion_ready", null);          // das Popup schickt Zustand und Design
  }
  if (MODE === "stage") {
    window.addEventListener("resize", () => setTimeout(pdaLayout, 0));
    setTimeout(pdaLayout, 0);
    pdaPost("loaded", {});
  }
  setInterval(pdaReportSpeaking, 150);
  waitForFigure(60000).then(() => {
    PDA.ready = morphMeshes.length > 0;
    let sent = PDA.ready ? avatarAbilities() : null;
    pdaPost("ready", { figure: PDA.ready, abilities: sent });
    if (!PDA.ready) return;
    // Szene ändert sich (Miku läuft woanders hin, Board rollt weg, neuer Inhalt): neu melden, damit die
    // Anleitung fürs Modell stimmt (avatar.py). Das Popup gibt es nur bei einer Änderung weiter.
    let last = JSON.stringify(sent);
    setInterval(() => {
      const now = avatarAbilities(), key = JSON.stringify(now);
      if (key !== last) { last = key; pdaPost("ready", { figure: true, abilities: now }); }
    }, 1000);
  });
})();
