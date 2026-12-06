/* core.js - Gemeinsame Variablen (Szene, Kamera) und Chat
   Teil des 3D-Assistenten (siehe viewer.html für die Ladereihenfolge).
   Alle Dateien sind klassische Skripte und teilen sich den globalen Bereich. */

/* -------------------------
   Globals & Chat handling
   ------------------------- */
const MODE = (new URLSearchParams(location.search).get("mode") || "window").toLowerCase();
// Im PDA: "stage" (Bühne im Popup) oder "companion" (Begleiter neben dem Popup) - siehe pda.js.
// Den Chat zeigt dann das Popup; Nachrichten aus dem Viewer gehen dorthin.
const PDA_HOST = MODE === "stage" || MODE === "companion";
if (PDA_HOST) document.body.classList.add("pda", "pda-" + MODE);
// Position und Größe des Chats setzt stage.js (Streifen unter dem Board)

let scene, camera, renderer, outlineEffect;   // mixer: siehe clips.js
const morphMeshes = []; // alle Meshes mit MorphTargets

// Chat
const chatInput = document.getElementById("chat-input");
const chatMessages = document.getElementById("chat-messages");

chatInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && chatInput.value.trim() !== "") {
    const message = chatInput.value.trim();
    chatInput.value = "";
    sendChatMessage(message);
  }
});

/** Nachricht des Nutzers (getippt oder gesprochen): anzeigen, dann antwortet die KI
    (assistant.js). Ohne KI spricht die Figur den Text selbst. */
function sendChatMessage(message) {
  if (PDA_HOST) { pdaSendUserMessage(message); return; }   // der Chat gehört dem PDA (pda.js)
  // [Aktionen] werden nicht angezeigt, sondern ausgeführt (actions.js)
  const shown = typeof stripActions === "function" ? stripActions(message) : message;
  if (shown) addMessage("Du", shown);
  if (shown && typeof shareChat === "function") shareChat("Du", shown);   // Fenster und Popup synchron
  if (typeof askAssistant === "function" && askAssistant(message)) return;
  if (typeof runActions === "function") runActions(message);
  else speak(message);
}

function addMessage(sender, text) {
  const messageElem = document.createElement("div");
  // Sprechblase je Absender (viewer.css): eigene rechts, Miku links, Hinweise (⚠) mittig
  messageElem.className = "chat-msg " + (sender === "Du" ? "me" : sender === "⚠" ? "sys" : "bot");
  const name = document.createElement("strong");
  name.textContent = sender + ": ";
  messageElem.append(name, document.createTextNode(text));   // kein HTML aus Nutzertext
  chatMessages.appendChild(messageElem);
  chatMessages.scrollTop = chatMessages.scrollHeight;
  return messageElem;
}
