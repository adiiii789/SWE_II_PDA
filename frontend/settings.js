// Einstellungen (⚙ im Chat): Antwort-Wünsche ans Sprachmodell und Darstellung je Werkzeug.
// Das Formular entsteht allein aus dem Schema von get_settings() (backend/assistant/settings.py) -
// neue Einstellungen oder Werkzeuge brauchen hier keine Änderung.
// Texte kommen teils von fremden MCP-Servern (Werkzeugbeschreibungen) - deshalb nur textContent.

const settingsPanel = document.getElementById("settings-panel");
const settingsBody = document.getElementById("settings-body");
const settingsStatus = document.getElementById("settings-status");
const settingsButton = document.getElementById("settings-button");
const settingsSaveButton = document.getElementById("settings-save");
const settingsResetButton = document.getElementById("settings-reset");
const settingsTabs = Array.from(document.querySelectorAll("#settings-tabs button"));

let settingsForm = null;       // letzte Antwort von get_settings()
let settingsTab = "answer";    // "answer" | "tools" | "proactive" | "voice" | "chats" | "travel" | "companion" | "keys"
let resetArmed = false;        // Zurücksetzen braucht einen zweiten Klick

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Ein Eingabefeld je Art ("kind"); liefert {node, read()} - read() gibt den aktuellen Wert zurück.
function buildField(field, value, idPrefix) {
  const id = `${idPrefix}-${field.key}`;
  const row = element("div", `setting setting-${field.kind}`);
  row.dataset.key = field.key;
  const label = element("label", "setting-label", field.label);
  label.htmlFor = id;
  let read;

  if (field.kind === "choice") {
    const select = element("select");
    select.id = id;
    for (const choice of field.choices) {
      const option = element("option", "", choice.label);
      option.value = choice.value;
      option.selected = choice.value === value;
      select.appendChild(option);
    }
    row.append(label, select);
    read = () => select.value;
  } else if (field.kind === "multi") {
    const box = element("div", "setting-options");
    const inputs = field.choices.map(choice => {
      const option = element("label", "setting-option");
      const input = element("input");
      input.type = "checkbox";
      input.value = choice.value;
      input.checked = value.includes(choice.value);
      option.append(input, document.createTextNode(choice.label));
      box.appendChild(option);
      return input;
    });
    row.append(element("span", "setting-label", field.label), box);
    read = () => inputs.filter(input => input.checked).map(input => input.value);
  } else if (field.kind === "bool") {
    const input = element("input");
    input.type = "checkbox";
    input.id = id;
    input.checked = Boolean(value);
    label.prepend(input);
    row.append(label);
    read = () => input.checked;
  } else if (field.kind === "number") {
    const input = element("input");
    input.type = field.slider ? "range" : "number";   // slider: Schieberegler mit Einheit (z. B. Lautstärke)
    input.id = id;
    input.min = field.minimum;
    input.max = field.maximum;
    input.step = field.step || 1;   // kleiner als 1: Kommazahlen
    input.value = value;
    if (field.slider) {
      const box = element("div", "setting-slider");
      const shown = element("span", "setting-slider-value");
      const update = () => { shown.textContent = `${input.value} ${field.slider}`; };
      input.addEventListener("input", update);
      update();
      box.append(input, shown);
      row.append(label, box);
    } else {
      row.append(label, input);
    }
    read = () => Number(input.value);
  } else if (field.kind === "time") {
    const input = element("input");
    input.type = "time";
    input.id = id;
    input.value = value;
    row.append(label, input);
    read = () => input.value;
  } else {
    const input = element("textarea");
    input.id = id;
    input.rows = 2;
    input.value = value;
    input.placeholder = field.help || "";
    row.append(label, input);
    read = () => input.value;
  }
  if (field.help && field.kind !== "text") row.appendChild(element("div", "setting-help", field.help));
  return {node: row, read};
}

// Felder eines Bereichs bauen; gibt eine Funktion zurück, die alle Werte als {key: value} liest.
function buildFields(container, fields, values, idPrefix) {
  const readers = {};
  for (const field of fields) {
    const {node, read} = buildField(field, values[field.key], idPrefix);
    container.appendChild(node);
    readers[field.key] = read;
  }
  return () => Object.fromEntries(Object.entries(readers).map(([key, read]) => [key, read()]));
}

let readSettings = () => ({});

let companionChoice = {models: [], value: "builtin"};   // für das Feld "Figur", siehe openSettings

function companionFields() {
  const miku = Character.mikuChosen() ? [
    {key: "mode", kind: "choice", label: "Miku: Darstellung",
      help: "Intern: Das Fenster wird zur Bühne mit Raum, Board und Figur, der Chat liegt darüber. " +
            "Extern: Miku steht als Begleiter neben dem Fenster (Figur \"Miku\" unten). Umschalten geht auch oben in der Kopfzeile.",
      choices: [{value: "internal", label: "Intern - Bühne im Fenster"}, {value: "external", label: "Extern - Begleiter daneben"}]},
    {key: "web_on_board", kind: "bool", label: "Gelesene Webseiten auf der Anzeige zeigen",
      help: "Hat der Assistent im Internet gelesen und keine eigene Ansicht, zeigt die Anzeige die Seite (ohne Skripte)."},
    {key: "board_input", kind: "bool", label: "Eingaben auf der Anzeige an den Assistenten",
      help: "Knöpfe und Felder, die der Assistent mit show_on_board zeigt: Antippen geht als Nachricht an ihn."},
  ] : [];
  return [
    ...miku,
    {key: "shown", kind: "bool", label: "3D-Begleiter anzeigen"},
    {key: "model", kind: "choice", label: "Figur",
      help: "Modelle aus dem Ordner frontend/miku/assets/models/figures. Anpassen lässt sich jedes über eine gleichnamige .json-Datei.",
      choices: [...companionChoice.models.map(model => ({value: model.id, label: model.title})),
        {value: "builtin", label: "Eingebaute Figur"}]},
    {key: "side", kind: "choice", label: "Position", help: "Auf welcher Seite des Fensters die Figur steht.",
      choices: [{value: "left", label: "Links vom Fenster"}, {value: "right", label: "Rechts vom Fenster"}]},
  ];
}

function renderSettings() {
  // nicht replaceChildren(): das Chromium von Qt 5 kennt es noch nicht
  while (settingsBody.firstChild) settingsBody.removeChild(settingsBody.firstChild);
  resetArmed = false;
  updateResetButton();
  const {answer, tools, proactive, voice, travel} = settingsForm;

  const answerSection = element("section", "settings-section");
  answerSection.dataset.tab = "answer";
  answerSection.appendChild(element("p", "settings-intro",
    "So soll der Assistent antworten. Gilt ab der nächsten Nachricht."));
  const readAnswer = buildFields(answerSection, answer.fields, answer.values, "answer");

  const toolSection = element("section", "settings-section");
  toolSection.dataset.tab = "tools";
  toolSection.appendChild(element("p", "settings-intro",
    "Je Werkzeug: ob der Assistent es nutzt und wie er Ergebnisse zeigt. Neue Werkzeuge erscheinen hier automatisch."));
  const toolReaders = buildGroups(toolSection, tools, "tool");
  if (tools.length === 0) toolSection.appendChild(element("p", "settings-intro", "Keine Werkzeuge vorhanden."));

  const proactiveSection = element("section", "settings-section");
  proactiveSection.dataset.tab = "proactive";
  proactiveSection.appendChild(element("p", "settings-intro",
    "Wann sich der PDA von selbst meldet. Gilt ab der nächsten Prüfung."));
  const proactiveReaders = buildGroups(proactiveSection, proactive, "proactive");

  // Stimme (backend/voice_settings.py): Probe mit den Werten im Formular, noch ohne zu speichern
  const voiceSection = element("section", "settings-section");
  voiceSection.dataset.tab = "voice";
  voiceSection.appendChild(element("p", "settings-intro",
    "Mit welcher Stimme der Assistent vorliest. Eine neue Stimme lädt beim ersten Vorlesen einmal herunter."));
  const readVoice = buildFields(voiceSection, voice.fields, voice.values, "voice");
  const previewRow = voiceSection.appendChild(element("div", "setting"));
  const previewButton = previewRow.appendChild(element("button", "", "Probe anhören"));
  previewButton.type = "button";
  previewButton.disabled = !speech.output;
  if (!speech.output) previewRow.appendChild(element("div", "setting-help", "Sprachausgabe ist nicht verfügbar."));
  previewButton.addEventListener("click", () => previewVoice(readVoice()));
  // Lautstärke gleich hörbar machen: Miku (Bühne/Begleiter) bekommt sie beim Ziehen, gespeichert wird mit "Speichern"
  const volumeInput = voiceSection.querySelector('.setting[data-key="volume"] input[type=range]');
  if (volumeInput) volumeInput.addEventListener("change", () => Character.setVolume(Number(volumeInput.value) / 100));

  // Chats (backend/chat_settings.py): temporär oder alle automatisch speichern
  const chatSection = element("section", "settings-section");
  chatSection.dataset.tab = "chats";
  chatSection.appendChild(element("p", "settings-intro",
    "Ob Gespräche von selbst gespeichert werden. Einzelne Chats speicherst du mit dem Lesezeichen oben."));
  const chatForm = settingsForm.chat || {fields: [], values: {}};
  const readChat = buildFields(chatSection, chatForm.fields, chatForm.values, "chat");

  // Reise-Assistent (backend/assistant/skills/travel/settings.py)
  const travelSection = element("section", "settings-section");
  travelSection.dataset.tab = "travel";
  travelSection.appendChild(element("p", "settings-intro",
    "Reise-Assistent: wie er Verkehrsmittel abwägt, an die Abfahrt erinnert und den Heimweg zeigt. Gilt ab dem nächsten Plan."));
  const travelReaders = buildGroups(travelSection, travel || [], "travel");

  // Begleiter: nur im Browser gespeichert (appearance.js), deshalb nicht im Schema von get_settings()
  const companionSection = element("section", "settings-section");
  companionSection.dataset.tab = "companion";
  companionSection.appendChild(element("p", "settings-intro",
    "Die 3D-Figur: Miku im Fenster (intern) oder eine Figur neben dem Fenster (extern). Sie zeigt, ob der Assistent " +
    "zuhört, nachdenkt oder spricht; Miku spricht selbst, gestikuliert und läuft zum Board."));
  const figureInfo = Character.info() || {};
  if (Character.mikuChosen()) {   // Blick des Begleiters (extern) kalibrieren - auf der Bühne: ☰ → 👀 Blick
    const row = companionSection.appendChild(element("div", "setting"));
    const calibrate = row.appendChild(element("button", "", "🎯 Blick des Begleiters kalibrieren"));
    const reset = row.appendChild(element("button", "", "↺ Zurücksetzen"));
    calibrate.type = reset.type = "button";
    reset.style.marginLeft = "6px";
    row.appendChild(element("div", "setting-help",
      "Für Miku neben dem Fenster: nach dem Klick die Maus dorthin bewegen, wo sie geradeaus schauen soll " +
      "(z. B. zur Bildschirmmitte oder zur Kamera). Auf der Bühne geht das über ☰ → 👀 Blick."));
    calibrate.addEventListener("click", () => { closeSettings(); Character.calibrateCompanion(); });
    reset.addEventListener("click", () => Character.calibrateCompanion(true));
  }
  const readCompanion = buildFields(companionSection, companionFields(),
    {shown: Appearance.companionShown, side: Appearance.companionSide, model: companionChoice.value,
      mode: Character.isInternal() ? "internal" : "external", web_on_board: figureInfo.web_on_board !== false,
      board_input: figureInfo.board_input !== false}, "companion");

  // Zugangsdaten (backend/api_keys.py): Werte kommen nie zurück ins Popup
  const keySection = element("section", "settings-section");
  keySection.dataset.tab = "keys";
  keySection.appendChild(element("p", "settings-intro",
    "API-Keys und Passwörter - gespeichert nur lokal in der .env. Gespeicherte Werte zeigt EVE hier nie an; " +
    "leer lassen = unverändert. Gilt ab der nächsten Anfrage (die Reise-Erinnerung ab dem nächsten Start)."));
  const readKeys = buildKeys(keySection, settingsForm.keys || []);

  settingsBody.append(answerSection, toolSection, proactiveSection, voiceSection, chatSection, travelSection,
    companionSection, keySection);
  const readAll = readers => Object.fromEntries(Object.entries(readers).map(([id, read]) => [id, read()]));
  readSettings = () => ({answer: readAnswer(), tools: readAll(toolReaders), proactive: readAll(proactiveReaders),
    voice: readVoice(), chat: readChat(), travel: readAll(travelReaders), keys: readKeys(), companion: readCompanion()});
  showSettingsTab(settingsTab);
}

// Aufklappbare Gruppen mit Feldern; gibt {Gruppen-ID: Funktion, die die Werte liest} zurück.
function buildGroups(container, groups, idPrefix) {
  const readers = {};
  for (const group of groups) {
    const details = element("details", "settings-group");
    details.dataset.group = group.id;
    const summary = element("summary", "", group.title);
    if (!group.available) summary.appendChild(element("span", "settings-badge", "gerade nicht verfügbar"));
    details.appendChild(summary);
    if (group.description) details.appendChild(element("div", "settings-description", group.description));
    if (group.tools.length) details.appendChild(element("div", "settings-tools", group.tools.join(" · ")));
    readers[group.id] = buildFields(details, group.fields, group.values, `${idPrefix}-${group.id}`);
    // Abgeschaltete Gruppe: übrige Felder ausgrauen (Werte bleiben erhalten)
    const enabled = details.querySelector('[data-key="enabled"] input');
    const updateEnabled = () => details.classList.toggle("disabled", enabled && !enabled.checked);
    if (enabled) enabled.addEventListener("change", updateEnabled);
    updateEnabled();
    container.appendChild(details);
  }
  return readers;
}

// Zugangsdaten (backend/api_keys.py): Das Backend schickt nur, ob ein Key gesetzt ist und woher -
// nie den Wert. Gibt eine Funktion zurück, die nur die Änderungen liest: {NAME: neuer Wert, "" = löschen}.
function buildKeys(container, keys) {
  const fields = [];
  let details = null;
  for (const key of keys) {
    if (!details || details.dataset.group !== key.group) {
      details = element("details", "settings-group");
      details.dataset.group = key.group;
      details.open = true;
      details.appendChild(element("summary", "", key.group));
      container.appendChild(details);
    }
    const id = `key-${key.name}`;
    const row = element("div", "setting setting-key");
    row.dataset.key = key.name;
    const label = element("label", "setting-label", key.label);
    label.htmlFor = id;
    const state = key.source === "env" ? ["aus Umgebungsvariable", "ok"] : key.set ? ["gespeichert", "ok"]
      : ["fehlt", "missing"];
    label.appendChild(element("span", `settings-badge ${state[1]}`, state[0]));
    const input = element("input");
    input.type = "password";
    input.id = id;
    input.autocomplete = "new-password";   // kein Ausfüllen durch den Browser
    input.spellcheck = false;
    input.disabled = key.source === "env";
    input.placeholder = key.source === "env" ? `über ${key.name} gesetzt` : key.set ? "neuer Wert ersetzt den alten" : key.name;
    row.append(label, input);
    let remove = null;
    if (key.source === "file") {
      const option = element("label", "setting-option");
      remove = element("input");
      remove.type = "checkbox";
      remove.addEventListener("change", () => { input.disabled = remove.checked; });
      option.append(remove, document.createTextNode("löschen"));
      row.appendChild(option);
    }
    if (key.help) row.appendChild(element("div", "setting-help", key.help));
    details.appendChild(row);
    fields.push({name: key.name, input, remove});
  }
  return () => {
    const changes = {};
    for (const {name, input, remove} of fields) {
      if (remove && remove.checked) changes[name] = "";
      else if (!input.disabled && input.value.trim()) changes[name] = input.value;
    }
    return changes;
  };
}

function showSettingsTab(tab) {
  settingsTab = tab;
  for (const button of settingsTabs) button.classList.toggle("active", button.dataset.tab === tab);
  for (const section of settingsBody.querySelectorAll(".settings-section")) section.hidden = section.dataset.tab !== tab;
}

function setSettingsStatus(text, isError = false) {
  settingsStatus.textContent = text;
  settingsStatus.classList.toggle("error", isError);
}

async function openSettings() {
  settingsPanel.hidden = false;
  settingsButton.classList.add("active");
  setSettingsStatus("lädt …");
  try {
    const [form, models, current] = await Promise.all([get_settings(), loadCompanionModels(), currentCompanionModel()]);
    settingsForm = form;
    companionChoice = {models: models.models, value: current};
    renderSettings();
    setSettingsStatus("");
  } catch (error) {
    setSettingsStatus(error.message, true);
  }
}

async function previewVoice(values) {
  setSettingsStatus("Probe läuft … (eine neue Stimme lädt erst herunter)");
  try {
    await preview_voice(values);
  } catch (error) {
    setSettingsStatus(error.message, true);
  }
}

function closeSettings() {
  settingsPanel.hidden = true;
  settingsButton.classList.remove("active");
  messageInput.focus();
}

async function saveSettings() {
  settingsSaveButton.disabled = true;
  try {
    const {companion, ...values} = readSettings();
    settingsForm = await save_settings(values);
    Character.setVolume(settingsForm.voice.values.volume / 100);   // Miku spricht ab jetzt so laut
    Chats.setSaved(await chat_saved());   // "Alle Chats speichern" gilt sofort auch für den laufenden
    Appearance.applyCompanion(companion.shown ? companion.side : "off");
    if (companion.model !== companionChoice.value) {
      companionChoice.value = companion.model;
      await chooseCompanionModel(companion.model);   // stellt bei Miku die Stimme um (api.select_figure)
      settingsForm = await get_settings();
    }
    if (companion.mode && Character.mikuChosen()) {   // Miku: Darstellung und Anzeige-Optionen (api.set_character)
      const before = Character.isInternal() ? "internal" : "external";
      await set_character({web_on_board: companion.web_on_board, board_input: companion.board_input});
      if (companion.mode !== before) await Character.setMode(companion.mode);
      else await Character.init();
    }
    Character.companionChanged();
    closeSettings();
    addMessage("Einstellungen gespeichert - sie gelten ab sofort.", "assistant");
  } catch (error) {
    setSettingsStatus(error.message, true);   // nichts gespeichert - Formular bleibt offen
  } finally {
    settingsSaveButton.disabled = false;
  }
}

function updateResetButton() {
  settingsResetButton.textContent = resetArmed ? "Wirklich alles zurücksetzen?" : "Standard wiederherstellen";
  settingsResetButton.classList.toggle("danger", resetArmed);
}

async function resetSettings() {
  if (!resetArmed) {
    resetArmed = true;
    updateResetButton();
    return;
  }
  try {
    settingsForm = await reset_settings();
    Appearance.applyCompanion("left");
    renderSettings();
    setSettingsStatus("Standardwerte wiederhergestellt.");
  } catch (error) {
    setSettingsStatus(error.message, true);
  }
}

settingsButton.addEventListener("click", () => (settingsPanel.hidden ? openSettings() : closeSettings()));
document.getElementById("settings-close").addEventListener("click", closeSettings);
document.getElementById("settings-cancel").addEventListener("click", closeSettings);
settingsSaveButton.addEventListener("click", saveSettings);
settingsResetButton.addEventListener("click", resetSettings);
for (const button of settingsTabs) button.addEventListener("click", () => showSettingsTab(button.dataset.tab));
settingsPanel.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    event.stopPropagation();
    closeSettings();
  }
});
