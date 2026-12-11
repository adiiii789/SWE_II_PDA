/* sleep.js - müde werden, gähnen, sich strecken, im Sitzen einschlafen und wieder aufwachen
   Teil des 3D-Assistenten (siehe viewer.html für die Ladereihenfolge).
   Alle Dateien sind klassische Skripte und teilen sich den globalen Bereich.

   Ablauf (Zustand sleep.state):
     awake   -> zu den müden Tageszeiten (SLEEP.times, room.js: currentDaytime) und nach SLEEP.yawnAfter Minuten Ruhe
                gähnt sie ab und zu oder streckt sich (Gesten "🥱 Gähnen", "🙆 Strecken" - gehen auch im Sitzen);
                die Augen werden etwas schwer (Ausdruck "sleepy")
     falling -> sitzt sie (chair.js) und ist es SLEEP.sleepAfter Minuten ruhig: Kopf sinkt, einmal nickt sie
                noch hoch, dann fallen die Augen zu (SLEEP.fallDur)
     asleep  -> schläft: Kopf gesenkt und zur Seite, langsamer Atem, "Zzz" über dem Kopf
     waking  -> jede Aktivität (chair.js: noteActivity - Chat, Klick, Taste, Antwort) weckt sie: Kopf hoch,
                blinzeln (SLEEP.wakeDur); für Gesten, Laufen usw. steht sie danach wie gewohnt auf
   Bewegung: wie beim Sitzen gibt es Clips aus Blender (Sitzen_Einschlafen, Sitzen_Schlafen als Schleife,
   Sitzen_Aufwachen; gebacken aus applySleep, bake.js) - fehlen sie, rechnet applySleep dasselbe im Code.
   Augen und "Zzz" kommen immer live aus dem Zustand. */

const SLEEP = {
  enabled: true,
  times: ["night"],          // Tageszeiten, zu denen sie müde wird ("day", "evening", "night")
  yawnAfter: 1.5,            // so viele Minuten Ruhe, dann gähnt/streckt sie sich ab und zu
  yawnEvery: [60, 150],      // Sekunden zwischen zwei Mal (zufällig dazwischen)
  sleepAfter: 6,             // so viele Minuten Ruhe, dann schläft sie im Sitzen ein (den Stuhl holt sie nach CHAIR.idleMinutes)
  fallDur: 4.5,              // Einschlafen (s)
  wakeDur: 1.8,              // Aufwachen (s)
  breath: 4.6,               // Sekunden pro Atemzug im Schlaf
  zzz: "assets/effects/zzz.svg"
};

const sleep = { state: "awake", t0: 0, amount: 0, nextYawn: 0, waiters: [], clip: false };

function sleepAmount() { return sleep.amount; }
function isAsleep() { return sleep.state === "asleep" || sleep.state === "falling"; }
function sleepClips() {
  return typeof clipLibrary !== "undefined" && CLIPS.gesturesFromBlender && !!mixer &&
         ["Sitzen_Einschlafen", "Sitzen_Schlafen", "Sitzen_Aufwachen"].every(n => clipLibrary.clips[n]);
}
/** Für clips.js: Idle-Schleife während des Schlafens. */
function sleepIdleClip() { return isAsleep() && sleep.clip ? "Sitzen_Schlafen" : null; }

/* Verlauf über t = 0..1: Einschlafen mit einmal hochnicken, Aufwachen schnell mit kurzem Hochschrecken. */
function sleepCurve(state, k) {
  if (state === "falling") return keys(k, [[0, 0], [0.38, 0.55, "inOut"], [0.52, 0.22, "out"], [1, 1, "inOut"]]);
  if (state === "waking") return keys(k, [[0, 1], [0.35, 0.15, "out"], [0.55, -0.12, "inOut"], [1, 0, "inOut"]]);
  return state === "asleep" ? 1 : 0;
}

/** Pro Bild (pose.js, nach applySit): Zustand fortschreiben, Haltung im Code, wenn kein Clip sie liefert. */
function applySleep(dt) {
  const now = performance.now() / 1000;
  if (sleep.state === "falling" || sleep.state === "waking") {
    const dur = sleep.state === "falling" ? SLEEP.fallDur : SLEEP.wakeDur;
    const k = clamp((now - sleep.t0) / dur, 0, 1);
    sleep.amount = sleepCurve(sleep.state, k);
    if (k >= 1) setSleepState(sleep.state === "falling" ? "asleep" : "awake");
  } else {
    sleep.amount = sleepCurve(sleep.state, 1);
  }
  updateZzz();
  if (sleep.clip || !rig.head) return;                       // Clip aus Blender spielt die Bewegung
  applySleepPose(sleep.amount, now);
}
/** Haltung im Schlaf (a = 0..1; negativ = kurz hochgeschreckt). Auch Vorlage der Clips (bake.js). */
function applySleepPose(a, now) {
  if (Math.abs(a) < 0.001) return;
  const br = Math.sin(2 * Math.PI * now / SLEEP.breath), deep = Math.max(0, a);
  rotate(rig.upper2, AXIS.x, 0.10 * a + 0.018 * deep * br);   // sinkt in sich zusammen, atmet langsam
  rotate(rig.upper, AXIS.x, 0.05 * a);
  rotate(rig.neck, AXIS.x, 0.20 * a);
  rotate(rig.head, AXIS.x, 0.15 * a + 0.025 * deep * br);
  rotate(rig.head, AXIS.z, 0.18 * deep);                     // Kopf fällt zur Seite
  rotate(rig.neck, AXIS.z, 0.05 * deep);
  if (rig.shoulderL) rotate(rig.shoulderL, AXIS.z, -0.05 * deep);   // Schultern hängen
  if (rig.shoulderR) rotate(rig.shoulderR, AXIS.z, 0.05 * deep);
}

function setSleepState(state) {
  sleep.state = state;
  sleep.t0 = performance.now() / 1000;
  if (state === "awake") {
    sleep.amount = 0;
    sleep.clip = false;
    const waiters = sleep.waiters.splice(0);
    waiters.forEach(fn => fn(true));
    if (typeof requestBlink === "function") requestBlink();
  }
  if (typeof updateSleepPanel === "function") updateSleepPanel();
}

/** Einschlafen (nur im Sitzen). Promise true = schläft. */
function fallAsleep() {
  if (sleep.state !== "awake" || typeof chairSeated !== "function" || getChairState() !== "seated") return Promise.resolve(false);
  sleep.clip = sleepClips() && chairSeated();               // Sitz-Clips laufen -> auch die Schlaf-Clips
  setSleepState("falling");
  if (sleep.clip) {
    playClip("Sitzen_Einschlafen", { loop: false });         // danach: Idle -> Sitzen_Schlafen (clips.js: idleClipNames)
    if (typeof markActiveAnimation === "function") markActiveAnimation(IDLE_NAME);
  }
  return new Promise(resolve => setTimeout(() => resolve(sleep.state === "asleep"), SLEEP.fallDur * 1000 + 50));
}

/** Aufwachen. Promise true, sobald sie wach ist (sofort, wenn sie schon wach ist). */
function ensureAwake() {
  if (sleep.state === "awake") return Promise.resolve(true);
  if (sleep.state !== "waking") {
    const from = sleep.state === "falling" ? Math.max(0, sleep.amount) : 1;
    setSleepState("waking");
    sleep.t0 -= (1 - from) * SLEEP.wakeDur * 0.35;          // halb eingeschlafen: schneller wach
    if (sleep.clip) {
      playClip("Sitzen_Aufwachen", { loop: false });         // danach wieder Sitzen_Idle
      if (typeof markActiveAnimation === "function") markActiveAnimation(IDLE_NAME);
    }
  }
  return new Promise(resolve => sleep.waiters.push(resolve));
}
/** Für chair.js: Aktivität weckt sie. */
function wakeOnActivity() { if (sleep.state === "falling" || sleep.state === "asleep") ensureAwake(); }

/** Ist sie gerade müde (Tageszeit + Ruhe)? Für den Ausdruck. */
function feelsTired() {
  if (!SLEEP.enabled || typeof currentDaytime !== "function" || !SLEEP.times.includes(currentDaytime())) return false;
  return performance.now() / 1000 - chair.lastActive >= SLEEP.yawnAfter * 60;
}
/** Für expressions.js: Ausdruck aus dem Schlafzustand (oder null). */
function sleepExpression() {
  if (sleep.amount > 0.01) return { name: "asleep", amount: clamp(sleep.amount, 0, 1) };
  return feelsTired() ? { name: "sleepy", amount: 0.7 } : null;
}
/** Für face.js: so weit sind die Augen im Schlaf zu (0..1). */
function sleepEyeClose() {
  const a = sleep.amount;
  if (sleep.state === "falling") return clamp((a - 0.15) / 0.6, 0, 1) ** 1.5;   // Lider werden schwer, dann zu
  if (sleep.state === "waking") return clamp(a / 0.5, 0, 1);
  return sleep.state === "asleep" ? 1 : 0;
}

/* ---- Gähnen und Strecken (Gesten; gehen auch im Sitzen - dann im Code über der Sitzhaltung) ---- */
function yawnGesture(t, g) {
  const w = g.env(0.05, { attack: 0.5, release: 0.6 });
  const mouth = keys(t, [[0, 0], [0.18, 0.2], [0.45, 1, "inOut"], [0.72, 1], [0.9, 0, "inOut"], [1, 0]]);
  // Kopf erst in den Nacken, Schultern hoch, Oberkörper etwas zurück
  turnHead(0, -0.30 * mouth, 0.05 * mouth);
  rotate(rig.upper2, AXIS.x, -0.06 * mouth);
  if (rig.shoulderL) rotate(rig.shoulderL, AXIS.z, 0.06 * mouth);
  if (rig.shoulderR) rotate(rig.shoulderR, AXIS.z, -0.06 * mouth);
  // rechte Hand vor den Mund (Handrücken nach vorn)
  const cover = keys(t, [[0, 0], [0.22, 0], [0.42, 1, "inOut"], [0.78, 1], [0.95, 0, "inOut"], [1, 0]]);
  if (cover > 0.001 && rig.head) {
    const p = rig.head.getWorldPosition(new THREE.Vector3()).add(toWorldDir(dir(-0.015, -0.005, 0.12), new THREE.Vector3()));
    reachTo("R", p, cover * w, dir(-0.6, -0.5, -0.4));
    hand("R", "relaxed", cover * w);
    orientPalm("R", dir(0.1, 0.1, -1), cover * w);
  }
}
function stretchGesture(t, g) {
  const up = keys(t, [[0, 0], [0.12, 0], [0.38, 1, "inOut"], [0.7, 1], [0.92, 0, "inOut"], [1, 0]]);
  const w = g.env(0.05, { attack: 0.6, release: 0.6 });
  rotate(rig.upper, AXIS.x, -0.08 * up);                     // nach hinten strecken
  rotate(rig.upper2, AXIS.x, -0.06 * up);
  turnHead(0, -0.18 * up, 0);
  if (up > 0.001 && rig.head) {
    const top = rig.head.getWorldPosition(new THREE.Vector3());
    for (const [side, sx] of [["L", 1], ["R", -1]]) {
      const p = top.clone().add(toWorldDir(dir(0.10 * sx, 0.30, -0.04), new THREE.Vector3()));
      reachTo(side, p, up * w, dir(0.8 * sx, 0.1, -0.5));
      hand(side, "open", up * w);
      orientPalm(side, dir(0, 1, 0), up * w);                 // Handflächen nach oben
    }
  }
}

/* ---- "Zzz" über dem Kopf (Bild: SLEEP.zzz, Bewegung in viewer.css) ---- */
let zzzEl = null;
function updateZzz() {
  const show = sleep.state === "asleep" && !!modelRoot && typeof renderer !== "undefined" && !!renderer && !(typeof stageState !== "undefined" && stageState.debugCamera);
  if (!zzzEl) {
    if (!show) return;
    zzzEl = document.createElement("div");
    zzzEl.id = "zzz";
    for (let i = 0; i < 3; i++) {
      const img = document.createElement("img");
      img.src = SLEEP.zzz; img.alt = ""; img.style.animationDelay = (i * 1.1) + "s";
      zzzEl.appendChild(img);
    }
    document.body.appendChild(zzzEl);
  }
  zzzEl.classList.toggle("on", show);
  if (!show || !rig.head || typeof camera === "undefined" || typeof renderer === "undefined" || !renderer) return;
  const p = rig.head.getWorldPosition(new THREE.Vector3()).add(toWorldDir(dir(-0.10, 0.16, 0), new THREE.Vector3())).project(camera);
  const r = renderer.domElement.getBoundingClientRect();
  const headTop = rig.head.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.25, 0)).project(camera);
  const size = Math.max(16, Math.abs(p.y - headTop.y) / 2 * r.height);     // mit der Figur skaliert
  zzzEl.style.left = (r.left + (p.x + 1) / 2 * r.width) + "px";
  zzzEl.style.top = (r.top + (1 - p.y) / 2 * r.height) + "px";
  zzzEl.style.setProperty("--zzz", size.toFixed(0) + "px");
}

/* ---- Wann: pro Sekunde prüfen ---- */
function sleepTick() {
  if (!SLEEP.enabled || !modelRoot || document.hidden || MODE === "companion" || sleep.state !== "awake") return;
  if (typeof currentDaytime !== "function" || !SLEEP.times.includes(currentDaytime())) return;
  const now = performance.now() / 1000, idleFor = now - chair.lastActive;
  const free = (idleEnabled || idleClipActive()) && !gesture && !walk.target && walk.mode === "none" &&
               !(typeof isSpeaking === "function" && isSpeaking()) && !(typeof PDA !== "undefined" && PDA.saying) &&
               !(typeof room !== "undefined" && (room.pushing || room.fetching || room.drag)) && !stageState.debugCamera;
  if (!free) return;
  const state = getChairState();
  if (state === "seated" && idleFor >= SLEEP.sleepAfter * 60) {
    if (typeof readingActive === "function" && readingActive()) { stopReading(); return; }   // erst das Buch weg
    if (typeof reading !== "undefined" && reading.state !== "none") return;
    fallAsleep();
    return;
  }
  if (state !== "none" && state !== "ready" && state !== "seated") return;   // holt gerade den Stuhl o. ä.
  if (idleFor >= SLEEP.yawnAfter * 60 && now >= sleep.nextYawn) {
    const [a, b] = SLEEP.yawnEvery;
    sleep.nextYawn = now + a + Math.random() * (b - a);
    if (sleep.nextYawn - now > 0 && Math.random() < 0.35 && GESTURES["🙆 Strecken"]) playTiredGesture("🙆 Strecken");
    else playTiredGesture("🥱 Gähnen");
  }
}
/** Gähnen/Strecken von selbst - zählt nicht als Aktivität (sonst schliefe sie nie ein). */
function playTiredGesture(name) {
  const last = chair.lastActive;
  playGesture(name);
  chair.lastActive = last;
}

/* ---- Panel-Abschnitt (unter "🪑 Stuhl") ---- */
let sleepPanel = null;
function buildSleepSection(panel) {
  const anchor = document.getElementById("anim-heading");
  const add = el => panel.insertBefore(el, anchor);
  add(makeHeading("😴 Müde und schlafen"));
  const sleepBtn = document.createElement("button");
  sleepBtn.onclick = async () => {
    if (isAsleep()) { noteActivity(); return; }               // weckt sie
    if (getChairState() !== "seated") { if (!(await chairSitDown())) return; }
    fallAsleep();
  };
  add(sleepBtn);
  add(makeToggle("Nachts müde", () => SLEEP.enabled, on => { SLEEP.enabled = on; if (!on) noteActivity(); }));
  const status = document.createElement("div");
  status.style.cssText = "font-size:1.2vh;opacity:0.7;margin:0.2vh 0 0.6vh 0;";
  add(status);
  sleepPanel = { sleepBtn, status };
  updateSleepPanel();
}
function updateSleepPanel() {
  if (!sleepPanel) return;
  sleepPanel.sleepBtn.textContent = isAsleep() ? "⏰ Aufwecken" : "😴 Hinsetzen und einschlafen";
  const names = { awake: "wach", falling: "schläft ein …", asleep: "schläft", waking: "wacht auf …" };
  const tired = feelsTired() ? " (müde)" : "";
  sleepPanel.status.textContent = "Zustand: " + names[sleep.state] + (sleep.state === "awake" ? tired : "") +
    " · schläft nach " + SLEEP.sleepAfter + " min Ruhe ein (nur " + SLEEP.times.join("/") + ")";
}

(function setupSleep() {
  setInterval(() => { sleepTick(); updateSleepPanel(); }, 1000);
})();
