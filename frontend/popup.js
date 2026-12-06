// Alle Funktionen aus backend/api.py sind hier direkt aufrufbar - immer mit "await".
// Ereignisse aus backend/events.py kommen über onPythonEvent(name, handler) an.

const viewFrame = document.getElementById("view-frame");
const chatHistory = document.getElementById("chat-history");
const inputForm = document.getElementById("input-form");
const messageInput = document.getElementById("message-input");
const modelSelect = document.getElementById("model-select");
const recordButton = document.getElementById("record-button");
const speakButton = document.getElementById("speak-button");
const chatPanel = document.getElementById("chat-panel");
const splitter = document.getElementById("splitter");
const chatMaxButton = document.getElementById("chat-max-button");
const historyButton = document.getElementById("history-button");
const enlargeButton = document.getElementById("enlarge-button");
const scrollDownButton = document.getElementById("scroll-down-button");
const thinkButton = document.getElementById("think-button");
let thinkMode = false;      // Denkmodus (💭): gründlicher, aber langsamer - Präferenz im Backend
const chatScroll = document.getElementById("chat-scroll");

// Sprache (backend/speech.py): was verfügbar ist, kommt von speech_support().
let speech = {input: false, output: false};
let readAloud = true;       // Antworten vorlesen? (Präferenz im Backend, Lautsprecher-Knopf in der Chatleiste)
let recordState = "idle";   // "idle" | "recording" | "transcribing"
let replyPending = false;   // Bridge-Aufrufe laufen nacheinander - während chat() keine Aufnahme starten
// Sprach-Makro (backend/desktop/application.py, VoiceShortcut): "idle" | "recording" | "transcribing" | "thinking"
let voiceShortcut = "idle";

// Layout: Chat über die ganze Höhe (ohne Ansicht) und vergrößertes Fenster (backend/desktop/popup_window.py)
let chatMaximized = false;
let popupEnlarged = false;
let stickToBottom = true;   // war der Verlauf zuletzt ganz unten? Dann bleibt er es auch bei Größenänderungen
// Unterkante des sichtbaren Ausschnitts (gemessen ab Anfang des Verlaufs) und Höhe des Verlaufs beim
// letzten Scrollen - damit bleibt bei Größenänderungen der Text am Eingabefeld stehen (onChatResize).
let visibleBottom = 0;
let chatHeight = 0;
let resizedScrollTop = null;
let briefingActive = false;   // weitere Hintergrundmeldungen sollen das Briefing nicht verdrängen

const NEAR_BOTTOM_PX = 40;
const VIEW_MIN_PX = 60;     // Mindesthöhen beim Ziehen am #splitter
const CHAT_MIN_PX = 190;   // wie min-height von #chat-panel in popup.css (automatische Aufteilung)
const SNAP_PX = 32;        // so nah an der Eingabe rastet die Ansicht ganz unten ein
// Wunschhöhe der Ansicht {min, ideal, max}, meldet das Template (frontend/templates/view_size.js).
// Solange der Nutzer nicht selbst am Splitter gezogen hat, richtet sich die Aufteilung danach.
let viewSize = null;
let manualSplit = false;

let speaking = false;       // liest gerade vor - meldet das Backend (Ereignis speech_output)
let viewHtml = "";          // zuletzt gezeigte Ansicht - bei Design-Wechsel neu eingefärbt
let viewTaskState = {};     // in dieser Ansicht abgehakt/geöffnet: Aufgaben-ID -> erledigt
let viewUiState = null;     // Reiter und Scrollpositionen der Ansicht - bleiben beim Aktualisieren erhalten
let viewVersion = 0;        // zählt jede neue Ansicht; eine ältere Aktualisierung überschreibt keine neuere
let viewShownAt = 0;
const VIEW_REFRESH_MS = 60000;      // Anzeige höchstens so oft im Hintergrund neu laden
const VIEW_REDRAW_MS = 10 * 60000;  // spätestens dann auch ohne geänderte Daten (Jetzt-Linie)

// Zeigt fertig gerendertes HTML (aus frontend/templates/, vom Backend gerendert) im iframe an,
// in den Farben des gewählten Designs (appearance.js). Neues HTML = neue Ansicht, frische Daten.
// refreshed: dieselbe Ansicht mit frischen Daten - Reiter und Scrollpositionen bleiben.
// briefing: Morning-Briefing - weitere Hintergrundmeldungen verdrängen es nicht (showReply).
function showView(html, {refreshed = false, briefing = false} = {}) {
  briefingActive = briefing;
  if (html !== viewHtml) {
    viewTaskState = {};
    viewSize = null;   // bis die neue Ansicht ihre Höhe meldet, bleibt die bisherige Aufteilung
    if (!refreshed) viewUiState = null;
  }
  viewHtml = html;
  viewVersion++;
  viewShownAt = Date.now();
  const themed = withViewState(Appearance.themedHtml(html));
  viewFrame.srcdoc = themed;
  Character.showView(themed);   // intern: dieselbe Ansicht aufs Board der Bühne (character.js)
}

// Abgehakte Aufgaben bleiben abgehakt, wenn die Ansicht neu gezeichnet wird (Design-Wechsel),
// Reiter und Scrollpositionen auch nach dem Aktualisieren.
function withViewState(html) {
  const state = {};
  if (Object.keys(viewTaskState).length) state.EVE_TASK_STATE = viewTaskState;
  if (viewUiState) state.EVE_UI_STATE = viewUiState;
  if (!Object.keys(state).length) return html;
  const assignments = Object.entries(state)
    .map(([name, value]) => `window.${name} = ${JSON.stringify(value).replace(/</g, "\\u003c")};`).join(" ");
  const script = `<script>${assignments}</script>`;
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${script}</head>`) : script + html;
}

// Ohne Jetzt-Linie vergleichen: die wandert jede Minute, die Daten deshalb nicht.
function viewContent(html) {
  return html.replace(/<div class="tl-now"[^>]*><\/div>/g, "");
}

// Anzeige oben auf den neuesten Stand bringen (Kalender, Aufgaben, Mails), ohne Sprachmodell.
// Läuft, wenn das Popup in den Vordergrund kommt, und regelmäßig, solange es offen ist.
async function refreshView() {
  if (replyPending || !viewHtml.includes('class="dashboard"') || Date.now() - viewShownAt < VIEW_REFRESH_MS) return;
  const version = viewVersion;
  const shownAt = viewShownAt;
  viewShownAt = Date.now();   // auch bei Fehlern nicht gleich wieder versuchen
  let html;
  try {
    html = await refresh_view();
  } catch (error) {
    return;   // z. B. offline: bisherige Anzeige bleibt
  }
  if (!html || version !== viewVersion || replyPending) return;
  if (viewContent(html) !== viewContent(viewHtml) || Date.now() - shownAt > VIEW_REDRAW_MS) showView(html, {refreshed: true});
}

// Klicks in der Ansicht (frontend/templates/dashboard.html.j2): Das iframe ist abgeschottet und
// meldet sie per postMessage. Nur Nachrichten aus dem eigenen iframe und nur diese Aktionen.
function onViewMessage(event) {
  const message = event.data;
  if (event.source !== viewFrame.contentWindow || !message || message.source !== "eve-view") return;
  handleViewMessage(message, reply => { if (event.source) event.source.postMessage(reply, "*"); });
}

// Nachricht einer Ansicht - aus dem iframe der Anzeige oder vom Board der Bühne (character.js).
// respond(daten): Antwort an genau diese Ansicht.
async function handleViewMessage(message, respond) {
  if (!message || message.source !== "eve-view") return;
  if (message.action === "board_input" && typeof message.text === "string") {
    // show_on_board: angetippt/eingegeben (frontend/templates/board_input.js) -> Chat-Nachricht an die KI
    const options = Character.info();
    if (!replyPending && message.text.trim() && !(options && options.board_input === false)) {
      submitText(message.text.slice(0, 2000));
    }
    return;
  }
  if (message.action === "plugin_closed") {   // ✕ am Plugin auf der Anzeige (frontend/miku/board/plugin.html)
    start_view().then(html => showView(html)).catch(() => {});
    return;
  }
  if (message.action === "copy_media" && typeof message.id === "string") {
    // Bilder-/GIF-Suche (frontend/templates/media_grid.html.j2): Original in die Zwischenablage
    let ok = true, text = "";
    try {
      text = await copy_media(message.id);
    } catch (error) {
      ok = false;
      text = error.message;
    }
    respond({source: "eve-host", request: message.request, ok, message: text});
    return;
  }
  if (message.action === "ui_state") {
    const tab = Number(message.tab);
    const side = Number(message.side || 0);
    const scrolls = Array.isArray(message.scrolls) ? message.scrolls.slice(0, 20).map(Number) : [];
    const index = (value) => Number.isInteger(value) && value >= 0 && value < 20;
    if (index(tab) && index(side) && scrolls.every((value) => Number.isFinite(value) && value >= 0)) {
      viewUiState = {tab, side, scrolls};
    }
    return;
  }
  if (message.action === "size") {
    const size = [message.min, message.ideal, message.max].map((value) => Number(value));
    if (size.every((value) => Number.isFinite(value) && value >= 0 && value <= 10000)) {
      viewSize = {min: size[0], ideal: Math.max(size[0], size[1]), max: size[2]};
      applyAutoSplit();
    }
    return;
  }
  if (message.action === "complete_task" && typeof message.id === "string" && typeof message.done === "boolean") {
    let ok = true;
    try {
      await complete_task_from_view(message.id, message.done);
      viewTaskState[message.id] = message.done;
    } catch (error) {
      ok = false;
      addMessage(`Aufgabe nicht geändert: ${error.message}`, "error");
    }
    respond({source: "eve-host", request: message.request, ok});
  } else if (message.action === "open_mail" && /^\d{1,10}$/.test(String(message.uid)) && !replyPending) {
    submitText(`Zeig mir die E-Mail mit der UID ${message.uid}.`);
  }
}

// Avatar (avatar.js) zeigt, was der Assistent gerade tut.
function updateAgentState() {
  if (recordState === "recording") Avatar.setState("listening");
  else if (recordState === "transcribing") Avatar.setState("transcribing");
  else if (speaking) Avatar.setState("speaking");
  else if (replyPending || voiceShortcut === "thinking") Avatar.setState("thinking");
  else Avatar.setState("idle");
  tellCompanion("state", {state: Avatar.state});
  Character.state(Avatar.state);   // Mimik der Figur auf der Bühne
}

// 3D-Begleiter neben dem Popup (frontend/companion.js): Zustand und Gesten gehen sofort über den
// EventBus hinüber, nicht über den Bridge-Thread - sonst kämen sie erst nach der Antwort an.
let companionState = "";
function tellCompanion(kind, details = {}) {
  if (!window.notifyPython) return;
  if (kind === "state") {
    if (details.state === companionState) return;
    companionState = details.state;
  }
  notifyPython("companion", Object.assign({kind}, details));
}

// Welche Figur der Begleiter zeigt (Einstellungen → Begleiter): Kennung aus companion_models() oder
// "builtin"; leer = das Startmodell (backend/config.py). Nur im Browser-Speicher, wie das Design.
const COMPANION_MODEL_KEY = "pda.companionModel";
let companionModels = null;   // Antwort von companion_models()

function storedCompanionModel() {
  try { return localStorage.getItem(COMPANION_MODEL_KEY) || ""; } catch (error) { return ""; }
}

async function loadCompanionModels() {
  if (!companionModels) {
    try { companionModels = await companion_models(); } catch (error) { companionModels = {models: [], start: "builtin"}; }
  }
  return companionModels;
}

// Die gewählte Figur: Kennung, die gerade gilt (gespeichert oder Startmodell)
async function currentCompanionModel() {
  const {models, start} = await loadCompanionModels();
  const stored = storedCompanionModel();
  return stored === "builtin" || models.some(model => model.id === stored) ? stored : start;
}

// Figur an den Begleiter: Miku (figure "miku") lädt Python als eigenen Viewer (companion_window.py), alle
// anderen zeigt frontend/companion.js
function companionModelMessage(model) {
  if (model && model.figure) return {figure: model.figure};
  return model ? {url: model.url, options: model.options, figure: ""} : {url: "", figure: ""};
}

async function sendCompanionModel() {
  const {models, start} = await loadCompanionModels();
  const model = models.find(item => item.id === (storedCompanionModel() || start));
  if (model) tellCompanion("model", companionModelMessage(model));
  else if (storedCompanionModel() === "builtin") tellCompanion("model", {url: "", figure: ""});
  // sonst: nichts schicken - der Begleiter zeigt schon das Startmodell
}

async function chooseCompanionModel(id) {
  try { localStorage.setItem(COMPANION_MODEL_KEY, id); } catch (error) { /* nur für diese Sitzung */ }
  const {models} = await loadCompanionModels();
  tellCompanion("model", companionModelMessage(models.find(item => item.id === id)));
  await Character.figureChanged(id);
}

// Der Begleiter ist (neu) geladen: alles schicken, was er wissen muss
function syncCompanion() {
  companionState = "";
  sendCompanionModel();
  tellCompanion("side", {value: Appearance.companionSide});
  tellCompanion("visible", {value: Appearance.companionShown});
  tellCompanion("theme", {accent: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()});
  tellCompanion("state", {state: Avatar.state});
}

function isNearBottom() {
  return chatHistory.scrollHeight - chatHistory.scrollTop - chatHistory.clientHeight < NEAR_BOTTOM_PX;
}

function scrollToBottom() {
  chatHistory.scrollTop = chatHistory.scrollHeight;
}

function onChatScroll() {
  stickToBottom = isNearBottom();
  scrollDownButton.hidden = stickToBottom;
  // Leseposition nur bei echtem Scrollen merken: nicht, wenn sich gerade die Höhe ändert (das regelt
  // onChatResize), und nicht für die Position, die onChatResize gesetzt hat (evtl. vom Browser
  // begrenzt) - sonst landet man beim Zurückschalten woanders als vorher.
  if (!chatHeight) chatHeight = chatHistory.clientHeight;   // noch keine Meldung vom ResizeObserver
  if (chatHistory.clientHeight !== chatHeight || chatHistory.scrollTop === resizedScrollTop) return;
  resizedScrollTop = null;
  visibleBottom = chatHistory.scrollTop + chatHistory.clientHeight;
}

// Splitter, "Chat groß" oder größeres Fenster ändern die Höhe des Verlaufs. Die Unterkante bleibt fest:
// wer unten war, bleibt unten; wer weiter oben liest, sieht am Eingabefeld weiter denselben Text -
// die Ansicht klappt darüber auf und zu, statt den Verlauf nach oben zu schieben.
function onChatResize() {
  if (chatHistory.clientHeight === 0) return;   // gerade nicht sichtbar - Position behalten
  chatHeight = chatHistory.clientHeight;
  if (stickToBottom) {
    scrollToBottom();
  } else {
    chatHistory.scrollTop = visibleBottom - chatHeight;
    resizedScrollTop = chatHistory.scrollTop;
  }
  onChatScroll();
}

// Element an den Verlauf hängen. Mitscrollen nur, wenn man unten war oder selbst geschrieben hat -
// wer gerade weiter oben liest, wird nicht weggerissen (dann erscheint der ↓-Knopf).
// Lange Antworten werden ab ihrem Anfang gezeigt statt ab ihrem Ende.
function appendToChat(element, own = false) {
  const follow = own || isNearBottom();
  chatHistory.appendChild(element);
  if (follow) {
    if (element.offsetHeight > chatHistory.clientHeight) chatHistory.scrollTop = element.offsetTop - 4;
    else scrollToBottom();
  }
  onChatScroll();
}

// role: "user", "assistant" oder "error" (CSS-Klasse der Chat-Blase).
// Antworten des Assistenten als Markdown mit Formeln (markdown.js), alles andere als reiner Text.
function createMessage(text, role) {
  const element = document.createElement("div");
  element.className = `message ${role}`;
  if (role === "assistant") {
    element.innerHTML = renderMarkdown(text);   // bereinigt durch DOMPurify
  } else {
    element.textContent = text;
  }
  return element;
}

function addMessage(text, role) {
  if (role === "error") tellCompanion("error");
  const element = createMessage(text, role);
  appendToChat(element, role === "user");
  return element;
}

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} B`;
}

function attachmentButton(label, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      await action();
    } catch (error) {
      addMessage(error.message, "error");
    } finally {
      button.disabled = false;
    }
  });
  return button;
}

// Dateien unter einer Antwort: {"id", "name", "size", "can_open"} (backend/attachments.py).
// Namen stammen z. B. aus fremden Mails - deshalb nur textContent, nie innerHTML.
function addAttachments(message, attachments) {
  const list = document.createElement("div");
  list.className = "attachments";
  for (const attachment of attachments) {
    const row = document.createElement("div");
    row.className = "attachment";
    const name = document.createElement("span");
    name.className = "attachment-name";
    name.textContent = `📎 ${attachment.name}`;
    name.title = attachment.name;
    const size = document.createElement("span");
    size.className = "attachment-size";
    size.textContent = formatSize(attachment.size);
    row.append(name, size);
    if (attachment.can_open) {
      row.appendChild(attachmentButton("Öffnen", () => open_attachment(attachment.id)));
    }
    row.appendChild(attachmentButton("Speichern", async () => {
      addMessage(`Gespeichert unter ${await save_attachment(attachment.id)}`, "assistant");
    }));
    list.appendChild(row);
  }
  message.appendChild(list);
}

// Chat-Blase einer Antwort bauen (ohne sie einzublenden) - für neue Antworten und gespeicherte Chats.
// time: Zeitpunkt der Meldung (ISO, aus backend/chat_history.py); fehlt er, gilt jetzt.
function createReply(reply) {
  const message = createMessage(reply.text, "assistant");
  if (reply.proactive) markProactive(message, reply.title, reply.time);
  if (reply.attachments && reply.attachments.length) addAttachments(message, reply.attachments);
  if (reply.html && reply.view_button) {
    message.classList.add("with-view-action");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "view-action";
    button.textContent = reply.view_button;
    button.addEventListener("click", () => {
      if (chatMaximized) toggleChatMaximized();
      showView(reply.html, {briefing: true});
      viewFrame.focus();
    });
    message.appendChild(button);
  }
  return message;
}

// Antwort des Assistenten anzeigen: {"text", "html", "attachments"} - aus chat() oder als Push vom Backend.
// Proaktive Meldungen (backend/proactive.py) haben zusätzlich "proactive": true und "title".
function showReply(reply) {
  if (reply.question) {   // Antwort auf eine Frage übers Sprach-Makro: die Frage gehört davor
    if (reply.new_chat) {
      clearChat();
      Chats.setSaved(false);
    }
    addMessage(reply.question, "user");
  }
  const message = createReply(reply);
  tellCompanion(reply.proactive ? "proactive" : "reply");
  Character.gesture(reply.proactive ? "proactive" : "reply");
  if (reply.proactive) Avatar.flash();
  appendToChat(message);   // erst komplett aufbauen, dann einblenden - so stimmt die Scrollposition
  if (reply.html && (reply.view_button || !reply.proactive || !briefingActive)) {
    if (reply.view_button && !reply.proactive && chatMaximized) toggleChatMaximized();
    showView(reply.html, {briefing: Boolean(reply.view_button)});
  }
  if (reply.proactive) ProactiveAlert.show(message, reply.title || "Meldung", reply.text);
}

// Kennzeichnung "meldet sich von selbst" über der Nachricht - Titel nur als Text, nie als HTML.
function markProactive(message, title, time) {
  message.classList.add("proactive");
  const label = document.createElement("div");
  label.className = "proactive-label";
  label.textContent = `🔔 ${title || "Meldung"} · ${formatChatTime(time ? new Date(time) : new Date())}`;
  message.prepend(label);
}

// "14:05" für heute, sonst "24.11., 14:05" (gespeicherte Chats)
function formatChatTime(date) {
  if (isNaN(date)) return "";
  const clock = date.toLocaleTimeString("de-DE", {hour: "2-digit", minute: "2-digit"});
  if (date.toDateString() === new Date().toDateString()) return clock;
  return `${date.toLocaleDateString("de-DE", {day: "2-digit", month: "2-digit"})}, ${clock}`;
}

// --- Gespeicherte Chats (frontend/chats.js) ---------------------------------------------------
const GREETING = 'Hallo! Frag mich etwas oder schreib "hilfe" für die festen Befehle.';

function clearChat() {
  while (chatHistory.firstChild) chatHistory.removeChild(chatHistory.firstChild);
  pendingBubble = null;
  stickToBottom = true;
  visibleBottom = 0;
  onChatScroll();
}

// Neuer Chat: leerer Verlauf mit Begrüßung, oben wieder die Startansicht
function showNewChat() {
  clearChat();
  Chats.setSaved(false);   // neue Chats sind temporär
  addMessage(GREETING, "assistant");
  start_view().then(html => showView(html)).catch(() => {});
}

// Gespeicherten Chat zeigen (open_chat in backend/api.py): Nachrichten ohne Animation und ohne
// Begleiter-Gesten; Antworten mit eigener Ansicht behalten ihren "Anzeigen"-Knopf.
function showSavedChat(saved) {
  clearChat();
  Chats.setSaved(saved.saved !== false);
  for (const message of saved.messages) {
    chatHistory.appendChild(message.role === "user" ? createMessage(message.text, "user") : createReply(message));
  }
  if (!saved.messages.length) addMessage(GREETING, "assistant");
  scrollToBottom();
  onChatScroll();
  start_view().then(html => showView(html)).catch(() => {});
}

// "denkt nach …" unter der Nachricht des Nutzers; zeigt auch, welches Werkzeug gerade läuft
// (Ereignis tool_activity, backend/assistant/tool_activity.py) und welche schon fertig sind.
let pendingBubble = null;   // {node, label, steps, running}
const THINKING_LABEL = "denkt nach …";

function createPending() {
  const pending = document.createElement("div");
  pending.className = "pending";
  const row = pending.appendChild(document.createElement("div"));
  row.className = "pending-row";
  row.appendChild(Avatar.create(16, "orb pending-orb"));
  const dots = row.appendChild(document.createElement("span"));
  dots.className = "think-dots";
  for (let i = 0; i < 3; i++) dots.appendChild(document.createElement("i"));
  const label = row.appendChild(document.createElement("span"));
  label.className = "pending-label";
  label.textContent = THINKING_LABEL;
  const steps = pending.appendChild(document.createElement("ul"));
  steps.className = "tool-steps";
  steps.hidden = true;
  pendingBubble = {node: pending, label, steps, running: null};
  return pending;
}

function showToolActivity(activity) {
  if (!pendingBubble || !activity || typeof activity.label !== "string") return;
  const bubble = pendingBubble;
  const status = document.getElementById("agent-status");
  if (activity.phase === "start") {
    bubble.label.textContent = `${activity.label} …`;   // nur Text: Namen können von fremden MCP-Servern kommen
    bubble.label.title = activity.group || "";
    bubble.running = activity.label;
    if (status && Avatar.state === "thinking") status.textContent = activity.label.toLowerCase() + " …";
  } else if (activity.phase === "end") {
    const step = bubble.steps.appendChild(document.createElement("li"));
    step.className = activity.error ? "tool-step failed" : "tool-step";
    step.textContent = activity.label;
    if (activity.group) step.title = activity.group;
    bubble.steps.hidden = false;
    bubble.running = null;
    bubble.label.textContent = THINKING_LABEL;
    bubble.label.title = "";
    if (status && Avatar.state === "thinking") status.textContent = "denkt nach";
  }
  if (isNearBottom()) scrollToBottom();
}

// Ist Vorlesen an (Lautsprecher-Knopf), wird die Antwort vorgelesen - getippt wie gesprochen.
async function submitText(text) {
  if (modelSelect.disabled) {
    messageInput.value = text;
    return;
  }
  // Verlauf ganz zugezogen: wieder aufmachen, sonst sieht man die Antwort nicht
  if (historyHidden()) resetSplit();
  addMessage(text, "user");
  const pending = createPending();
  appendToChat(pending, true);
  replyPending = true;
  updateRecordButton();
  try {
    const reply = await chat(text);
    if (reply.new_chat) {   // "neu": neuer, temporärer Chat (backend/chat_history.py)
      clearChat();
      Chats.setSaved(false);
    }
    showReply(reply);
    if (/^modell(?:e$|\s)/i.test(text)) await loadModels();
    // Vorlesen: Miku (Bühne oder Begleiter) spricht selbst samt [aktionen], sonst Python - kehrt sofort zurück
    if (readAloud && reply.text && !Character.say(reply.performance || reply.text) && speech.output) {
      await speak(reply.text);
    }
  } catch (error) {
    addMessage(error.message, "error");
  } finally {
    pending.remove();
    if (pendingBubble && pendingBubble.node === pending) pendingBubble = null;
    replyPending = false;
    updateRecordButton();
  }
}

async function sendMessage(event) {
  event.preventDefault();
  if (modelSelect.disabled) return;
  const text = messageInput.value.trim();
  if (!text) return;
  messageInput.value = "";
  await submitText(text);
}

function updateRecordButton() {
  recordButton.classList.toggle("recording", recordState === "recording");
  recordButton.disabled = recordState === "transcribing" || voiceShortcut !== "idle"
    || (replyPending && recordState === "idle");
  recordButton.textContent = {idle: "🎤", recording: "⏹", transcribing: "…"}[recordState];
  recordButton.title = {
    idle: "Spracheingabe starten",
    recording: "Klicken zum Senden, Escape zum Abbrechen",
    transcribing: "wird erkannt …",
  }[recordState];
  updateAgentState();
}

function setRecordState(state) {
  recordState = state;
  updateRecordButton();
}

// Erster Klick: Aufnahme starten. Zweiter Klick: Aufnahme beenden, erkennen und senden.
async function toggleRecording() {
  if (voiceShortcut !== "idle") return;   // das Sprach-Makro nimmt gerade auf
  if (recordState === "idle") {
    setRecordState("recording");
    try {
      await start_recording();
    } catch (error) {
      setRecordState("idle");
      addMessage(error.message, "error");
    }
  } else if (recordState === "recording") {
    setRecordState("transcribing");
    let text = "";
    try {
      text = (await stop_recording()).trim();
    } catch (error) {
      addMessage(error.message, "error");
    }
    setRecordState("idle");
    if (text) await submitText(text);
    else addMessage("Ich habe nichts verstanden.", "error");
  }
}

// Sprach-Makro: Aufnahme und Antwort laufen im Backend - hier nur Knopf und Avatar nachführen.
function onVoiceShortcut(payload) {
  voiceShortcut = (payload && payload.state) || "idle";
  recordState = ["recording", "transcribing"].includes(voiceShortcut) ? voiceShortcut : "idle";
  updateRecordButton();
  if (payload && payload.error) addMessage(payload.error, "error");
}

// Escape: Aufnahme verwerfen und Vorlesen abbrechen.
async function onKeyDown(event) {
  if (event.key !== "Escape") return;
  if (recordState === "recording" && voiceShortcut === "idle") {   // das Sprach-Makro beendet nur sein Kürzel
    setRecordState("idle");
    try {
      await cancel_recording();
    } catch (error) {
      addMessage(error.message, "error");
    }
  }
  if (speech.output) stopSpeaking();
}

// Lautsprecher-Knopf: zeigt, ob vorgelesen wird (an/aus); während des Vorlesens wird er zum Stopp-Knopf.
function updateSpeakButton() {
  speakButton.hidden = !speech.output && !Character.hasVoice();
  speakButton.classList.toggle("speaking", speaking);
  speakButton.classList.toggle("muted", !readAloud && !speaking);
  speakButton.setAttribute("aria-pressed", String(readAloud));
  speakButton.textContent = speaking ? "⏹" : readAloud ? "🔊" : "🔇";
  speakButton.title = speaking ? "Vorlesen unterbrechen (Escape)"
    : readAloud ? "Vorlesen ausschalten" : "Vorlesen einschalten";
}

function setSpeaking(value) {
  speaking = Boolean(value);
  updateSpeakButton();
  updateAgentState();
}

// Sofort über den EventBus (auch während chat() den Bridge-Thread belegt), dazu über die Bridge,
// falls die Seite ohne Application läuft - doppelt anhalten schadet nicht.
function stopSpeaking() {
  Character.stop();
  if (window.notifyPython) notifyPython("stop_speaking", null);
  stop_speaking().catch(() => {});
}

async function onSpeakButton() {
  if (speaking) {
    setSpeaking(false);   // gleich zurückmelden; das Backend bestätigt mit speech_output
    stopSpeaking();
    return;
  }
  const wanted = !readAloud;
  readAloud = wanted;
  updateSpeakButton();
  try {
    readAloud = await set_read_aloud(wanted);
  } catch (error) {
    readAloud = !wanted;
    addMessage(`Vorlesen nicht umgeschaltet: ${error.message}`, "error");
  }
  updateSpeakButton();
}

async function loadSpeechSupport() {
  try {
    speech = await speech_support();
  } catch (error) {
    speech = {input: false, output: false};
  }
  try {
    readAloud = await read_aloud();
  } catch (error) {
    readAloud = true;
  }
  recordButton.hidden = !speech.input;
  updateSpeakButton();
}

// Denkmodus (💭): Ein/Aus bleibt gespeichert (api.set_think_mode) und gilt ab der nächsten Nachricht.
function updateThinkButton() {
  thinkButton.classList.toggle("active", thinkMode);
  thinkButton.setAttribute("aria-pressed", String(thinkMode));
  thinkButton.title = thinkMode ? "Denkmodus an: gründlicher, aber langsamer (Klick = aus)"
    : "Denkmodus aus: schnelle Antworten (Klick = an)";
}

async function loadThinkMode() {
  try {
    thinkMode = await think_mode();
    thinkButton.hidden = modelSelect.hidden;
  } catch (error) {
    thinkButton.hidden = true;
  }
  updateThinkButton();
}

async function toggleThinkMode() {
  try {
    thinkMode = await set_think_mode(!thinkMode);
  } catch (error) {
    addMessage(`Denkmodus nicht umgeschaltet: ${error.message}`, "error");
  }
  updateThinkButton();
}

// Sprachmodelle in die Auswahl laden, getrennt nach lokal, Gemini und Claude-Abo.
const provider = model => (model.id ?? "").split("/")[0];
const MODEL_GROUPS = [
  {label: "Lokal (Ollama)", matches: model => provider(model) === "ollama" || (!model.id && !model.cloud)},
  {label: "Ollama-Cloud", matches: model => provider(model) === "ollama-cloud"},
  {label: "Cloud (Gemini)", matches: model => provider(model) === "gemini"},
  {label: "Claude (Abo)", matches: model => provider(model) === "claude"},
  {label: "Claude (API)", matches: model => provider(model) === "claude-api"},
];
let renderedModels = "";

async function loadModels() {
  try {
    const {models, current} = await list_models();
    const snapshot = JSON.stringify([models, current]);
    if (snapshot === renderedModels && modelSelect.value === (current ?? "")) return;
    while (modelSelect.firstChild) modelSelect.removeChild(modelSelect.firstChild);
    for (const {label, matches} of MODEL_GROUPS) {
      const members = models.filter(matches);
      if (members.length === 0) continue;
      const group = document.createElement("optgroup");
      group.label = label;
      for (const model of members) {
        const option = document.createElement("option");
        option.value = model.id ?? model.name;
        option.textContent = model.tools ? model.name : `${model.name} (ohne Werkzeuge)`;
        option.selected = option.value === current;
        group.appendChild(option);
      }
      modelSelect.appendChild(group);
    }
    if (current && !Array.from(modelSelect.options).some(option => option.value === current)) {
      const unavailable = new Option(`${current.replace(/^[a-z-]+\//, "") || "Modell"} (nicht verfügbar)`, current);
      unavailable.disabled = true;
      modelSelect.prepend(unavailable);
      modelSelect.value = current;
    }
    modelSelect.hidden = modelSelect.options.length === 0;
    renderedModels = snapshot;
  } catch (error) {
    modelSelect.hidden = true;
  }
}

// Links in Antworten im Standardbrowser öffnen - sonst würde das Popup selbst wegnavigieren.
function onChatClick(event) {
  const link = event.target.closest("a[href]");
  if (!link) return;
  event.preventDefault();
  openLinkInBrowser(link.href);
}

function onBriefingLink(event) {
  if (event.source !== viewFrame.contentWindow || !event.data) return;
  handleBriefingLink(event.data);
}

// Links aus dem Morning-Briefing (Spotify, Wetterquelle) - aus der Anzeige oder vom Board der Bühne
function handleBriefingLink(data) {
  if (!briefingActive || !data) return;
  const {type, url} = data;
  if (typeof url !== "string") return;
  const spotify = type === "eve:spotify-track" && /^https:\/\/open\.spotify\.com\/track\/[a-z0-9]{22}$/i.test(url);
  const weather = type === "eve:weather-source" && url === "https://open-meteo.com/";
  if (spotify || weather) openLinkInBrowser(url);
}

async function openLinkInBrowser(url) {
  try {
    await open_link(url);
  } catch (error) {
    addMessage(error.message, "error");
  }
}

// Aufteilung Ansicht/Chat: Anteil der Ansicht (0..1) als flex-grow, passt so auch nach Größenänderungen.
function setSplit(viewShare) {
  viewFrame.style.flexGrow = viewShare === null ? "" : viewShare;
  chatPanel.style.flexGrow = viewShare === null ? "" : 1 - viewShare;
}

// Platz für Ansicht und Chat zusammen (ohne den Splitter selbst)
function splitSpace() {
  return chatPanel.getBoundingClientRect().bottom - viewFrame.getBoundingClientRect().top - splitter.offsetHeight;
}

// Höhe des Chats ohne Verlauf (Eingabe samt Rändern, je nach Design verschieden)
function chatFixedPx() {
  return chatPanel.offsetHeight - chatScroll.offsetHeight;
}

// Grenzen für die Höhe der Ansicht. Automatisch: höchstens so hoch, wie sie es braucht, der Chat behält
// CHAT_MIN_PX. Beim Ziehen darf die Ansicht bis an die Eingabe heran, der Verlauf verschwindet dann.
function viewLimits(space, dragging) {
  const upper = space - (dragging ? chatFixedPx() : CHAT_MIN_PX);
  const min = viewSize ? Math.min(viewSize.min, upper) : VIEW_MIN_PX;
  const max = viewSize && viewSize.max && !dragging ? Math.max(min, Math.min(viewSize.max, upper)) : upper;
  return {min: Math.max(0, min), max: Math.max(0, max)};
}

// Ansicht so hoch, wie sie es sich wünscht (alles auf einen Blick), solange der Chat genug Platz behält.
function applyAutoSplit() {
  if (manualSplit || chatMaximized || !viewSize) return;
  const space = splitSpace();
  if (space <= 0) return;
  const limits = viewLimits(space);
  setSplit(Math.max(limits.min, Math.min(viewSize.ideal, limits.max)) / space);
}

function resetSplit() {
  manualSplit = false;
  chatPanel.style.minHeight = "";
  document.body.classList.remove("history-closed", "history-hidden");   // wieder die Mindesthöhe aus popup.css
  if (viewSize) applyAutoSplit();
  else setSplit(null);
  updateLayoutButtons();
  Character.positionChat();   // Bühne: Chat-Karte wieder in voller Höhe
}

// Verlauf zu? Per Knopf oder weil die Ansicht bis an die Eingabe gezogen wurde (das geht nur ohne Bühne)
function historyHidden() {
  const classes = document.body.classList;
  return classes.contains("history-hidden") || (classes.contains("history-closed") && !classes.contains("stage-mode"));
}

// Knopf "Verlauf ausblenden": nur die Eingabe bleibt, die Ansicht bekommt den Platz. Auf der Bühne verschwindet
// die Chat-Karte samt Hintergrund, die Figur ist frei zu sehen (character.js, positionChat).
// Eine neue Nachricht blendet ihn wieder ein - sonst sähe man die Antwort nicht.
function toggleHistory() {
  if (historyHidden()) {
    resetSplit();
    return;
  }
  if (chatMaximized) toggleChatMaximized();
  document.body.classList.add("history-hidden");
  if (!document.body.classList.contains("stage-mode")) {
    chatPanel.style.minHeight = `${chatFixedPx()}px`;
    const space = splitSpace();
    if (space > 0) {
      manualSplit = true;
      setSplit(Math.max(0, space - chatFixedPx()) / space);
      document.body.classList.add("history-closed");
    }
  }
  updateLayoutButtons();
  Character.positionChat();
}

// Darstellung gewechselt (character.js): Ein ausgeblendeter Verlauf bleibt ausgeblendet, aber auf die Art der
// neuen Darstellung - ohne Bühne bekommt die Ansicht den Platz, sonst bliebe eine leere Lücke über der Eingabe.
function keepHistoryHidden() {
  if (!document.body.classList.contains("history-hidden")) return;
  resetSplit();
  toggleHistory();
}

function onSplitterDown(event) {
  // Verlauf darf beim Ziehen ganz zugehen; die Eingabe bleibt immer sichtbar
  chatPanel.style.minHeight = `${chatFixedPx()}px`;
  splitter.setPointerCapture(event.pointerId);
  splitter.classList.add("dragging");
  document.body.classList.add("dragging");
}

function onSplitterMove(event) {
  if (!splitter.hasPointerCapture(event.pointerId)) return;
  const space = splitSpace();
  const limits = viewLimits(space, true);
  let wanted = event.clientY - viewFrame.getBoundingClientRect().top - splitter.offsetHeight / 2;
  if (wanted > limits.max - SNAP_PX) wanted = limits.max;   // kurz vor der Eingabe: ganz nach unten
  manualSplit = true;
  setSplit(Math.max(limits.min, Math.min(wanted, limits.max)) / space);
  document.body.classList.toggle("history-closed", wanted >= limits.max);
  updateLayoutButtons();
}

function onSplitterUp() {
  splitter.classList.remove("dragging");
  document.body.classList.remove("dragging");
}

function updateLayoutButtons() {
  document.body.classList.toggle("chat-maximized", chatMaximized);
  chatMaxButton.classList.toggle("active", chatMaximized);
  chatMaxButton.textContent = chatMaximized ? "⇕ Ansicht zeigen" : "⇕ Chat groß";
  chatMaxButton.title = chatMaximized ? "Ansicht wieder einblenden" : "Ansicht ausblenden, Chat über die ganze Höhe";
  const hidden = historyHidden() && !chatMaximized;
  historyButton.classList.toggle("active", hidden);
  historyButton.setAttribute("aria-pressed", String(hidden));
  historyButton.textContent = hidden ? "Verlauf zeigen" : "Verlauf";
  historyButton.title = hidden ? "Chatverlauf wieder einblenden" : "Chatverlauf ausblenden";
  enlargeButton.classList.toggle("active", popupEnlarged);
  enlargeButton.textContent = popupEnlarged ? "⤡ Fenster klein" : "⤢ Fenster groß";
  enlargeButton.title = popupEnlarged ? "Fenster auf Normalgröße" : "Fenster vergrößern";
}

function toggleChatMaximized() {
  chatMaximized = !chatMaximized;
  updateLayoutButtons();
  Character.positionChat();
}

async function toggleEnlarged() {
  try {
    popupEnlarged = await enlarge_popup(!popupEnlarged);
  } catch (error) {
    addMessage(error.message, "error");
  }
  updateLayoutButtons();
}

async function changeModel() {
  const name = modelSelect.selectedOptions[0].textContent;
  modelSelect.disabled = true;
  try {
    await select_model(modelSelect.value);
    addMessage(`Modell: ${name}`, "assistant");
  } catch (error) {
    addMessage(error.message, "error");
  } finally {
    await loadModels();
    modelSelect.disabled = false;
  }
}

inputForm.addEventListener("submit", sendMessage);
document.addEventListener("appearancechange", () => { if (viewHtml) showView(viewHtml, {briefing: briefingActive}); });
window.addEventListener("message", onViewMessage);   // Klicks in der Ansicht (Aufgaben, Mails)
modelSelect.addEventListener("change", changeModel);
window.addEventListener("focus", () => {
  if (!modelSelect.disabled && !replyPending) loadModels();
  refreshView();
});
setInterval(() => { if (document.hasFocus()) refreshView(); }, VIEW_REFRESH_MS / 2);
chatHistory.addEventListener("click", onChatClick);
window.addEventListener("message", onBriefingLink);
recordButton.addEventListener("click", toggleRecording);
speakButton.addEventListener("click", onSpeakButton);
chatHistory.addEventListener("scroll", onChatScroll);
scrollDownButton.addEventListener("click", scrollToBottom);
new ResizeObserver(onChatResize).observe(chatHistory);
splitter.addEventListener("pointerdown", onSplitterDown);
splitter.addEventListener("pointermove", onSplitterMove);
splitter.addEventListener("pointerup", onSplitterUp);
splitter.addEventListener("lostpointercapture", onSplitterUp);
splitter.addEventListener("dblclick", resetSplit);
window.addEventListener("resize", applyAutoSplit);   // z. B. "Fenster groß"
chatMaxButton.addEventListener("click", toggleChatMaximized);
historyButton.addEventListener("click", toggleHistory);
enlargeButton.addEventListener("click", toggleEnlarged);
document.addEventListener("keydown", onKeyDown);
onPythonEvent("assistant_message", showReply);   // Nachrichten, die das Backend von sich aus schickt
onPythonEvent("companion_ready", syncCompanion);  // 3D-Begleiter geladen
onPythonEvent("tool_activity", showToolActivity);  // welches Werkzeug der Assistent gerade aufruft
onPythonEvent("speech_output", (state) => setSpeaking(state && state.speaking));   // Vorlesen läuft/endet
onPythonEvent("voice_input", onVoiceShortcut);   // Sprach-Makro: hört zu, erkennt, denkt nach
document.addEventListener("appearancechange", syncCompanion);
// Popup geht auf: der Begleiter winkt
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  tellCompanion("hello");
  Character.gesture("hello");
});
thinkButton.addEventListener("click", toggleThinkMode);
start_view().then(showView);
updateLayoutButtons();
addMessage(GREETING, "assistant");
// Erst schreiben, wenn der Assistent bereit ist; Modellliste und Sprache setzen ihn voraus.
messageInput.disabled = true;
Character.init();   // Miku: Bühne (intern) oder Begleiter (extern)
LoadingScreen.begin(async () => {
  await loadModels();
  await loadSpeechSupport();
  await loadThinkMode();
}).then(() => {
  messageInput.disabled = false;
  messageInput.focus();
});
