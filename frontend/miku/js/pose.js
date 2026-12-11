/* pose.js - Rig, Körperachsen-Helfer und der Pose-Ablauf pro Frame
   Teil des 3D-Assistenten (siehe viewer.html für die Ladereihenfolge).
   Alle Dateien sind klassische Skripte und teilen sich den globalen Bereich. */

/* =========================================================================
   Pose-System: Rig, Helfer und Ablauf pro Frame
   -------------------------------------------------------------------------
   Das Rig stammt aus MMD -> Blender: Jeder Knochen hat eigene, schräg
   liegende lokale Achsen. Deshalb wird hier nie "rotation.x += ..."
   gerechnet, sondern immer in Körperachsen der Figur (Welt-Raum):
     +X = linke Seite der Figur, +Y = oben, +Z = vorne (Blickrichtung)
   Positiver Winkel um X  -> nach vorne neigen / nicken
   Positiver Winkel um Y  -> nach links (Figur) drehen
   Positiver Winkel um Z  -> zur rechten Schulter (Figur) neigen
   Jeder Frame startet in der Ruhepose, dann kommen Idle und Laufen dazu.
   ========================================================================= */
const AXIS = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1)
};

// Knochennamen des Rigs (englisch, seit der Umbenennung in Blender; vorher MMD-Japanisch wie
// "腕.L" - die Tabelle steht in blender/blend_cleanup_rename.py) + Fallbacks für andere Modelle
const RIG_NAMES = {
  lower:     ["LowerBody", "Hips", "hips", "pelvis"],
  upper:     ["UpperBody", "Spine", "spine"],
  upper2:    ["UpperBody2", "Chest", "chest", "spine1"],
  neck:      ["Neck", "neck"],
  head:      ["Head", "head"],
  eyeL:      ["Eye.L", "LeftEye", "eye.L"],
  eyeR:      ["Eye.R", "RightEye", "eye.R"],
  shoulderL: ["Shoulder.L", "LeftShoulder", "shoulder.L"],
  shoulderR: ["Shoulder.R", "RightShoulder", "shoulder.R"],
  armL:      ["Arm.L", "LeftArm", "upper_arm.L"],
  armR:      ["Arm.R", "RightArm", "upper_arm.R"],
  elbowL:    ["Elbow.L", "LeftForeArm", "forearm.L"],
  elbowR:    ["Elbow.R", "RightForeArm", "forearm.R"],
  wristL:    ["Wrist.L", "LeftHand", "hand.L"],
  wristR:    ["Wrist.R", "RightHand", "hand.R"],
  handTipL:  ["Middle1.L", "LeftHandMiddle1"],
  handTipR:  ["Middle1.R", "RightHandMiddle1"],
  twistL:    ["WristTwist.L", "LeftForeArmRoll"],
  twistR:    ["WristTwist.R", "RightForeArmRoll"],
  center:    ["Center", "Hips", "hips"],
  legL:      ["Leg.L", "LeftUpLeg", "thigh.L"],
  legR:      ["Leg.R", "RightUpLeg", "thigh.R"],
  kneeL:     ["Knee.L", "LeftLeg", "shin.L"],
  kneeR:     ["Knee.R", "RightLeg", "shin.R"],
  ankleL:    ["Ankle.L", "LeftFoot", "foot.L"],
  ankleR:    ["Ankle.R", "RightFoot", "foot.R"]
};

let rig = {};             // Rollenname -> Bone
let restPose = [];        // [bone, Ruhe-Quaternion, Ruhe-Position]
let modelRoot = null;
let gesture = null;       // laufende Geste (gestures.js)
let headFollow = true;         // Kopf folgt der Maus (Standard: an)
let idleEnabled = false;
let idleWeight = 0;       // weiches Ein-/Ausblenden des Idles (0..1)

function indexBones(root) {
  modelRoot = root;
  const map = {};
  root.traverse(o => { if (o.isBone) map[o.name] = o; });
  rig = {};
  for (const [role, names] of Object.entries(RIG_NAMES)) {
    // GLTFLoader entfernt Sonderzeichen aus Knotennamen ("Arm.L" -> "ArmL"),
    // deshalb beide Schreibweisen probieren.
    rig[role] = names.map(n => map[n] || map[THREE.PropertyBinding.sanitizeNodeName(n)])
                     .find(Boolean) || null;
  }
  restPose = Object.values(map).map(b => [b, b.quaternion.clone(), b.position.clone()]);
  const missing = Object.keys(rig).filter(k => !rig[k]);
  console.log("Rig: " + Object.keys(map).length + " Bones" +
    (missing.length ? ", fehlend: " + missing.join(", ") : ", alle Rollen gefunden"));
}

function resetToRestPose() {
  for (const [bone, q, p] of restPose) { bone.quaternion.copy(q); bone.position.copy(p); }
}

// --- Hilfsfunktionen: Drehungen im Körper-/Weltraum ------------------------
const _pq = new THREE.Quaternion(), _wq = new THREE.Quaternion(), _lq = new THREE.Quaternion();
const _va = new THREE.Vector3(), _vb = new THREE.Vector3();
const _identity = new THREE.Quaternion();

/** Dreht einen Knochen um eine Welt-Quaternion (Kinder drehen mit). */
function applyWorldRotation(bone, worldQ) {
  if (!bone) return;
  bone.parent.getWorldQuaternion(_pq);
  _lq.copy(_pq).invert().multiply(worldQ).multiply(_pq);   // in Elternraum umrechnen
  bone.quaternion.premultiply(_lq);
  bone.updateMatrixWorld(true);
}

/** Dreht einen Knochen um eine Körperachse (AXIS.x/y/z). */
function rotate(bone, axis, angle) {
  if (!bone || Math.abs(angle) < 1e-6) return;
  applyWorldRotation(bone, _wq.setFromAxisAngle(toWorldDir(axis, _ax), angle));
}

/** Körperrichtung -> Weltrichtung (das Modell kann beim Laufen gedreht sein). */
const _ax = new THREE.Vector3(), _bodyQ = new THREE.Quaternion();
function toWorldDir(v, out) {
  return out.copy(v).applyQuaternion(modelRoot ? modelRoot.getWorldQuaternion(_bodyQ) : _identity);
}
/** Weltpunkt: Position eines Knochens + Versatz in Körperrichtungen (Meter). */
function bodyPointFrom(bone, x, y, z) {
  const p = bone.getWorldPosition(new THREE.Vector3());
  return p.add(toWorldDir(dir(x, y, z), new THREE.Vector3()));
}
function offsetBody(point, x, y, z) {
  return point.clone().add(toWorldDir(dir(x, y, z), new THREE.Vector3()));
}
/** Knochen in Körperrichtungen verschieben (z. B. Hüfte absenken). */
function translateBody(bone, x, y, z) {
  if (!bone) return;
  const delta = toWorldDir(dir(x, y, z), new THREE.Vector3());
  bone.parent.getWorldQuaternion(_pq);
  bone.position.add(delta.applyQuaternion(_pq.invert()));
  bone.updateMatrixWorld(true);
}

/** Richtet den Knochen so aus, dass er (Richtung zum Kindknochen) auf
    targetDir zeigt. weight 0..1 mischt mit der aktuellen Haltung. */
function aim(bone, child, targetDir, weight = 1) {
  aimWorld(bone, child, toWorldDir(targetDir, new THREE.Vector3()), weight);
}
/** Wie aim(), aber auf einen Weltpunkt zielen (z. B. Hand zum Kinn). */
function aimAt(bone, child, point, weight = 1) {
  if (!bone) return;
  aimWorld(bone, child, point.clone().sub(bone.getWorldPosition(new THREE.Vector3())), weight);
}
/** Zwei-Knochen-IK: Ende einer Kette (Handgelenk, Knöchel) zu einem Weltpunkt führen.
    Das mittlere Gelenk knickt Richtung pole (Weltrichtung). Reicht die Kette nicht,
    wird sie ganz gestreckt in Richtung Ziel gehalten. */
function solveLimb(upper, mid, end, point, pole, weight = 1) {
  if (!upper || !mid || !end || weight <= 0) return;
  const S = upper.getWorldPosition(new THREE.Vector3());
  const E = mid.getWorldPosition(new THREE.Vector3());
  const W = end.getWorldPosition(new THREE.Vector3());
  const a = S.distanceTo(E), b = E.distanceTo(W);
  const toT = point.clone().sub(S);
  const d = clamp(toT.length(), Math.abs(a - b) + 1e-3, a + b - 1e-3);
  const dirT = toT.normalize();
  const p = pole.clone();
  p.addScaledVector(dirT, -p.dot(dirT)).normalize();              // Knickrichtung senkrecht zur Ziellinie
  const cosA = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
  const midTarget = S.clone().addScaledVector(dirT, a * cosA).addScaledVector(p, a * Math.sqrt(1 - cosA * cosA));
  aimWorld(upper, mid, midTarget.sub(S), weight);
  aimAt(mid, end, point, weight);
}
/** Hand zu einem Weltpunkt führen. Der Ellbogen knickt Richtung pole
    (Körperrichtung, Standard: nach unten-hinten-außen). */
function reachTo(side, point, weight = 1, pole = null) {
  const sx = side === "L" ? 1 : -1;
  followTight[side] = Math.max(followTight[side], clamp(weight, 0, 1));   // Hand soll den Punkt wirklich treffen
  solveLimb(rig["arm" + side], rig["elbow" + side], rig["wrist" + side], point,
            toWorldDir(pole || dir(0.45 * sx, -0.55, -0.7), new THREE.Vector3()), weight);
}

/** Kopf drehen - Oberkörper, Hals und Kopf teilen sich die Bewegung.
    yaw + = nach links (Figur), pitch + = nach unten, roll + = zur rechten Schulter.
    Genutzt vom Mausblick ohne Idle und von den Gesten (Nicken, Kopf neigen ...). */
function turnHead(yaw, pitch, roll, w = 1) {
  rotate(rig.upper,  AXIS.y, yaw * 0.12 * w);
  rotate(rig.upper2, AXIS.y, yaw * 0.10 * w);
  rotate(rig.upper2, AXIS.x, pitch * 0.10 * w);
  rotate(rig.neck,   AXIS.y, yaw * 0.28 * w);
  rotate(rig.neck,   AXIS.x, pitch * 0.30 * w);
  rotate(rig.head,   AXIS.y, yaw * 0.50 * w);
  rotate(rig.head,   AXIS.x, pitch * 0.60 * w);
  rotate(rig.head,   AXIS.z, roll * w);
  rotate(rig.neck,   AXIS.z, roll * 0.25 * w);
}

function aimWorld(bone, child, worldDir, weight) {
  if (!bone || !child || weight <= 0) return;
  bone.getWorldPosition(_va);
  child.getWorldPosition(_vb);
  const current = _vb.sub(_va).normalize();
  const full = new THREE.Quaternion().setFromUnitVectors(current, _va.copy(worldDir).normalize());
  // Anteilig drehen: von "keine Drehung" (identity) bis "volle Drehung".
  // Gewicht > 1 (Schwung durch outBack-Easing) dreht minimal übers Ziel hinaus.
  const q = weight !== 1 ? new THREE.Quaternion().slerpQuaternions(_identity, full, weight) : full;
  applyWorldRotation(bone, q);
}

const dir = (x, y, z) => new THREE.Vector3(x, y, z);

// --- Glattes Rauschen für lebendige, nicht-periodische Bewegung -----------
function smoothNoise(t, seed) {
  // Summe inkommensurabler Sinuswellen -> wirkt zufällig, ist aber stetig
  return (Math.sin(t * 1.0 + seed) * 0.5 +
          Math.sin(t * 2.17 + seed * 1.7) * 0.3 +
          Math.sin(t * 4.31 + seed * 2.9) * 0.2);
}
const damp = (current, target, rate, dt) => current + (target - current) * (1 - Math.exp(-rate * dt));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* =========================================================================
   Nachschwingen (Trägheit) für Oberkörper, Kopf und Arme
   -------------------------------------------------------------------------
   Idle, Gehen und Gesten rechnen jedes Bild eine exakte Zielhaltung. Würde der
   Körper sie sofort einnehmen, sähe jede Bewegung aus wie von einem Motor
   gefahren: startet und stoppt auf den Punkt, alle Gelenke gleichzeitig.
   Deshalb folgt jeder dieser Knochen seinem Ziel über eine leicht
   unterdämpfte Feder - er hat Masse: läuft etwas nach, schwingt minimal
   über und pendelt aus. Weiter außen (Unterarm, Hand) weicher als am Rumpf,
   dadurch laufen die Gelenke von selbst nacheinander ein.
   speed = wie schnell der Knochen folgt (1/s; kleiner = träger, schwerer),
   damping = 1: kein Überschwingen, kleiner = pendelt mehr nach.
   Beine sind ausgenommen (die Füße sollen exakt stehen), Finger auch.
   ========================================================================= */
const FOLLOW = {
  enabled: true,
  amount: 1,            // 0 = aus (alte, direkte Bewegung) .. 1 = volle Trägheit
  bones: {
    upper:     { speed: 15, damping: 0.85 }, upper2:    { speed: 15, damping: 0.85 },
    neck:      { speed: 15, damping: 0.85 }, head:      { speed: 14, damping: 0.80 },
    shoulderL: { speed: 16, damping: 0.80 }, shoulderR: { speed: 16, damping: 0.80 },
    armL:      { speed: 14, damping: 0.74 }, armR:      { speed: 14, damping: 0.74 },
    elbowL:    { speed: 13, damping: 0.68 }, elbowR:    { speed: 13, damping: 0.68 },
    twistL:    { speed: 13, damping: 0.72 }, twistR:    { speed: 13, damping: 0.72 },
    wristL:    { speed: 11, damping: 0.62 }, wristR:    { speed: 11, damping: 0.62 }
  },
  tightSpeed: 34        // Arme, die per IK einen Punkt treffen müssen (Klatschen, Hand ans Kinn): fast direkt
};
const followState = {};                 // Rolle -> { q, w }
const followTight = { L: 0, R: 0 };     // von reachTo/solveLimb gesetzt, gilt für dieses Bild
const _fe = new THREE.Quaternion(), _fd = new THREE.Vector3(), _fstep = new THREE.Quaternion();

/** Nach allen Posen: Knochen ihrem Ziel mit Trägheit folgen lassen. w = Anteil (0 bei Clips). */
function applyFollow(dt, w) {
  w *= FOLLOW.enabled ? FOLLOW.amount : 0;
  for (const [role, cfg] of Object.entries(FOLLOW.bones)) {
    const bone = rig[role];
    if (!bone) continue;
    let st = followState[role];
    if (!st) st = followState[role] = { q: bone.quaternion.clone(), w: new THREE.Vector3() };
    if (w <= 0.001 || dt <= 0) { st.q.copy(bone.quaternion); st.w.set(0, 0, 0); continue; }
    const side = role.endsWith("L") ? "L" : role.endsWith("R") ? "R" : null;
    const tight = side && /^(arm|elbow|twist|wrist)/.test(role) ? followTight[side] : 0;
    const om = cfg.speed + (FOLLOW.tightSpeed - cfg.speed) * tight;
    const zeta = cfg.damping + (1 - cfg.damping) * tight;
    const steps = Math.max(1, Math.ceil(dt * 120)), h = dt / steps;
    for (let i = 0; i < steps; i++) {
      // Abweichung Ziel <-> aktuelle Haltung als Drehvektor (kürzester Weg)
      _fe.copy(bone.quaternion).multiply(_fstep.copy(st.q).invert());
      if (_fe.w < 0) { _fe.x = -_fe.x; _fe.y = -_fe.y; _fe.z = -_fe.z; _fe.w = -_fe.w; }
      const sin = Math.sqrt(_fe.x * _fe.x + _fe.y * _fe.y + _fe.z * _fe.z);
      const ang = 2 * Math.atan2(sin, _fe.w);
      if (ang > 2.2) { st.q.copy(bone.quaternion); st.w.set(0, 0, 0); break; }   // Sprung (z. B. nach einem Clip): übernehmen
      _fd.set(_fe.x, _fe.y, _fe.z).multiplyScalar(sin > 1e-6 ? ang / sin : 2);
      st.w.addScaledVector(_fd, om * om * h).multiplyScalar(Math.max(0, 1 - 2 * zeta * om * h));
      const speed = st.w.length();
      if (speed > 1e-6) st.q.premultiply(_fstep.setFromAxisAngle(_fd.copy(st.w).multiplyScalar(1 / speed), speed * h));
    }
    st.q.normalize();
    if (w >= 0.999) bone.quaternion.copy(st.q); else bone.quaternion.slerp(st.q, w);
  }
  followTight.L = followTight.R = 0;
  if (rig.upper) rig.upper.updateMatrixWorld(true);
}

/** Wie smoothDamp(), aber für Winkel (nimmt den kürzesten Weg). */
function angleDiff(target, current) {
  const d = target - current;
  return Math.atan2(Math.sin(d), Math.cos(d));
}

/** Pro Frame: Ruhepose -> Clip (Mixer) -> Standort/Drehung -> Idle (inkl. Blick) -> Schritte planen ->
    Laufen (Oberkörper) -> Geste -> Streicheln -> Beine (Becken + Fuß-IK) -> Nachschwingen -> Finger -> Physik */
function updatePose(dt) {
  if (!modelRoot) return;
  const time = performance.now() / 1000;
  resetToRestPose();
  if (!feet.ready) setupFeet();         // Ruhelage der Füße merken (walk.js)
  updateClips(dt);                      // Blender-Animationen (clips.js)
  updateWalkRoot(dt);                   // Figur zum Ziel bewegen/drehen (walk.js)
  modelRoot.updateMatrixWorld(true);

  idleWeight = damp(idleWeight, idleEnabled ? 1 : 0, 6, dt);
  updateLook(time, dt);
  updateStance(time, dt);               // Gewichtsverlagerung im Stand (idle.js)
  if (idleWeight > 0.001) applyIdle(time, idleWeight);
  // Idle-Clip aus Blender: Blick (Umschauen, Maus, Augen) live obendrauf - im Clip ist er nicht
  // gebacken. Anderer Clip: nur dem Mauszeiger folgen. Anteilig, damit beim Überblenden
  // Idle <-> Clip nichts springt.
  const idleClipLook = idleClipWeight * (1 - idleWeight);
  if (idleClipLook > 0.001) applyLook(time, idleClipLook);
  const clipLook = (1 - idleWeight) * (1 - idleClipWeight);
  if (headFollow && clipLook > 0.001) turnHead(look.yaw, look.pitch, 0, clipLook);
  // Beine: nur mit Idle (ein Clip oder die Ruhepose bestimmen die Beine selbst)
  updateFeet(dt, idleWeight);           // wann welcher Fuß einen Schritt macht
  applyWalkUpper(dt, idleWeight);       // Armschwung, Gegendrehung, Vorlage
  if (typeof applySit === "function") applySit(dt);   // Sitzen im Code (sit.js) - sonst kommt es aus den Clips
  if (typeof applySleep === "function") applySleep(dt);   // Einschlafen, Schlafen, Aufwachen (sleep.js)
  if (typeof applyRead === "function") applyRead(dt);     // im Sitzen lesen (read.js)
  if (typeof applyCarry === "function") applyCarry(dt);   // Stuhl tragen (chair.js)
  applyGesture();                       // Gesten liegen über Idle, Laufen und Clips
  updatePet(dt, time);                  // Streicheln am Kopf (pet.js)
  applyLegs(dt, idleWeight);            // Becken verlagern, Füße per IK am Boden halten
  applyFollow(dt, 1 - clipWeight);      // Trägheit: Oberkörper, Kopf und Arme schwingen nach
  if (typeof applyStickAim === "function") applyStickAim();   // Zeigestock aufs Ziel - nach allem, was die Hand verschiebt
  if (typeof applyReadHands === "function") applyReadHands(); // Hände am Buch (read.js) - ebenso spät
  // Lockere Finger nur ohne Clip - sonst würden animierte Finger zusätzlich gekrümmt.
  // Handposen einer Geste gelten trotzdem (siehe updateHands).
  updateHands(1 - clipWeight, time);
  // Hände aus dem Rock schieben nur ohne Clip - die Animation soll gelten, wie sie ist
  if (PHYSICS.enabled && physicsInitialized && clipWeight < 0.5) keepHandsOutOfSkirt();
  applyCloth(1 - clipWeight, dt);         // Rock und Ärmel nach festen Regeln - im Clip gilt der Clip (cloth.js)
  updatePhysics(dt);                    // Haare und Krawatte
}
