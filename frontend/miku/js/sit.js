/* sit.js - Sitzen: Haltung und Übergänge (hinsetzen, sitzen, aufstehen)
   Teil des 3D-Assistenten (siehe viewer.html für die Ladereihenfolge).
   Alle Dateien sind klassische Skripte und teilen sich den globalen Bereich.

   Im Viewer spielen das die Clips aus Blender (Sitzen_Hinsetzen, Sitzen_Idle, Sitzen_Aufstehen, siehe
   chair.js). Diese Datei rechnet dieselben Bewegungen im Code - als Vorlage, aus der bake.js die Clips
   für Blender aufzeichnet, und als Ersatz, falls die Clips fehlen oder "Gesten aus Blender" aus ist.

   Wie gesessen wird: Das Becken geht nach hinten unten auf die Sitzfläche (SIT.hipBack/hipDown), die
   Füße rücken zusammen, die Fuß-IK (walk.js: applyLegs) beugt die Knie, die Knie zeigen etwas nach innen.
   Die Hände liegen übereinander im Schoß (IK, pose.js: reachTo). Der Rock legt sich nach den Regeln aus
   cloth.js auf die Oberschenkel (Regel 2b, CLOTH.drape). */

const SIT = {
  // Becken im Sitzen gegenüber dem Stand (m, Körperrichtungen): Aus den Beinlängen des Modells
  // (Oberschenkel 0,378 m, Unterschenkel 0,364 m): Unterschenkel senkrecht, Oberschenkel fast waagerecht,
  // Hüftgelenk 0,51 m hoch = Sitzfläche 0,42 m + Polster. Passt zum Stuhl (chair.js: CHAIR).
  hipBack: 0.387,
  hipDown: 0.317,
  lean: 0.04,              // Oberkörper im Sitzen (rad, + = nach vorne)
  pelvisTilt: -0.10,       // Becken kippt im Sitzen etwas nach hinten (rad)
  // Knie zusammen, Füße näher beieinander, Hände übereinander im Schoß: Die Kamera schaut von schräg
  // oben auf den Schoß - mit offenen Knien sah man unter den Rock (er folgt nur mit 6 Knochen den Beinen).
  feetTogether: 0.5,       // Füße so weit zur Mitte (Anteil ihres Abstands)
  kneesIn: 0.22,           // Knie leicht zur Mitte (walk.js: feet.kneeIn) - mehr, und die Knie kreuzen sich
  handOnThigh: 0.52,       // Hände liegen so weit zwischen Hüfte (0) und Knie (1) ...
  handLift: 0.085,         // ... so hoch über der Mitte der Oberschenkel (m) ...
  handSpread: 0.035,       // ... die linke so weit links, die rechte so weit rechts der Mitte (m), übereinander
  downDur: 2.3,            // Dauer hinsetzen (s)
  upDur: 2.1               // Dauer aufstehen (s)
};

/* Zustand der prozeduralen Sitzhaltung. mode: "stand" | "down" | "seated" | "up" */
const sit = { mode: "stand", t0: 0, dur: 0, amount: 0, onDone: null };

/** Wie weit sie gerade sitzt (0 = steht, 1 = sitzt) - für idle.js (kein Ausbalancieren, keine Eigenheiten). */
function sitAmount() { return sit.amount; }

/** Prozedural hinsetzen (down = true) oder aufstehen. onDone: wenn fertig. */
function sitTransition(down, onDone) {
  sit.mode = down ? "down" : "up";
  sit.t0 = performance.now() / 1000;
  sit.dur = down ? SIT.downDur : SIT.upDur;
  sit.onDone = onDone || null;
}
/** Sofort sitzen / stehen (ohne Übergang). */
function setSeated(on) { sit.mode = on ? "seated" : "stand"; sit.amount = on ? 1 : 0; sit.onDone = null; }

/* Verläufe der Übergänge über t = 0..1: back/drop = Anteil am Weg des Beckens, lean = Vorlage des
   Oberkörpers (rad), hands = Hände auf den Oberschenkeln (Gewicht der IK). */
function sitCurves(mode, t) {
  if (mode === "down") return {
    back:  keys(t, [[0, 0], [0.12, 0.06, "in"], [0.70, 1, "inOut"], [1, 1]]),
    drop:  keys(t, [[0, 0], [0.22, 0.06, "in"], [0.86, 1, "inOut"], [1, 1]]),
    lean:  keys(t, [[0, 0], [0.42, 0.50, "inOut"], [0.72, 0.38], [1, SIT.lean, "inOut"]]),
    hands: keys(t, [[0, 0], [0.40, 0.15], [0.88, 1, "inOut"], [1, 1]])
  };
  if (mode === "up") return {
    back:  keys(t, [[0, 1], [0.28, 1], [0.84, 0, "inOut"], [1, 0]]),
    drop:  keys(t, [[0, 1], [0.30, 0.98], [0.82, 0, "inOut"], [1, 0]]),
    lean:  keys(t, [[0, SIT.lean], [0.30, 0.52, "inOut"], [0.58, 0.42], [1, 0, "inOut"]]),
    hands: keys(t, [[0, 1], [0.48, 1], [0.80, 0, "inOut"], [1, 0]])
  };
  const s = mode === "seated" ? 1 : 0;
  return { back: s, drop: s, lean: SIT.lean * s, hands: s };
}

const _sitHip = new THREE.Vector3(), _sitKnee = new THREE.Vector3(), _sitT = new THREE.Vector3(), _sitP = new THREE.Vector3();
/** Wo das Knie gleich stehen wird (Zwei-Knochen-IK wie in solveLimb, Knie nach vorne) - für die Hände. */
function sitKneeGuess(side, out) {
  const f = feet[side];
  const hip = f.leg.getWorldPosition(_sitHip);
  const a = f.leg.getWorldPosition(_sitT).distanceTo(f.knee.getWorldPosition(_sitP));
  const b = f.knee.getWorldPosition(_sitT).distanceTo(f.ankle.getWorldPosition(_sitP));
  const toT = _sitT.copy(f.pos).sub(hip);
  const d = clamp(toT.length(), Math.abs(a - b) + 1e-3, a + b - 1e-3);
  const dirT = toT.normalize();
  const pole = toWorldDir(dir(0, 0.05, 1), _sitP);
  pole.addScaledVector(dirT, -pole.dot(dirT)).normalize();
  const cosA = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
  return out.copy(hip).addScaledVector(dirT, a * cosA).addScaledVector(pole, a * Math.sqrt(1 - cosA * cosA));
}

/** Pro Frame (pose.js: nach Idle und Laufen, vor den Gesten): Becken, Oberkörper, Hände. */
function applySit(dt) {
  if (sit.mode === "stand") { sit.amount = 0; return; }
  let t = 1;
  if (sit.mode === "down" || sit.mode === "up") {
    t = clamp((performance.now() / 1000 - sit.t0) / sit.dur, 0, 1);
  }
  const c = sitCurves(sit.mode, t);
  sit.amount = Math.max(c.back, c.drop);
  if (t >= 1 && (sit.mode === "down" || sit.mode === "up")) {
    const done = sit.onDone;
    sit.mode = sit.mode === "down" ? "seated" : "stand";
    sit.onDone = null;
    if (sit.mode === "stand") sit.amount = 0;
    if (done) done();
    if (sit.mode === "stand") return;
  }
  if (!feet.L || !rig.center) return;
  stance.bias = 0;                                          // im Sitzen nicht von einem Bein aufs andere
  // Füße näher zusammen, Knie zur Mitte (Fuß-IK in walk.js: applyLegs, nach diesem Schritt)
  const mid = _sitP.copy(feet.L.pos).add(feet.R.pos).multiplyScalar(0.5);
  feet.L.pos.lerp(mid, SIT.feetTogether * c.drop);
  feet.R.pos.lerp(mid, SIT.feetTogether * c.drop);
  feet.kneeIn = SIT.kneesIn * c.drop;
  // Becken auf die Sitzfläche, kippt dabei etwas nach hinten; Oberkörper lehnt sich vor und richtet sich auf
  translateBody(rig.center, 0, -SIT.hipDown * c.drop, -SIT.hipBack * c.back);
  rotate(rig.lower, AXIS.x, SIT.pelvisTilt * c.drop);
  rotate(rig.upper, AXIS.x, c.lean * 0.75 - SIT.pelvisTilt * c.drop * 0.6);
  rotate(rig.upper2, AXIS.x, c.lean * 0.25);
  rotate(rig.neck, AXIS.x, -c.lean * 0.55);                 // Blick bleibt ungefähr geradeaus
  // Hände übereinander in den Schoß (Mitte zwischen den Oberschenkeln, die rechte etwas höher darauf)
  if (c.hands > 0.001) {
    const lap = new THREE.Vector3(), along = new THREE.Vector3();
    for (const side of ["L", "R"]) {
      const hip = feet[side].leg.getWorldPosition(new THREE.Vector3());
      const knee = sitKneeGuess(side, new THREE.Vector3());
      lap.add(hip.clone().lerp(knee, SIT.handOnThigh));
      along.add(knee.sub(hip));
    }
    lap.multiplyScalar(0.5);
    along.normalize();
    for (const [side, sx, up] of [["L", 1, 0], ["R", -1, 0.022]]) {
      const p = lap.clone().add(toWorldDir(dir(SIT.handSpread * sx, SIT.handLift + up, -0.01), new THREE.Vector3()));
      reachTo(side, p, c.hands, dir(0.6 * sx, -0.3, -0.7));
      // Finger zeigen nach vorn und zur anderen Seite (die Hände liegen quer übereinander)
      aimWorld(rig["wrist" + side], rig["handTip" + side],
               along.clone().add(toWorldDir(dir(-0.75 * sx, -0.25, 0), new THREE.Vector3())), c.hands);
      hand(side, "relaxed", c.hands);
      orientPalm(side, dir(0, -1, 0.15), c.hands);          // Handflächen nach unten
    }
  }
}
