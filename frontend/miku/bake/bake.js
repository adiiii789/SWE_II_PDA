/* bake.js - Prozedurale Animationen des Viewers (Idle, Laufen, Gesten, Sitzen) Bild für Bild aufzeichnen
   PDA-Fassung (frontend/miku/bake/): wie in der Toolbar (scripts/_a3d/viewer/bake/), aber mit dem Modell aus
   assets/models/miku/ und den Clips für Stuhl und Sitzen (sit.js, chair.js). Gestartet wird sie mit
   bake_pda.py (daneben), das bake_to_blend.py der Toolbar auf diesen Ordner und die .blend hier lenkt.
   Wird in einem unsichtbaren Browser geöffnet (bake.html). Die Seite lädt dieselben Skripte wie der Viewer, aber ohne Renderer, Bühne und
   Panel, rechnet die Posen mit fester Bildrate und einer virtuellen Uhr (deterministisch) und
   schickt die Knochen-Transformationen als JSON an das Python-Skript. Das schreibt sie als
   Actions in die Blender-Datei (blend_import_bake.py).

   Aufgezeichnet wird die lokale Drehung/Position jedes Knochens (Elternraum der GLB), dazu
   für die Fuß-IK-Knochen von MMD (LegIK.L/R) die Lage, die den Knöchel genau dorthin setzt,
   wo die Fuß-IK des Viewers ihn hatte. Haar-, Rock-, Krawatten- und Ärmelknochen
   (Physik, physics.js) werden mit aufgezeichnet, solange BAKE.physics an ist - siehe README
   "Viewer-Animationen nach Blender übertragen". */

const MODEL_URL = "../assets/models/miku/model.glb";

const BAKE = {
  fps: 30,            // Bilder pro Sekunde (Blender-Szene steht auf 30)
  substeps: 2,        // Simulationsschritte pro Bild (Federn, Fuß-IK rechnen feiner)
  warmup: 4.0,        // Sekunden ruhiges Idle vor jeder Aufnahme (Federn einschwingen)
  settle: 0.6,        // Sekunden nach dem Ende einer Geste (Nachschwingen)
  loopBlend: 12,      // Bilder, über die der Anfang einer Schleife an ihr Ende angeglichen wird
  seed: 1234,         // Startwert des Zufalls (gleiches Ergebnis bei jedem Lauf)
  tolerance: 1e-4,    // ab dieser Abweichung von der Ruhepose gilt ein Knochen als bewegt
  // Knochen, deren Weltposition zur Kontrolle mitgeschickt wird (Blender vergleicht nach dem Import)
  check: ["Head", "Wrist.L", "Wrist.R", "Ankle.L", "Ankle.R", "Toe.L", "Knee.L", "Middle1.R", "SkirtFront.L", "Sleeve.L"],
  // Haare und Krawatte (physics.js) mit aufzeichnen? Aus: Der Viewer rechnet sie live auf die Clip-Pose,
  // gebackene Haarbewegung käme doppelt dazu (und machte 40 % der Keys aus). Rock und Ärmel
  // (cloth.js) werden immer aufgezeichnet.
  physics: false
};

/* ---- Deterministische Umgebung: Zufall mit Startwert, virtuelle Uhr --------------- */
(function seedRandom(seed) {
  let a = seed >>> 0;
  Math.random = function () {                         // mulberry32
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
})(BAKE.seed);
let nowMs = 0;
performance.now = () => nowMs;

const logLines = [];
const statusEl = document.getElementById("status");
function log(...args) {
  const line = args.map(a => (typeof a === "string" ? a : JSON.stringify(a))).join(" ");
  logLines.push(line);
  statusEl.textContent += "\n" + line;
}
for (const k of ["log", "warn", "error"]) {
  const orig = console[k].bind(console);
  console[k] = (...a) => { orig(...a); log(k.toUpperCase() + ":", ...a.map(x => {
    if (typeof x !== "object" || x === null) return String(x);
    try { return JSON.stringify(x); } catch (e) { return String(x); }
  })); };
}
async function send(path, data) {
  await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
}
window.onerror = (msg, src, line, col, err) => {
  send("/bake/result", { error: String(msg) + " @" + src + ":" + line, stack: err && err.stack, log: logLines });
};

/* ---- Hilfen ----------------------------------------------------------------------- */
const ORIG_IDLE = Object.assign({}, IDLE);
let origNames = new Map();          // Bone -> Name im glTF (GLTFLoader entfernt Punkte: "Arm.L" -> "ArmL")
const restWorld = new Map(), restWorldInv = new Map();
let recordBones = [];               // Knochen, die aufgezeichnet werden (ohne Physik-Ketten)
let ikBones = {};                   // "L"/"R" -> LegIK-Knochen

function nameOf(bone) { return origNames.get(bone) || bone.name; }

/** Ruhiges Idle: nur Atmen (optional), kein Wiegen, Umschauen, Standbeinwechsel, keine Eigenheiten */
function quiet(breath) {
  Object.assign(IDLE, ORIG_IDLE);
  IDLE.sway = 0; IDLE.armSway = 0; IDLE.fidgetAmount = 0;
  if (!breath) { IDLE.breathChest = 0; IDLE.breathShoulder = 0; }
  look.next = 1e12; look.saccade.next = 1e12;
  stance.next = 1e12; stance.target = 0;
  fidget.next = 1e12;
}
/** Volles Idle wie im Viewer (Umschauen, Standbein wechseln, Eigenheiten) */
function lively() {
  Object.assign(IDLE, ORIG_IDLE);
  look.next = 0; look.saccade.next = 0;
  stance.next = 0.5; fidget.next = 2;
}
/** Ruhiges Idle als Grundlage für den Viewer: Atmen, Wiegen, Armpendeln - kein Standbeinwechsel,
    keine Eigenheiten, kein Umschauen */
function calm() {
  quiet(true);
  IDLE.sway = ORIG_IDLE.sway; IDLE.armSway = ORIG_IDLE.armSway;
}
/** Lebendiges Idle für den Viewer: wie lively(), aber ohne Umschauen und Augen - Blick und Maus
    rechnet der Viewer live obendrauf (sonst doppelt). Standbein und Eigenheiten starten erst
    nach dem Einschwingen, damit die Schleife neutral beginnt. */
function livelyNoLook() {
  Object.assign(IDLE, ORIG_IDLE);
  look.next = 1e12; look.saccade.next = 1e12;
  stance.next = 1e12; fidget.next = 1e12;
}
function livelyStart() {
  const now = performance.now() / 1000;
  stance.next = now + 1.5; fidget.next = now + 5;
}

/** Alles auf Anfang: Ruhepose, Federn, Füße, Blick, Geste, Laufen */
function resetState() {
  gesture = null;
  for (const k of Object.keys(followState)) delete followState[k];
  resetToRestPose();
  modelRoot.position.set(0, 0, 0); modelRoot.rotation.set(0, 0, 0);
  modelRoot.updateMatrixWorld(true);
  Object.assign(walk, { mode: "none", weight: 0, yaw: 0, speed: 0, target: null, place: 0, phase: 0, classic: 0 });
  walk.yawVel.v = 0; walk.tread.set(0, 0, 0);
  Object.assign(feet, { ready: false, hasBody: false, timer: 0, next: "L", shift: 0, drop: 0,
                        phase: 0, armPhase: 0, forePhase: 0, lift: 0 });
  feet.shiftV.v = 0; feet.armV.v = 0; feet.foreV.v = 0; feet.vel.set(0, 0, 0);
  Object.assign(stance, { s: 0, target: 0, next: 1e12, bias: null }); stance.v.v = 0;
  Object.assign(fidget, { type: null, t0: 0, next: 1e12, v: 0, heel: 0, side: 1 });
  Object.assign(look, { yaw: 0, pitch: 0, roll: 0, bodyYaw: 0, bodyPitch: 0, tYaw: 0, tPitch: 0, tRoll: 0,
                        eyeYaw: 0, eyePitch: 0, next: 1e12, focus: null, lastYaw: 0, v: {} });
  Object.assign(look.saccade, { yaw: 0, pitch: 0, next: 1e12, curYaw: 0, curPitch: 0 });
  Object.assign(pet, { energy: 0, active: false, since: 0, until: 0, lastStroke: -1e9, weight: 0,
                       roll: 0, lastX: null, lastY: null, lastT: 0, vx: 0, circle: null });
  pet.vel.v = 0;
  handTargets.L = handTargets.R = null; followTight.L = followTight.R = 0;
  expr.gesture = null;
  idleEnabled = true; idleWeight = 1; clipWeight = 0;
  headFollow = false;
  WALK.classic = true;
  physicsAccumulator = 0;
  if (physicsInitialized) resetPhysics();
  if (cloth) for (const p of cloth.panels) p.dodge = null;   // Rock: Ausweichlage des letzten Bildes vergessen (cloth.js)
  setSeated(false);                                          // Sitzen (sit.js) und Stuhl tragen (chair.js) aus
  chair.holding = false; chair.carry = 0;
  sleep.state = "awake"; sleep.amount = 0; sleep.clip = false;   // wach (sleep.js)
  reading.state = "none"; reading.amount = 0; reading.clip = false; reading.pageT0 = -1;   // liest nicht (read.js)
}

function step(dt) {
  nowMs += dt * 1000;
  updatePose(dt);
  modelRoot.updateMatrixWorld(true);
}
function run(seconds) {
  const dt = 1 / (BAKE.fps * BAKE.substeps);
  const n = Math.round(seconds * BAKE.fps * BAKE.substeps);
  for (let i = 0; i < n; i++) step(dt);
}

/* Fuß-IK-Knochen (MMD): LegIK so legen, dass er die Bewegung des Knöchels mitmacht.
   Dann landet sein Kopf auf dem Knöchel und ToeIK (sein Kind) auf der Fußspitze -
   die IK in Blender stellt das Bein genauso, wie es hier steht. */
const _mA = new THREE.Matrix4(), _mB = new THREE.Matrix4();
const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
function ikLocal(side) {
  const ankle = rig["ankle" + side], ik = ikBones[side];
  _mA.copy(ankle.matrixWorld).multiply(restWorldInv.get(ankle)).multiply(restWorld.get(ik));
  _mB.copy(ik.parent.matrixWorld).invert().multiply(_mA);
  _mB.decompose(_p, _q, _s);
  return { q: [_q.x, _q.y, _q.z, _q.w], p: [_p.x, _p.y, _p.z] };
}

/* Knie als Scharnier: Die Zwei-Knochen-IK des Viewers (solveLimb) dreht das Knie auf kürzestem
   Weg zum Ziel - dabei bekommt es meist ein paar Grad Dreh-/Seitenanteil. Das MMD-Rig in Blender
   erlaubt dem Knie aber nur die Beugung um seine lokale X-Achse (IK-Limit). Hier werden Ober-
   und Unterschenkel so um ihre eigene Achse gedreht, dass das Knie eine reine X-Beugung wird;
   Knie- und Knöchelposition sowie die Fußdrehung bleiben exakt erhalten. So stellt die IK in
   Blender das Bein genauso wie der Viewer. */
const _V = THREE.Vector3, _Q = THREE.Quaternion;
let hingeInexact = 0;                     // Bilder, in denen das nur näherungsweise ging (je Clip gezählt)
function setWorldQuaternion(bone, q) {
  bone.parent.getWorldQuaternion(_pq);
  bone.quaternion.copy(_pq.invert().multiply(q));
  bone.updateMatrixWorld(true);
}
function hingeFixLeg(side) {
  const thigh = rig["leg" + side], knee = rig["knee" + side], ankle = rig["ankle" + side];
  if (!thigh || !knee || !ankle) return;
  const hip = thigh.getWorldPosition(new _V()), kp = knee.getWorldPosition(new _V()), ap = ankle.getWorldPosition(new _V());
  const u = kp.clone().sub(hip).normalize(), s = ap.clone().sub(kp).normalize();
  const T = thigh.getWorldQuaternion(new _Q()), K = knee.getWorldQuaternion(new _Q()), A = ankle.getWorldQuaternion(new _Q());
  const R0 = new _Q().fromArray(restLocalOf(knee).q);               // Ruhelage des Knies im Oberschenkelraum
  const a = new _V(1, 0, 0).applyQuaternion(T.clone().multiply(R0)); // Scharnierachse laut Oberschenkel
  const b = new _V(1, 0, 0).applyQuaternion(K);                      // Scharnierachse laut Knie (senkrecht zu s)
  // Gesucht: Drehung psi des Unterschenkels um s, so dass seine Achse denselben Winkel zu u hat wie a
  const cosA = u.dot(a);
  const c1 = u.dot(b), c2 = u.dot(new _V().crossVectors(s, b));
  const R = Math.hypot(c1, c2);
  if (R < 1e-6) return;                                              // Bein gestreckt: nichts zu tun
  const wrap = x => Math.atan2(Math.sin(x), Math.cos(x));
  const psi0 = Math.atan2(c2, c1);
  let psi;
  if (Math.abs(cosA) <= R) {
    const d = Math.acos(cosA / R);
    psi = [wrap(psi0 + d), wrap(psi0 - d)].sort((p, q) => Math.abs(p) - Math.abs(q))[0];
  } else {                                                           // keine exakte Lösung: so nah wie möglich
    psi = cosA >= 0 ? wrap(psi0) : wrap(psi0 + Math.PI);
    hingeInexact++;
  }
  const x = b.clone().applyAxisAngle(s, psi);                        // gemeinsame Scharnierachse
  // Oberschenkel um seine Achse drehen, bis a auf x liegt
  const pa = a.clone().addScaledVector(u, -a.dot(u)).normalize(), px = x.clone().addScaledVector(u, -x.dot(u)).normalize();
  const phi = Math.atan2(new _V().crossVectors(pa, px).dot(u), pa.dot(px));
  applyWorldRotation(thigh, new _Q().setFromAxisAngle(u, phi));
  setWorldQuaternion(knee, new _Q().setFromAxisAngle(s, psi).multiply(K));
  setWorldQuaternion(ankle, A);                                      // Fuß behält seine Drehung
}

/** Ein Bild aufnehmen: lokale Drehung/Position aller aufzuzeichnenden Knochen */
function sample(rec) {
  hingeFixLeg("L"); hingeFixLeg("R");
  for (const b of recordBones) {
    const r = rec.bones.get(b);
    let q = b.quaternion, p = b.position;
    if (b === ikBones.L || b === ikBones.R) {
      const l = ikLocal(b === ikBones.L ? "L" : "R");
      r.q.push(...l.q); r.p.push(...l.p);
    } else {
      r.q.push(q.x, q.y, q.z, q.w); r.p.push(p.x, p.y, p.z);
    }
  }
  const chk = [];
  for (const name of BAKE.check) {
    const b = boneByName(name);
    if (!b) { chk.push(null); continue; }
    b.getWorldPosition(_p); chk.push([_p.x, _p.y, _p.z]);
  }
  rec.check.push(chk);
  rec.frames++;
}

function newRecording() {
  const rec = { frames: 0, bones: new Map(), check: [] };
  for (const b of recordBones) rec.bones.set(b, { q: [], p: [] });
  return rec;
}

/** Schleife schließen: die ersten loopBlend Bilder werden vom Ende her angeglichen
    (Bild 0 = Bild N), danach ein Schlussbild angehängt, das Bild 0 gleicht. */
function closeLoop(rec, N, blend = BAKE.loopBlend) {
  const M = Math.min(blend, Math.floor(N / 3));
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
  for (const r of rec.bones.values()) {
    for (let i = 0; i < M; i++) {
      const x = (i + 0.5) / M, a = 1 - x * x * (3 - 2 * x);     // 1 -> 0 (weich)
      const j = i + N;
      qa.fromArray(r.q, i * 4); qb.fromArray(r.q, j * 4);
      qa.slerp(qb, a); qa.toArray(r.q, i * 4);
      for (let k = 0; k < 3; k++) r.p[i * 3 + k] += (r.p[j * 3 + k] - r.p[i * 3 + k]) * a;
    }
    r.q.length = N * 4; r.p.length = N * 3;
    r.q.push(...r.q.slice(0, 4)); r.p.push(...r.p.slice(0, 3));
  }
  rec.check.length = N; rec.check.push(rec.check[0]);
  for (let i = 0; i < M; i++) rec.check[i] = rec.check[i].map(() => null);   // angeglichene Bilder nicht prüfen
  rec.check[N] = rec.check[0];
  rec.frames = N + 1;
}

/** Aufzeichnung in das Ausgabeformat: nur bewegte Knochen, gerundet */
function finish(rec, name, category, loop) {
  const tol = BAKE.tolerance, bones = {};
  let moved = 0;
  for (const [b, r] of rec.bones) {
    const rest = restLocalOf(b);
    let movedQ = false, movedP = false;
    for (let i = 0; i < rec.frames && !(movedQ && movedP); i++) {
      // Quaternion und ihr Negativ sind dieselbe Drehung
      const dot = r.q[i * 4] * rest.q[0] + r.q[i * 4 + 1] * rest.q[1] + r.q[i * 4 + 2] * rest.q[2] + r.q[i * 4 + 3] * rest.q[3];
      if (1 - Math.abs(dot) > tol * tol) movedQ = true;
      for (let k = 0; k < 3; k++) if (Math.abs(r.p[i * 3 + k] - rest.p[k]) > tol) movedP = true;
    }
    // Unbewegte Knochen bekommen null (= Ruhelage der GLB) - sie werden trotzdem gekeyt, damit
    // jede Action in Blender für sich vollständig ist (keine Reste der vorher gezeigten Action)
    if (movedQ || movedP) moved++;
    const round = v => Math.round(v * 1e6) / 1e6;
    bones[nameOf(b)] = { q: movedQ ? r.q.map(round) : null, p: movedP ? r.p.map(round) : null };
  }
  log(`  ${name}: ${rec.frames} Bilder, ${moved} bewegte Knochen` +
      (hingeInexact ? ` (Knie-Scharnier in ${hingeInexact} Bildern nur angenähert)` : ""));
  hingeInexact = 0;
  return { name, category, loop, frames: rec.frames, bones,
           check: rec.check.map(f => f.map(p => p && p.map(v => Math.round(v * 1e5) / 1e5))) };
}
const restLocal = new Map();
function restLocalOf(b) { return restLocal.get(b); }

/* ---- Die Aufnahmen --------------------------------------------------------------- */

function recordGesture(gestureName, category) {
  const def = GESTURES[gestureName];
  resetState(); quiet(true); run(BAKE.warmup);
  const rec = newRecording();
  const N = Math.round((def.dur + BAKE.settle) * BAKE.fps);
  playGesture(gestureName);
  sample(rec);
  for (let i = 1; i < N; i++) { run(1 / BAKE.fps); sample(rec); }
  const clipName = gestureClipName(gestureName);
  return finish(rec, clipName, clipName.split("_")[0] || category, false);
}

/** Nahtlose Schleife. opts.blend: Bilder, über die das Ende in den Anfang übergeht
    (Standard BAKE.loopBlend); opts.start: nach dem Einschwingen aufgerufen. */
function recordLoop(name, category, cycles, periodFrames, setup, opts = {}) {
  const blend = opts.blend || BAKE.loopBlend;
  resetState(); setup(); run(BAKE.warmup);
  if (opts.start) opts.start();
  const rec = newRecording();
  const N = Math.round(cycles * periodFrames);
  for (let i = 0; i < N + blend; i++) { if (i) run(1 / BAKE.fps); sample(rec); }
  closeLoop(rec, N, blend);
  return finish(rec, name, category, true);
}

function recordFree(name, category, seconds, setup, start) {
  resetState(); setup(); run(BAKE.warmup);
  if (start) start();                     // z. B. Streicheln auslösen - erst nach dem Einschwingen
  const rec = newRecording();
  const N = Math.round(seconds * BAKE.fps);
  for (let i = 0; i < N; i++) { if (i) run(1 / BAKE.fps); sample(rec); }
  return finish(rec, name, category, false);
}

function bakeAll(only) {
  const clips = [];
  const want = name => !only || only.some(o => name.toLowerCase().includes(o.toLowerCase()));
  const add = c => { if (c) clips.push(c); };

  // Idle-Clips: der Viewer spielt alle "Idle_*" nacheinander (Namensreihenfolge, clips.js).
  // Umschauen und Augen sind nicht drin - die rechnet der Viewer live (Maus, Blickziele).
  // Ruhig: zwei Atemzüge (Periode 4.2 s = 126 Bilder) mit Wiegen, weich geschlossen
  const breathFrames = IDLE.breathPeriod * BAKE.fps;
  if (want("Idle_Atmen")) add(recordLoop("Idle_Atmen", "Idle", 2, breathFrames, () => calm(), { blend: 24 }));
  // Lebendig: 30 s mit Standbeinwechseln und Eigenheiten; beginnt neutral, die letzten
  // 1.5 s gehen weich in den Anfang über (nahtlose Schleife)
  if (want("Idle_Lebendig")) add(recordLoop("Idle_Lebendig", "Idle", 1, 30 * BAKE.fps, () => livelyNoLook(),
    { blend: 45, start: livelyStart }));

  // Laufen auf der Stelle (alte Laufanimation): ein Doppelschritt = 2/cadence s;
  // bei 1.8 Schritten/s sind drei Doppelschritte genau 100 Bilder
  const stepFrames = 2 / WALK.cadence * BAKE.fps;
  const cycles = [1, 2, 3, 4, 5, 6].find(c => Math.abs(c * stepFrames - Math.round(c * stepFrames)) < 1e-6) || 3;
  if (want("Laufen_Klassisch")) add(recordLoop("Laufen_Klassisch", "Laufen", cycles, stepFrames,
    () => { quiet(false); walk.mode = "place"; WALK.classic = true; }));
  if (want("Laufen_Schritte")) add(recordLoop("Laufen_Schritte", "Laufen", cycles, stepFrames,
    () => { quiet(false); walk.mode = "place"; WALK.classic = false; }));

  // Gesten und Moderation (gestures.js); interne Board-Gesten unter "Board"
  for (const [title, group] of Object.entries(GESTURE_GROUPS)) {
    const category = title.includes("Moderation") ? "Moderation" : "Geste";
    for (const [gname, def] of Object.entries(group)) {
      if (def.clip) continue;                // eigener Clip-Name: gehört zu einem Ablauf, unten einzeln
      const cat = def.internal ? "Board" : category;
      if (want(gestureClipName(gname))) add(recordGesture(gname, cat));
    }
  }
  // Streicheln (pet.js)
  if (want("Geste_Streicheln")) add(recordFree("Geste_Streicheln", "Geste", 4.5, () => quiet(true), () => petHead(2.5)));

  // Sitzen (sit.js) und Stuhl (chair.js): Teile des Stuhl-Ablaufs. Hinsetzen beginnt im ruhigen Stand, der
  // Stuhl steht dabei hinter ihr (in Blender: Prop_Stuhl); Sitzen_Idle ist eine nahtlose Schleife (zwei
  // Atemzüge, Blick und Mimik rechnet der Viewer live dazu); Aufstehen endet im ruhigen Stand.
  if (want("Sitzen_Hinsetzen")) add(recordFree("Sitzen_Hinsetzen", "Sitzen", SIT.downDur + 0.4, () => quiet(true), () => sitTransition(true)));
  if (want("Sitzen_Idle")) add(recordLoop("Sitzen_Idle", "Sitzen", 2, breathFrames, () => { calm(); setSeated(true); }, { blend: 24 }));
  if (want("Sitzen_Aufstehen")) add(recordFree("Sitzen_Aufstehen", "Sitzen", SIT.upDur + 0.5,
    () => { quiet(true); setSeated(true); }, () => sitTransition(false)));
  // Schlafen (sleep.js): im Sitzen einschlafen, schlafen (Schleife über zwei Atemzüge im Schlaf, ohne das
  // Atmen des Idle - sonst passen die Perioden nicht), aufwachen. Die Augen schließt der Viewer live.
  const sleepFrames = Math.round(SLEEP.breath * BAKE.fps);
  if (want("Sitzen_Einschlafen")) add(recordFree("Sitzen_Einschlafen", "Sitzen", SLEEP.fallDur + 0.4,
    () => { quiet(true); setSeated(true); }, () => setSleepState("falling")));
  if (want("Sitzen_Schlafen")) add(recordLoop("Sitzen_Schlafen", "Sitzen", 2, sleepFrames,
    () => { quiet(false); setSeated(true); setSleepState("asleep"); }, { blend: 24 }));
  if (want("Sitzen_Aufwachen")) add(recordFree("Sitzen_Aufwachen", "Sitzen", SLEEP.wakeDur + 0.5,
    () => { quiet(true); setSeated(true); setSleepState("asleep"); }, () => setSleepState("waking")));
  // Lesen (read.js): Schleife über zwei Atemzüge, Hände am Buch (Prop_Buch), Blick hinein. Umblättern und das
  // Erscheinen des Buchs rechnet der Viewer live dazu.
  if (want("Sitzen_Lesen")) add(recordLoop("Sitzen_Lesen", "Sitzen", 2, breathFrames, () => {
    calm(); setSeated(true);
    reading.state = "reading"; reading.amount = 1; reading.clip = false; reading.nextPage = Infinity; reading.end = Infinity;
  }, { blend: 24 }));
  // Stuhl abstellen: beginnt in der Trage-Haltung (Hände an der Sitzkante, Stuhl angehoben vor ihr)
  const place = GESTURES["🪑 Stuhl abstellen"];
  if (place && want(place.clip)) add(recordFree(place.clip, "Stuhl", place.dur + BAKE.settle,
    () => { quiet(true); chair.holding = true; chair.carry = 1; },
    () => { chair.holding = false; chair.carry = 0; playGesture("🪑 Stuhl abstellen"); }));
  // Stuhl aufheben: Abstellen rückwärts, endet in der Trage-Haltung (danach hält der Viewer sie im Code)
  const pick = GESTURES["🪑 Stuhl aufheben"];
  if (pick && want(pick.clip)) add(recordFree(pick.clip, "Stuhl", pick.dur - 0.02,
    () => quiet(true), () => playGesture("🪑 Stuhl aufheben")));
  return clips;
}

/* ---- Kleidung zu einem Blender-Clip berechnen (bake_to_blend.py --kleidung) -------------
   Spielt einen Clip aus der GLB Bild für Bild ab (so, wie er in Blender steht), setzt Rock und
   Ärmel auf ihre Ruhelage und rechnet sie mit den Regeln aus cloth.js neu. Aufgezeichnet werden
   nur die Kleidungsknochen; Blender ersetzt in der Action nur deren Keys (merge). */
function clothBoneList(withSleeves) {
  const names = CLOTH.skirt.concat(withSleeves ? CLOTH.sleeves : []);
  return names.map(n => boneByName(n)).filter(Boolean);
}
function recordClothFromClip(name, withSleeves) {
  const entry = clipLibrary.clips[name];
  if (!entry) { log("Clip nicht in der GLB: " + name); return null; }
  const clip = entry.clip, fps = BAKE.fps;
  let t0 = Infinity, t1 = 0;
  for (const tr of clip.tracks) { t0 = Math.min(t0, tr.times[0]); t1 = Math.max(t1, tr.times[tr.times.length - 1]); }
  const f0 = Math.round(t0 * fps), f1 = Math.round(t1 * fps), n = f1 - f0 + 1;
  resetState();
  const bones = clothBoneList(withSleeves);
  const action = mixer.clipAction(clip);
  action.reset(); action.setLoop(THREE.LoopOnce, 1); action.clampWhenFinished = true;
  action.setEffectiveWeight(1); action.play();
  const pose = t => {
    resetToRestPose();
    action.time = t; mixer.update(0);
    for (const b of bones) {                       // Kleidung aus dem Clip verwerfen: die Regeln rechnen ab Ruhelage
      const r = restLocalOf(b); b.quaternion.fromArray(r.q); b.position.fromArray(r.p);
    }
    modelRoot.updateMatrixWorld(true);
  };
  for (let k = 0; k < 60; k++) { pose(f0 / fps); applyCloth(1, 1 / fps); }   // Ausweichlage einschwingen
  const data = new Map(bones.map(b => [b, { q: [], p: [] }]));
  for (let f = f0; f <= f1; f++) {
    pose(f / fps);
    applyCloth(1, 1 / fps);
    for (const b of bones) {
      const r = data.get(b);
      r.q.push(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      r.p.push(b.position.x, b.position.y, b.position.z);
    }
  }
  action.stop(); mixer.uncacheAction(clip);
  const round = v => Math.round(v * 1e6) / 1e6, out = {};
  for (const [b, r] of data) out[nameOf(b)] = { q: r.q.map(round), p: r.p.map(round) };
  log(`  ${name}: Kleidung für Bild ${f0}-${f1} berechnet (${bones.length} Knochen)`);
  return { name, category: entry.category, loop: false, frames: n, frame0: f0, merge: true, bones: out, check: [] };
}

/* ---- Start: Modell laden, Knochen sammeln, aufnehmen, senden ---------------------- */
function collectBones(gltf) {
  const parser = gltf.parser;
  modelRoot.traverse(o => {
    if (!o.isBone) return;
    const assoc = parser.associations.get(o);
    if (assoc && assoc.nodes !== undefined) origNames.set(o, parser.json.nodes[assoc.nodes].name);
  });
  // Physik-Ketten (Haare, Krawatte) samt allen Kindern: je nach BAKE.physics
  const physics = new Set();
  for (const chain of SPRING_CHAINS) for (const root of chain.roots) {
    const b = boneByName(root);
    if (b) b.traverse(c => { if (c.isBone) physics.add(c); });
  }
  recordBones = [];
  modelRoot.traverse(o => { if (o.isBone && (BAKE.physics || !physics.has(o))) recordBones.push(o); });
  ikBones = { L: boneByName("LegIK.L"), R: boneByName("LegIK.R") };
  if (!ikBones.L || !ikBones.R || !rig.ankleL || !rig.ankleR) {
    log("Hinweis: keine Fuß-IK-Knochen (LegIK) gefunden - Beine werden nur als FK aufgezeichnet");
    ikBones = {};
  }
  resetToRestPose(); modelRoot.updateMatrixWorld(true);
  modelRoot.traverse(o => {
    if (!o.isBone) return;
    restWorld.set(o, o.matrixWorld.clone());
    restWorldInv.set(o, o.matrixWorld.clone().invert());
    restLocal.set(o, { q: o.quaternion.toArray(), p: o.position.toArray(), s: o.scale.toArray() });
  });
  log(`Knochen: ${recordBones.length} aufgezeichnet, davon ${BAKE.physics ? physics.size : 0} Physik-Knochen` +
      (BAKE.physics ? "" : ` (${physics.size} ausgelassen)`));
}

function restData() {
  const rest = {};
  modelRoot.traverse(o => {
    if (!o.isBone) return;
    const r = restLocal.get(o);
    rest[nameOf(o)] = { parent: o.parent && o.parent.isBone ? nameOf(o.parent) : null,
                        q: r.q, p: r.p, s: r.s, world: restWorld.get(o).elements.slice() };
  });
  return rest;
}

async function main() {
  const params = new URLSearchParams(location.search);
  const only = params.get("only") ? params.get("only").split(",").filter(Boolean) : null;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
  camera.position.set(0, 0.7, 1.7);
  scene.add(camera);
  const loader = new THREE.GLTFLoader();
  const gltf = await new Promise((res, rej) => loader.load(MODEL_URL, res, undefined, rej));
  scene.add(gltf.scene);
  indexBones(gltf.scene);
  setupProps(gltf.scene);                  // Stuhl/Zeigestock lösen (chair.js) - Maße des Stuhls fürs Tragen
  CHAIR.enabled = false;                   // kein Stuhl-Ablauf von selbst (die virtuelle Uhr läuft schnell)
  setupClips(gltf.scene, gltf.animations || []);
  // Aufzeichnen heißt: alles im Code rechnen - nicht die schon gebackenen Clips abspielen
  CLIPS.idleFromBlender = false; CLIPS.gesturesFromBlender = false;
  collectBones(gltf);
  updateHands(1, 0);                       // Finger-Achsen einmal berechnen (hands.js)
  const t0 = Date.now();
  let clips;
  if (params.get("cloth")) {                   // nur Kleidung zu vorhandenen Clips (--kleidung)
    resetState(); quiet(false);
    CLOTH.sleeveRule = params.get("sleeves") !== "0";   // ohne: der Rock weicht den Ärmeln aus dem Clip aus
    run(0.2);                                  // einmal normal rechnen: legt Kollisionskörper an (physics.js)
    // Wörter wie bei --only: jeder Clip, dessen Name eines davon enthält ("Schieben" -> Board_Schieben)
    const words = params.get("cloth").split(",").map(w => w.trim().toLowerCase()).filter(Boolean);
    const names = Object.keys(clipLibrary.clips).filter(n => words.some(w => n.toLowerCase().includes(w)));
    if (!names.length) log("Kein Clip passt zu: " + words.join(", "));
    clips = names.map(n => recordClothFromClip(n, params.get("sleeves") !== "0")).filter(Boolean);
  } else {
    clips = bakeAll(only);
  }
  log(`Fertig: ${clips.length} Clips in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await send("/bake/result", {
    fps: BAKE.fps, model: MODEL_URL, seed: BAKE.seed,
    rest: restData(), check: BAKE.check, clips, log: logLines
  });
  statusEl.textContent += "\nGesendet.";
}
main().catch(e => { log("FEHLER: " + (e && e.stack || e)); send("/bake/result", { error: String(e && e.stack || e), log: logLines }); });
