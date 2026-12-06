// Eingaben in HTML, das das Sprachmodell mit show_on_board zeigt (backend/integrations/board.py, aus der Toolbar:
// viewer/js/assistant.js hookBoardInput). Läuft als einziges Skript der Seite (Nonce in der Content-Security-
// Policy) - das HTML des Modells selbst darf keine Skripte ausführen. Was man antippt oder eingibt, geht als
// {source: "eve-view", action: "board_input", text} an die Seite darüber: das Popup (frontend/popup.js) bzw. die
// Miku-Bühne, die es ans Popup weiterreicht. Das Popup schickt es als Chat-Nachricht des Nutzers an die KI.
//   Antippen:  Knöpfe, Links, Elemente mit data-action    -> "Auf dem Board angetippt: „…“. Eingaben: …"
//   Eingeben:  Enter in einem Feld                         -> "Auf dem Board eingegeben: …"
//   Auswählen: Häkchen/Auswahl ohne Knopf daneben           -> "Auf dem Board gewählt: …"
// Passwortfelder werden nie übertragen; Links öffnen sich nicht.
(function () {
  var MAX_VALUE = 500, MAX_LABEL = 80, MIN_GAP_MS = 600;
  var TAP = "button, a, input[type=button], input[type=submit], [data-action]";
  var FIELDS = "input, textarea, select";
  var sentAt = 0;
  function short(s, n) {
    s = String(s || "").replace(/\s+/g, " ").trim();
    return s.length > n ? s.slice(0, n) + "…" : s;
  }
  function isButtonInput(el) { return /^(button|submit|reset|image|hidden)$/i.test(el.type || ""); }
  function labelOf(el) {
    return short(el.getAttribute("data-action") || (el.tagName === "INPUT" ? el.value : el.textContent) ||
                 el.getAttribute("aria-label") || el.title || el.getAttribute("href"), MAX_LABEL);
  }
  function fieldName(el, i) {
    var byFor = el.id ? document.querySelector('label[for="' + el.id.replace(/"/g, "") + '"]') : null;
    var wrap = el.closest("label");
    return short(el.name || (byFor && byFor.textContent) || (wrap && wrap.textContent) || el.placeholder ||
                 el.getAttribute("aria-label") || "Feld " + (i + 1), MAX_LABEL);
  }
  function selected(el) {
    return Array.prototype.map.call(el.selectedOptions, function (o) { return o.textContent.trim(); }).join(", ");
  }
  function fieldsOf(el) {
    var scope = el.closest("form") || document, out = [];
    Array.prototype.forEach.call(scope.querySelectorAll(FIELDS), function (f, i) {
      if (isButtonInput(f) || f.type === "password") return;
      if (f.type === "checkbox" || f.type === "radio") {
        if (f.checked) out.push(fieldName(f, i) + ": ✓" + (f.value && f.value !== "on" ? " " + short(f.value, 60) : ""));
        return;
      }
      var value = f.tagName === "SELECT" ? selected(f) : f.value;
      if (String(value || "").trim()) out.push(fieldName(f, i) + ": „" + short(value, MAX_VALUE) + "“");
    });
    return out;
  }
  function send(text, el) {
    var now = Date.now();
    if (now - sentAt < MIN_GAP_MS) return;            // Doppelklick = eine Nachricht
    sentAt = now;
    if (el && el.style) {                             // kurz aufleuchten: "ist angekommen"
      var old = el.style.outline;
      el.style.outline = "3px solid #3fb9d6";
      setTimeout(function () { el.style.outline = old; }, 450);
    }
    window.parent.postMessage({source: "eve-view", action: "board_input", text: text}, "*");
  }
  document.addEventListener("click", function (e) {
    var el = e.target.closest ? e.target.closest(TAP) : null;
    if (!el) return;
    e.preventDefault();
    var fields = fieldsOf(el);
    send("Auf dem Board angetippt: „" + (labelOf(el) || "Knopf") + "“" +
         (fields.length ? ". Eingaben: " + fields.join(", ") : ""), el);
  }, true);
  document.addEventListener("keydown", function (e) {
    var el = e.target;
    if (e.key !== "Enter" || !el.matches || !el.matches("input") || isButtonInput(el)) return;
    e.preventDefault();
    var fields = fieldsOf(el);
    if (fields.length) send("Auf dem Board eingegeben: " + fields.join(", "), el);
  }, true);
  document.addEventListener("submit", function (e) { e.preventDefault(); }, true);
  document.addEventListener("change", function (e) {
    var el = e.target;
    if (!el.matches || !el.matches("select, input[type=checkbox], input[type=radio]")) return;
    if ((el.closest("form") || document).querySelector(TAP)) return;   // es gibt einen Knopf - der schickt alles
    var i = Array.prototype.indexOf.call(document.querySelectorAll(FIELDS), el);
    var value = el.tagName === "SELECT" ? selected(el)
      : (el.checked ? "✓" : "nicht mehr ✓") + (el.value && el.value !== "on" ? " " + short(el.value, 60) : "");
    send("Auf dem Board gewählt: " + fieldName(el, i) + ": " + value, el);
  }, true);
})();
