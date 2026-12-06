// Miku im Popup (backend/miku/, frontend/miku/): Darstellung intern (Bühne) oder extern (Begleiter).
//
// Intern: Statt Ansicht und Splitter liegt die Bühne (#stage-frame, frontend/miku/viewer.html?mode=stage vom
//   lokalen Server) im Popup - Raum, Figur und Board. Ansichten des PDA kommen aufs Board, der Chat liegt als Overlay
//   im Streifen unter dem Board (die Bühne meldet, wo). Gesprochen wird mit der Figur (Web Audio, Mund folgt dem Ton).
// Extern: Miku steht als Begleiter neben dem Popup (Auswahl "Figur" in ⚙ → Begleiter); dann spricht sie dort.
// Ohne Figur (andere Begleiter-Figur, Begleiter aus) liest Python vor wie bisher (backend/speech.py).
//
// Die Bühne ist ein fremder Ursprung (http://127.0.0.1) - sie kommt nicht an diese Seite und an die Python-
// Funktionen heran; alles läuft über postMessage ({pda: true, message: {kind, ...}}, frontend/miku/js/pda.js).
// Der Begleiter hört auf das Ereignis "companion" (tellCompanion in popup.js) und meldet sich über "figure".
// Funktionen aus popup.js (submitText, setSpeaking, handleViewMessage …) werden erst zur Laufzeit gebraucht.

const Character = (() => {
  const frame = document.getElementById("stage-frame");
  const choice = document.getElementById("character-choice");
  const chatPanelElement = document.getElementById("chat-panel");
  let info = null;                 // api.character()
  let stageLoaded = false;         // Seite der Bühne läuft (pda.js "loaded")
  const figure = {stage: null, companion: null};   // Fähigkeiten der geladenen Figur (null = keine)
  let speakingFigure = false;
  let layout = null;               // von der Bühne: {narrow, chat: {left, width, bottom, height, expandedTop}}
  let pendingView = null;
  let lastState = "";

  const CHAT_MIN_HEIGHT = 215;     // CSS-Pixel
  // Bühne nur mit Miku als Figur (⚙ → Begleiter → Figur); ohne Miku gibt es auch den Schalter nicht
  const mikuChosen = () => Boolean(info && info.available && info.miku);
  const internal = () => Boolean(mikuChosen() && info.mode === "internal");

  function post(message) {
    if (stageLoaded && frame.contentWindow) frame.contentWindow.postMessage({pda: true, message}, "*");
  }

  // Wer spricht gerade? "stage", "companion" oder null (dann Python)
  function speaker() {
    if (internal()) return figure.stage ? "stage" : null;
    if (figure.companion && Appearance.companionShown) return "companion";
    return null;
  }

  // Figur sichtbar: Python liest dann nicht selbst vor, und das Modell lernt ihre [aktionen]
  let reported = "";
  function updateFigure() {
    const who = speaker();
    const abilities = who ? figure[who] : null;
    const key = JSON.stringify([who, abilities]);
    if (key === reported) return;
    reported = key;
    set_figure_voice(Boolean(who)).catch(() => {});
    set_avatar(abilities && typeof abilities === "object" ? abilities : null).catch(() => {});
    if (typeof updateSpeakButton === "function") updateSpeakButton();   // Lautsprecher-Knopf auch ohne Python-Stimme
  }

  // Lautstärke (⚙ → Stimme) an die Figur: Bühne und Begleiter spielen den Ton selbst (frontend/miku/js/voice.js)
  let volume = null;
  function sendVolume() {
    if (volume === null) return;
    post({kind: "volume", value: volume});
    if (figure.companion) tellCompanion("volume", {value: volume});
  }

  function setVolume(value) {
    if (!isFinite(value)) return;
    volume = Math.max(0, Math.min(1.5, Number(value)));
    sendVolume();
  }

  function apply() {
    const on = internal();
    const switched = document.body.classList.contains("stage-mode") !== on;
    if (info && isFinite(info.volume)) volume = Number(info.volume);
    document.body.classList.toggle("stage-mode", on);
    choice.hidden = !mikuChosen();
    for (const button of choice.querySelectorAll("button")) {
      button.classList.toggle("active", button.dataset.mode === (on ? "internal" : "external"));
    }
    if (on && !frame.getAttribute("src")) {
      stageLoaded = false;
      figure.stage = null;
      frame.setAttribute("src", info.stage_url);
      if (typeof viewHtml === "string" && viewHtml) pendingView = viewHtml;
    } else if (!on && frame.getAttribute("src")) {
      // Bühne entladen: spart Grafikkarte und Rechenzeit, solange Miku draußen steht
      frame.removeAttribute("src");
      frame.src = "about:blank";
      frame.removeAttribute("src");
      stageLoaded = false;
      figure.stage = null;
    }
    frame.hidden = !on;
    positionChat();
    if (switched && typeof keepHistoryHidden === "function") keepHistoryHidden();   // popup.js, Knopf "Verlauf"
    updateFigure();
  }

  async function init() {
    try {   // gewählte Figur (nur im Browser-Speicher, popup.js) dem Backend melden - stellt ggf. die Stimme um
      info = await select_figure(await currentCompanionModel());
    } catch (error) {
      try { info = await character(); } catch (inner) { info = null; }
    }
    apply();
  }

  // Andere Figur gewählt: Miku -> Miku-Stimme; weg von Miku -> vorige Stimme und Darstellung "extern"
  async function figureChanged(id) {
    try {
      info = await select_figure(id);
    } catch (error) {
      addMessage(`Figur nicht gewechselt: ${error.message}`, "error");
    }
    apply();
  }

  // Blick des Begleiters kalibrieren: Er übernimmt nach einem Countdown die Mausposition (frontend/miku/js/pda.js)
  function calibrateCompanion(reset = false) {
    if (!figure.companion) {
      addMessage("Miku steht gerade nicht neben dem Fenster - erst Darstellung \"Extern\" und Figur Miku wählen.", "error");
      return;
    }
    tellCompanion(reset ? "calibrate-reset" : "calibrate");
    addMessage(reset ? "Blick des Begleiters zurückgesetzt (Bildschirmmitte)."
      : "Maus jetzt dorthin bewegen, wo Miku geradeaus schauen soll - nach 3 Sekunden wird die Stelle übernommen.",
      "assistant");
  }

  async function setMode(mode) {
    try {
      info = await set_character_mode(mode);
    } catch (error) {
      addMessage(`Darstellung nicht gewechselt: ${error.message}`, "error");
    }
    apply();
  }

  // --- Chat über der Bühne -----------------------------------------------------------------------
  function positionChat() {
    const style = chatPanelElement.style;
    if (!internal()) {
      for (const name of ["left", "top", "width", "height"]) style[name] = "";
      return;
    }
    const box = frame.getBoundingClientRect();
    const chat = layout && layout.chat;
    const maximized = document.body.classList.contains("chat-maximized");
    // Knopf "Verlauf" (popup.js): Karte samt Verlauf weg, nur die Eingabe bleibt - unten an derselben Stelle
    if (document.body.classList.contains("history-hidden") && !maximized) {
      const bottom = chat && box.width ? box.top + box.height - chat.bottom : box.bottom - 10;
      Object.assign(style, chat && box.width ? {left: `${box.left + chat.left}px`, width: `${chat.width}px`}
        : {left: `${box.left + box.width * 0.36}px`, width: `${box.width * 0.62}px`});
      style.height = "";   // so hoch wie die Eingabe (der Verlauf ist per CSS ganz weg)
      style.top = `${bottom - chatPanelElement.offsetHeight}px`;
      return;
    }
    if (!chat || !box.width) {   // noch keine Meldung der Bühne: unten rechts
      Object.assign(style, {left: `${box.left + box.width * 0.36}px`, top: `${box.bottom - 200}px`,
        width: `${box.width * 0.62}px`, height: "190px"});
      return;
    }
    // mindestens Eingabe plus zwei, drei Zeilen Verlauf - der Chat darf dafür etwas übers Board ragen
    const height = Math.min(box.height - chat.bottom - 8,
      Math.max(CHAT_MIN_HEIGHT, maximized ? box.height - chat.bottom - chat.expandedTop : chat.height));
    Object.assign(style, {left: `${box.left + chat.left}px`, width: `${chat.width}px`,
      top: `${box.top + box.height - chat.bottom - height}px`, height: `${height}px`});
  }

  // --- Nachrichten der Figur (Bühne per postMessage, Begleiter per Ereignis "figure") --------------
  function fromFigure(where, message) {
    if (!message || typeof message !== "object") return;
    switch (message.kind) {
      case "loaded":
        stageLoaded = true;
        if (pendingView !== null) post({kind: "view", html: pendingView});
        pendingView = null;
        if (lastState) post({kind: "state", state: lastState});
        break;
      case "ready":
        figure[where] = message.figure ? (message.abilities || {}) : null;
        updateFigure();
        sendVolume();
        break;
      case "speaking":
        if (where === speaker()) {
          speakingFigure = Boolean(message.value);
          setSpeaking(speakingFigure);
        }
        break;
      case "layout":
        if (where === "stage") {
          layout = message;
          positionChat();
        }
        break;
      case "user-message":
        if (where === "stage" && typeof message.text === "string" && message.text.trim()) boardInput(message.text);
        break;
      case "board-message":
        if (where === "stage") handleBoardMessage(message.data);
        break;
    }
  }

  // Nachricht einer Ansicht auf dem Board: wie aus dem iframe der Anzeige, Antworten gehen zurück aufs Board
  function handleBoardMessage(data) {
    if (!data || typeof data !== "object") return;
    if (data.source === "eve-view") handleViewMessage(data, reply => post({kind: "to-board", data: reply}));
    else handleBriefingLink(data);
  }

  // Board-Eingabe ("Auf dem Board angetippt: …") als eigene Chat-Nachricht - nur, wenn eingeschaltet
  function boardInput(text) {
    if (info && info.board_input === false) return;
    if (replyPending) return;
    submitText(String(text).slice(0, 2000));
  }

  window.addEventListener("message", (event) => {
    if (event.source !== frame.contentWindow || !event.data || !event.data.pda) return;
    fromFigure("stage", event.data.message);
  });
  if (window.onPythonEvent) {
    onPythonEvent("figure", (message) => fromFigure("companion", message));
    onPythonEvent("companion_ready", () => { figure.companion = null; updateFigure(); });
    onPythonEvent("character", (payload) => {
      if (info && payload && (payload.mode === "internal" || payload.mode === "external")) {
        info.mode = payload.mode;
        apply();
      }
    });
    onPythonEvent("figure_say", (payload) => { if (payload && payload.text) say(payload.text); });
  }
  choice.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-mode]");
    if (button && (button.dataset.mode === "internal") !== internal()) setMode(button.dataset.mode);
  });
  window.addEventListener("resize", positionChat);
  document.addEventListener("appearancechange", () => setTimeout(positionChat, 0));

  // --- Für popup.js -------------------------------------------------------------------------------
  // Text (mit [aktionen]) von der Figur sprechen lassen; false = keine Figur, Python soll vorlesen
  function say(text) {
    const who = speaker();
    if (!who || !text) return false;
    speakingFigure = true;
    setSpeaking(true);
    if (who === "stage") post({kind: "say", text});
    else tellCompanion("say", {text});
    return true;
  }

  function stop() {
    post({kind: "stop"});
    if (figure.companion) tellCompanion("stop");
    if (speakingFigure) {
      speakingFigure = false;
      setSpeaking(false);
    }
  }

  function state(value) {
    if (value === lastState) return;
    lastState = value;
    post({kind: "state", state: value});
  }

  // kleine Geste der Bühne (reply, proactive, hello, error) - der Begleiter bekommt sie über tellCompanion
  function gesture(kind) {
    post({kind});
  }

  // Ansicht aufs Board; false = nicht intern, popup.js zeigt sie wie bisher
  function showView(html) {
    if (!internal()) return false;
    if (stageLoaded) post({kind: "view", html});
    else pendingView = html;
    return true;
  }

  // Mauszeiger (CSS-Pixel des Popups) - von Python (backend/desktop/popup_window.py), auch außerhalb des Fensters
  function pointer(x, y) {
    if (!internal() || !stageLoaded) return;
    const box = frame.getBoundingClientRect();
    post({kind: "pointer", x: x - box.left, y: y - box.top});
  }

  function companionChanged() {
    updateFigure();
  }

  return {init, setMode, say, stop, state, gesture, showView, pointer, positionChat, companionChanged, figureChanged,
    calibrateCompanion, setVolume, isInternal: internal, mikuChosen, hasVoice: () => Boolean(speaker()), info: () => info};
})();

window.Character = Character;   // für Python (popup_window.py: Character.pointer) und appearance.js
