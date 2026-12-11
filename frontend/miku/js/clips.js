/* clips.js - Animationen aus der GLB (z. B. in Blender erstellt): Kategorien,
   Abspielen, Überblenden, Rückkehr ins Idle.
   Teil des 3D-Assistenten (siehe viewer.html für die Ladereihenfolge).
   Alle Dateien sind klassische Skripte und teilen sich den globalen Bereich.

   Namensschema der Actions in Blender:  <Kategorie>_<Name>
     "Begruessung_Winken"       -> Kategorie "Begruessung", Name "Winken"
     "Tanz_Kurz_Drehen"         -> Kategorie "Tanz",        Name "Kurz Drehen"
     "Strecken"  (ohne "_")     -> Kategorie "Sonstige"
   Getrennt wird am ERSTEN Unterstrich, weitere werden im Panel zu Leerzeichen.

   Von außen nutzbar:
     playClip("Begruessung_Winken")                 - mit Panel-Einstellung (Loop an/aus)
     playClip("Begruessung_Winken", { loop: false }) - einmal, danach zurück ins Idle
     stopClip()                                      - ausblenden, zurück ins Idle
     getClipCategories()  -> { "Begruessung": ["Begruessung_Winken", ...], ... }

   Idle aus Blender (CLIPS.idleFromBlender): Das Idle sind die Clips der Kategorie "Idle",
   nacheinander in Namensreihenfolge (Idle_1_..., Idle_2_... legt die Reihenfolge fest), jeder
   einmal, dann der nächste; ein einzelner Idle-Clip läuft in Schleife. Was im Idle passiert und
   wie es in sich übergeht, steht also in Blender. Live dazu kommen nur Blick (Maus, Umschauen),
   Augen, Mimik und die Haarphysik.
   Gesten aus Blender (CLIPS.gesturesFromBlender): playGesture() spielt den gebackenen Clip der
   Geste (gestures.js: gestureClipName), wenn es ihn gibt und die Figur nicht läuft. Ein- und
   Ausschwingen sind Teil des Clips; der Viewer blendet nur kurz über (CLIPS.fade).

   Gesichts-Keys (Shape Keys im Clip, in Blender in derselben Action gekeyt): Der Mixer schreibt
   sie jedes Bild, danach verodert die Live-Mimik (Blinzeln, Lippensync, Stimmung ...) mit ihnen:
   Wert = max(Clip, Code), also nie über 1 (morphWithClip). Hat der Clip einer Geste ein eigenes
   Gesicht, entfällt die im Code hinterlegte Gesten-Mimik (gestures.js def.face). */

const CLIPS = {
  separator: "_",          // trennt Kategorie und Name
  otherCategory: "Sonstige",
  fade: 0.35,              // Überblendzeit in s (Clip <-> Clip, Clip <-> Idle)
  loop: true,              // Standard für playClip ohne Angabe (im Panel umschaltbar)
  idleFromBlender: true,   // Idle = Clips der Kategorie idleCategory (sonst prozedural, idle.js)
  gesturesFromBlender: true,   // Gesten = gebackene Clips (sonst prozedural, gestures.js)
  idleCategory: "Idle",
  idleFade: 0.8,           // Überblendzeit zwischen zwei Idle-Clips (s)
  // Im Sitzen (chair.js) ist das Idle die Clips dieser Kategorie, deren Name mit "Idle" beginnt
  // (Sitzen_Idle, Sitzen_Idle_2_Strecken ...) - in Namensreihenfolge wie das Idle im Stand
  sitCategory: "Sitzen"
};

/* three.js schreibt einen animierten Wert nur dann auf den Knochen, wenn er sich seit dem letzten
   Bild geändert hat (PropertyMixer.apply). updatePose setzt aber jedes Bild alle Knochen auf die
   Ruhepose zurück, bevor der Mixer läuft. Hält ein Clip eine Pose (zwei gleiche Keys, konstante
   Kurve), blieb der Knochen darum in der Ruhepose stehen und sprang zurück, sobald sich der Wert
   wieder änderte - "springt zwischen zwei Positionen". Hier: immer schreiben, sonst wie three.js r147 (vendor/three.min.js). */
(function alwaysApplyAnimatedValues() {
  const P = THREE.PropertyMixer && THREE.PropertyMixer.prototype;
  if (!P || P._a3dAlwaysApply) return;
  P.apply = function (accuIndex) {
    const stride = this.valueSize, buffer = this.buffer, offset = accuIndex * stride + stride;
    const weight = this.cumulativeWeight, weightAdditive = this.cumulativeWeightAdditive;
    this.cumulativeWeight = 0;
    this.cumulativeWeightAdditive = 0;
    if (weight < 1) this._mixBufferRegion(buffer, offset, stride * this._origIndex, 1 - weight, stride);
    if (weightAdditive > 0) this._mixBufferRegionAdditive(buffer, offset, this._addIndex * stride, 1, stride);
    this.binding.setValue(buffer, offset);
  };
  // Shape Keys: Beim Ein-/Ausblenden mischt three.js mit dem Wert, der beim ersten Abspielen gerade
  // anlag (z. B. mitten im Blinzeln). Für Shape Keys gilt stattdessen 0 = "Clip sagt nichts".
  const save = P.saveOriginalState;
  P.saveOriginalState = function () {
    save.call(this);
    const path = this.binding.parsedPath || (this.binding._bindings && this.binding._bindings[0].parsedPath);
    if (path && path.propertyName === "morphTargetInfluences") {
      const o = this.valueSize * this._origIndex;
      for (let i = 0; i < this.valueSize; i++) this.buffer[o + i] = 0;
    }
  };
  P._a3dAlwaysApply = true;
})();

let mixer = null;
const clipLibrary = {
  clips: {},               // voller Name -> { clip, category, label, face }
  categories: {},          // Kategorie -> [volle Namen] (Reihenfolge wie in der Datei)
  anyFace: false           // hat irgendein Clip Gesichts-Keys?
};
let currentAction = null;
let currentClipName = null;
let clipWeight = 0;        // 0..1, geglättet: wie stark gerade ein Clip läuft
let idleClipWeight = 0;    // 0..1, geglättet: wie stark gerade ein Idle-Clip läuft (Blick live obendrauf)
let idleClipIndex = 0;     // nächster Idle-Clip der Reihe

/** "Kategorie_Name_mit_Rest" -> { category: "Kategorie", label: "Name mit Rest" } */
function parseClipName(name) {
  const i = name.indexOf(CLIPS.separator);
  if (i <= 0 || i >= name.length - 1) return { category: CLIPS.otherCategory, label: name };
  return { category: name.slice(0, i), label: name.slice(i + 1).split(CLIPS.separator).join(" ") };
}

/** Beim Laden: Mixer anlegen und alle abspielbaren Clips einsortieren.
    Gibt die Zahl der übersprungenen (kaputten) Clips zurück. */
function setupClips(root, animations) {
  mixer = new THREE.AnimationMixer(root);
  mixer.addEventListener("finished", (e) => {
    if (e.action !== currentAction) return;
    // Idle-Clip durch -> nächster Idle-Clip; anderer Einmal-Clip durch -> weich zurück ins Idle
    if (idleClipActive() && blenderIdleAvailable()) startIdleClips(CLIPS.idleFade);
    else playAnimation(IDLE_NAME);
  });
  let skipped = 0;
  for (const clip of animations) {
    // MMD-Konvertierungs-Reste: Einzelknochen-Actions mit kaputter Dauer (NaN/0)
    if (!isFinite(clip.duration) || clip.duration <= 0) { skipped++; continue; }
    const { category, label } = parseClipName(clip.name);
    const face = clip.tracks.some(t => t.name.endsWith(".morphTargetInfluences"));
    clipLibrary.clips[clip.name] = { clip, category, label, face };
    clipLibrary.anyFace = clipLibrary.anyFace || face;
    (clipLibrary.categories[category] = clipLibrary.categories[category] || []).push(clip.name);
  }
  const faces = Object.keys(clipLibrary.clips).filter(n => clipLibrary.clips[n].face);
  console.log("Clips:", getClipCategories(), skipped ? "(" + skipped + " kaputte übersprungen)" : "",
              faces.length ? "Gesichts-Keys: " + faces.join(", ") : "");
  return skipped;
}

/** Hat der Clip eigene Gesichts-Keys (Shape Keys)? */
function clipHasFace(name) {
  return !!name && !!clipLibrary.clips[name] && clipLibrary.clips[name].face;
}

/** Shape-Key-Wert der Live-Mimik mit dem des Clips verodern: max(Clip, Code), nie über 1. */
function morphWithClip(mesh, index, value) {
  const base = mesh.__clipMorph;
  return base ? Math.max(base[index], value) : value;
}

/* Vor dem Mixer alle Shape Keys auf 0 (wie die Knochen auf die Ruhepose), danach festhalten, was
   der Clip gesetzt hat - face.js/expressions.js verodern damit. Nur nötig, wenn es Gesichts-Keys gibt. */
function resetMorphsForClips() {
  for (const mesh of morphMeshes) mesh.morphTargetInfluences.fill(0);
}
function captureClipMorphs() {
  for (const mesh of morphMeshes) {
    const inf = mesh.morphTargetInfluences;
    if (!mesh.__clipMorph || mesh.__clipMorph.length !== inf.length) mesh.__clipMorph = new Float32Array(inf.length);
    mesh.__clipMorph.set(inf);
  }
}

/** Kategorien -> Clipnamen; "Sonstige" steht immer am Ende. */
function getClipCategories() {
  const out = {};
  const cats = Object.keys(clipLibrary.categories);
  for (const c of cats.filter(c => c !== CLIPS.otherCategory).concat(cats.filter(c => c === CLIPS.otherCategory)))
    out[c] = clipLibrary.categories[c].slice();
  return out;
}

/* ---- Idle aus Blender -------------------------------------------------------------- */
function isSeatedIdleClip(entry) {
  return !!entry && entry.category === CLIPS.sitCategory && /^idle/i.test(entry.label);
}
function isIdleClipName(name) {
  const entry = !!name && clipLibrary.clips[name];
  return !!entry && (entry.category === CLIPS.idleCategory || isSeatedIdleClip(entry) ||
                     name === "Sitzen_Schlafen" || name === "Sitzen_Lesen");
}
/** Idle-Clips in Abspielreihenfolge - im Sitzen die Sitz-Idles (chair.js: chairSeated). */
function idleClipNames() {
  const sleeping = typeof sleepIdleClip === "function" && sleepIdleClip();     // schläft: Sitzen_Schlafen (sleep.js)
  if (sleeping && clipLibrary.clips[sleeping]) return [sleeping];
  const book = typeof readIdleClip === "function" && readIdleClip();         // liest: Sitzen_Lesen (read.js)
  if (book && clipLibrary.clips[book]) return [book];
  if (typeof chairSeated === "function" && chairSeated())
    return (clipLibrary.categories[CLIPS.sitCategory] || []).filter(n => isSeatedIdleClip(clipLibrary.clips[n])).sort();
  return (clipLibrary.categories[CLIPS.idleCategory] || []).slice().sort();
}
function blenderIdleAvailable() {
  return CLIPS.idleFromBlender && !!mixer && idleClipNames().length > 0;
}
/** Läuft gerade ein Idle-Clip? (zählt für Mimik, Board usw. wie das prozedurale Idle) */
function idleClipActive() {
  return !!currentAction && isIdleClipName(currentClipName);
}
/** Nächsten Idle-Clip der Reihe starten. */
function startIdleClips(fade = CLIPS.fade) {
  const names = idleClipNames();
  if (!names.length) return false;
  const name = names[idleClipIndex++ % names.length];
  return playClip(name, { loop: names.length === 1, fade, idle: true });
}

/** Clip abspielen. opts.loop: true = wiederholen, false = einmal, dann zurück ins Idle.
    opts.timeScale: Tempo (1 = wie in Blender); opts.idle: als Idle markieren (Panel). */
function playClip(name, opts = {}) {
  const entry = clipLibrary.clips[name];
  if (!entry || !mixer) { console.warn("Clip nicht gefunden: " + name); return false; }
  const loop = opts.loop !== undefined ? opts.loop : CLIPS.loop;
  const fade = opts.fade !== undefined ? opts.fade : CLIPS.fade;

  const next = mixer.clipAction(entry.clip);
  next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
  next.clampWhenFinished = !loop;          // Einmal-Clip hält den letzten Frame, bis er ausgeblendet ist
  next.reset();
  next.timeScale = opts.timeScale || 1;
  next.play();
  if (currentAction && currentAction !== next) currentAction.crossFadeTo(next, fade, false);
  else if (!currentAction) next.fadeIn(fade);

  currentAction = next;
  currentClipName = name;
  idleEnabled = false;                     // Idle blendet aus (Mausblick bleibt aktiv)
  walk.mode = "none";
  cancelWalkTarget();                      // Clip spielt dort, wo die Figur gerade steht
  if (typeof markActiveAnimation === "function") markActiveAnimation(opts.idle ? IDLE_NAME : name);
  return true;
}

/** Laufenden Clip ausblenden (danach entscheidet der Aufrufer, was kommt). */
function stopClip(fade = CLIPS.fade) {
  if (currentAction) currentAction.fadeOut(fade);
  currentAction = null;
  currentClipName = null;
}

/** Pro Frame (aus updatePose, direkt nach der Ruhepose). */
function updateClips(dt) {
  if (clipLibrary.anyFace) resetMorphsForClips();
  if (mixer) mixer.update(dt);
  if (clipLibrary.anyFace) captureClipMorphs();
  const rate = 1 / Math.max(CLIPS.fade, 0.05) * 2.5;
  clipWeight = damp(clipWeight, currentAction ? 1 : 0, rate, dt);
  idleClipWeight = damp(idleClipWeight, idleClipActive() ? 1 : 0, rate, dt);
}
