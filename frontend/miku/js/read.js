/* read.js - im Sitzen ab und zu ein Buch lesen und umblättern
   Teil des 3D-Assistenten (siehe viewer.html für die Ladereihenfolge).
   Alle Dateien sind klassische Skripte und teilen sich den globalen Bereich.

   Sitzt sie (chair.js) und ist nichts los, nimmt sie nach READ.after Sekunden ein Buch und liest eine Weile
   (READ.duration), blättert dabei alle READ.pageEvery Sekunden um. Jede Aktivität (chair.js: noteActivity),
   Aufstehen oder Einschlafen (sleep.js) legt das Buch weg.
   Requisiten in der .blend: Prop_Buch (aufgeschlagen, hängt an UpperBody2 - seine Lage dort ist die Lesehaltung)
   und Prop_Buch_Seite (die Seite, die umgeblättert wird). Lage, Achsen und Griffpunkte bestimmt dieser Code aus
   der Geometrie - verschiebt oder dreht man das Buch in Blender, folgen Hände und Umblättern von selbst.
   Bewegung: Clip Sitzen_Lesen aus Blender (Schleife, gebacken aus applyReadPose), sonst im Code. Das Umblättern
   und das Erscheinen des Buchs kommen immer aus dem Code. */

const READ = {
  enabled: true,
  after: [35, 90],           // Sekunden ruhig sitzen, bis sie zum Buch greift (zufällig dazwischen)
  duration: [30, 70],        // so lange liest sie
  pageEvery: [7, 13],        // Sekunden zwischen zwei Mal umblättern
  pageDur: 0.9,              // Dauer des Umblätterns (s)
  fade: 0.9,                 // Buch nehmen / weglegen (s)
  grip: { side: 0.128, down: 0.035, back: 0.012 },  // Griffpunkte am Rand (m im Buch-Raum)
  lookBoost: 4               // Blick ins Buch: Fokus so viel weiter unten (das Blicksystem ist für die Ferne geeicht)
};

const reading = { state: "none", t0: 0, amount: 0, next: 0, end: 0, nextPage: 0, pageT0: -1, clip: false };
const BOOK = { group: null, pivot: null, frame: null, flipSign: 1 };

function readingActive() { return reading.state === "open" || reading.state === "reading"; }
function readClipAvailable() {
  return typeof chairClips === "function" && chairClips() && !!clipLibrary.clips["Sitzen_Lesen"] && chair.seated;
}
/** Für clips.js: Idle-Schleife beim Lesen. */
function readIdleClip() { return readingActive() && reading.clip ? "Sitzen_Lesen" : null; }

/* ---- Buch aus dem Modell lösen (chair.js: setupProps) ---- */
function setupBook(root) {
  const book = root.getObjectByName("Prop_Buch"), page = root.getObjectByName("Prop_Buch_Seite");
  if (!book || !rig.upper2) { console.log("Buch: kein Prop_Buch in der GLB - kein Lesen"); return; }
  const inChest = () => new THREE.Matrix4();                           // beide hängen an UpperBody2
  const g = propFromSkinned(book, inChest);
  const p = page ? propFromSkinned(page, inChest) : null;
  // Buch-Raum aus der Geometrie: Mitte, Achsen nach Ausdehnung (breit = x, hoch = y, dünn = z)
  const pts = [];
  g.traverse(o => { if (o.isMesh) { const a = o.geometry.attributes.position; for (let i = 0; i < a.count; i++) pts.push(new THREE.Vector3().fromBufferAttribute(a, i)); } });
  const c = pts.reduce((s, v) => s.add(v), new THREE.Vector3()).multiplyScalar(1 / pts.length);
  const axes = principalAxes(pts, c);
  let [x, y] = axes;
  // y zur Oberkante (nach oben im Raum der Brust), z zur Leserin (zum Kopf)
  rig.upper2.updateMatrixWorld(true);
  const upLocal = rig.upper2.worldToLocal(rig.upper2.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 1, 0)));
  if (y.dot(upLocal) < 0) y.negate();
  const headLocal = rig.upper2.worldToLocal(rig.head.getWorldPosition(new THREE.Vector3()));
  let z = new THREE.Vector3().crossVectors(x, y);
  if (z.dot(headLocal.clone().sub(c)) < 0) { x.negate(); z.negate(); }
  BOOK.frame = { c, x, y, z };
  // um die Mitte zentrieren (dann skaliert das Buch beim Erscheinen um seine Mitte)
  g.traverse(o => { if (o.isMesh) o.geometry.translate(-c.x, -c.y, -c.z); });
  g.position.copy(c);
  if (p) {
    // Seite: Drehachse = Buchrücken (durch die Mitte, Richtung y), auf Höhe der Seite
    const pp = [];
    p.traverse(o => { if (o.isMesh) { const a = o.geometry.attributes.position; for (let i = 0; i < a.count; i++) pp.push(new THREE.Vector3().fromBufferAttribute(a, i)); } });
    const pc = pp.reduce((s, v) => s.add(v), new THREE.Vector3()).multiplyScalar(1 / pp.length);
    const zLevel = Math.min(...pp.map(v => v.clone().sub(c).dot(z)));
    const pivot = new THREE.Group();
    const basis = new THREE.Matrix4().makeBasis(x, y, z);
    pivot.quaternion.setFromRotationMatrix(basis);
    pivot.position.copy(z.clone().multiplyScalar(zLevel));                // relativ zur Buchmitte
    const toPivot = new THREE.Matrix4().compose(c.clone().add(pivot.position), pivot.quaternion, new THREE.Vector3(1, 1, 1)).invert();
    p.traverse(o => { if (o.isMesh) o.geometry.applyMatrix4(toPivot); });
    for (const m of [...p.children]) pivot.add(m);
    BOOK.flipSign = pc.clone().sub(c).dot(x) >= 0 ? 1 : -1;               // liegt rechts (+x) oder links
    pivot.userData.baseQ = pivot.quaternion.clone();
    g.add(pivot);
    BOOK.pivot = pivot;
  }
  g.visible = false;
  rig.upper2.add(g);
  BOOK.group = g;
  console.log("Buch: " + (BOOK.pivot ? "mit Seite zum Umblättern" : "ohne Seite"));
}
/** Hauptachsen einer Punktwolke (Potenzmethode auf der Kovarianz): [größte, zweite, kleinste]. */
function principalAxes(pts, c) {
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of pts) {
    const d = [p.x - c.x, p.y - c.y, p.z - c.z];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += d[i] * d[j];
  }
  const mul = (M, v) => new THREE.Vector3(M[0][0] * v.x + M[0][1] * v.y + M[0][2] * v.z,
                                          M[1][0] * v.x + M[1][1] * v.y + M[1][2] * v.z,
                                          M[2][0] * v.x + M[2][1] * v.y + M[2][2] * v.z);
  const power = (M, start) => { let v = start.clone().normalize(); for (let k = 0; k < 60; k++) v = mul(M, v).normalize(); return v; };
  const a = power(C, new THREE.Vector3(1, 0.3, 0.2));
  const lam = mul(C, a).dot(a);
  const C2 = C.map((row, i) => row.map((v, j) => v - lam * a.getComponent(i) * a.getComponent(j)));
  let b = power(C2, new THREE.Vector3(0.2, 1, 0.3));
  b.addScaledVector(a, -b.dot(a)).normalize();
  return [a, b, new THREE.Vector3().crossVectors(a, b).normalize()];
}

/* ---- Ablauf ---- */
const readRand = ([a, b]) => a + Math.random() * (b - a);
function startReading() {
  if (!BOOK.group || readingActive()) return false;
  const now = performance.now() / 1000;
  reading.state = "open"; reading.t0 = now;
  reading.end = now + READ.fade + readRand(READ.duration);
  reading.nextPage = now + READ.fade + readRand(READ.pageEvery);
  reading.clip = readClipAvailable();
  if (reading.clip && typeof startIdleClips === "function") startIdleClips();   // Sitzen_Idle -> Sitzen_Lesen
  if (typeof updateReadPanel === "function") updateReadPanel();
  return true;
}
function stopReading() {
  if (!readingActive()) return;
  const now = performance.now() / 1000;
  const from = reading.amount;
  reading.state = "close";
  reading.t0 = now - (1 - from) * READ.fade;                       // halb offen: kürzer schließen
  reading.next = now + readRand(READ.after);
  if (reading.clip && typeof startIdleClips === "function") startIdleClips();   // zurück zu Sitzen_Idle
  if (typeof updateReadPanel === "function") updateReadPanel();
}

/** Pro Sekunde: anfangen, aufhören. */
function readTick() {
  const now = performance.now() / 1000;
  if (typeof chair === "undefined" || chair.state !== "seated") { reading.next = 0; if (readingActive()) stopReading(); return; }
  if (!reading.next) reading.next = now + readRand(READ.after);
  if (readingActive()) { if (now >= reading.end) stopReading(); return; }
  if (!READ.enabled || reading.state !== "none" || now < reading.next) return;
  const quiet = !gesture && !(typeof isSpeaking === "function" && isSpeaking()) &&
                !(typeof sleep !== "undefined" && sleep.state !== "awake") && !stageState.debugCamera;
  if (quiet && now - chair.lastActive > 5) startReading();
}

/** Pro Bild (pose.js, nach applySleep): Zeitverlauf, Buch zeigen, Seite blättern, Haltung im Code. */
function applyRead(dt) {
  const now = performance.now() / 1000;
  if (reading.state === "open") {
    reading.amount = clamp((now - reading.t0) / READ.fade, 0, 1);
    if (reading.amount >= 1) reading.state = "reading";
  } else if (reading.state === "close") {
    reading.amount = 1 - clamp((now - reading.t0) / READ.fade, 0, 1);
    if (reading.amount <= 0) { reading.state = "none"; reading.clip = false; if (typeof updateReadPanel === "function") updateReadPanel(); }
  } else {
    reading.amount = reading.state === "reading" ? 1 : 0;
  }
  // Umblättern
  if (reading.state === "reading" && now >= reading.nextPage && reading.pageT0 < 0) {
    reading.pageT0 = now;
    reading.nextPage = now + READ.pageDur + readRand(READ.pageEvery);
  }
  let flip = 0;
  if (reading.pageT0 >= 0) {
    const k = (now - reading.pageT0) / READ.pageDur;
    if (k >= 1 || !readingActive()) reading.pageT0 = -1;
    else flip = k;
  }
  reading.flip = flip;
  if (BOOK.group) {
    const s = reading.amount;
    BOOK.group.visible = s > 0.02;
    const e = s * s * (3 - 2 * s);
    BOOK.group.scale.setScalar(Math.max(0.02, e));
    if (BOOK.pivot) {
      const ang = Math.PI * EASE.inOutSine(flip);
      BOOK.pivot.quaternion.copy(BOOK.pivot.userData.baseQ)
        .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -ang * BOOK.flipSign));
      BOOK.pivot.visible = flip > 0;                                    // ruhig liegt sie genau auf dem Block
    }
  }
  // Blick ins Buch (idle.js: Blickfokus auf die Buchmitte, solange sie liest)
  if (reading.amount > 0.4 && BOOK.frame && typeof lookAtPoint === "function" && typeof camera !== "undefined" &&
      typeof renderer !== "undefined" && renderer) {
    // Das Blicksystem ist auf Punkte in Bildschirmentfernung geeicht - das Buch liegt 30 cm vor ihr: Punkt
    // vom Kopf aus gesehen READ.lookBoost-mal so weit unten ansetzen, sonst senkt sie den Blick kaum
    const r = renderer.domElement.getBoundingClientRect();
    const toPx = w => { const v = w.project(camera); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; };
    const [bx, by] = toPx(rig.upper2.localToWorld(BOOK.frame.c.clone()));
    const [hx, hy] = toPx(rig.head.getWorldPosition(new THREE.Vector3()));
    lookAtPoint(hx + (bx - hx) * READ.lookBoost, hy + (by - hy) * READ.lookBoost, 0.4);
  }
  if (reading.amount < 0.001 || reading.clip || !rig.head) return;
  applyReadPose(reading.amount);
}
/** Kopf zum Buch (Vorlage des Clips Sitzen_Lesen, bake.js). Die Hände kommen spät (applyReadHands). */
function applyReadPose(a) {
  rotate(rig.upper2, AXIS.x, 0.05 * a);
  turnHead(0.04 * a, 0.30 * a, 0.04 * a);                          // dazu kommt der Blickfokus aufs Buch
}

/** Später Schritt (pose.js, nach Beinen und Nachschwingen): Hände an den Rand des Buchs. */
function applyReadHands() {
  const a = reading.amount;
  if (a < 0.001 || !BOOK.frame || !rig.upper2) return;
  const f = BOOK.frame, g = READ.grip;
  rig.upper2.updateMatrixWorld(true);
  const toW = v => rig.upper2.localToWorld(v.clone());
  const center = toW(f.c);
  const ends = [1, -1].map(s => toW(f.c.clone().addScaledVector(f.x, s * g.side).addScaledVector(f.y, -g.down).addScaledVector(f.z, -g.back)));
  const shL = rig.armL.getWorldPosition(new THREE.Vector3());
  const [pL, pR] = ends[0].distanceTo(shL) < ends[1].distanceTo(shL) ? ends : [ends[1], ends[0]];
  // Beim Umblättern hebt die Hand an der umgeblätterten Seite kurz an
  const bump = reading.flip > 0 ? Math.sin(Math.PI * Math.min(1, reading.flip * 1.6)) * 0.03 : 0;
  const pageSide = toW(f.c.clone().addScaledVector(f.x, 0.1 * BOOK.flipSign));     // dort liegt die Seite
  const flipHand = pL.distanceTo(pageSide) < pR.distanceTo(pageSide) ? "L" : "R";
  const up = toW(f.c.clone().add(f.z)).sub(center).normalize();
  for (const [side, p, sx] of [["L", pL, 1], ["R", pR, -1]]) {
    const target = side === flipHand ? p.clone().addScaledVector(up, bump) : p;
    reachTo(side, target, a, dir(0.55 * sx, -0.65, -0.3));
    hand(side, "half", a);
    orientPalm(side, center.clone().sub(p).normalize().addScaledVector(up, 0.6).normalize(), a);   // zur Mitte, etwas nach oben
  }
}

/* ---- Panel-Abschnitt (unter "🪑 Stuhl") ---- */
let readPanel = null;
function buildReadSection(panel) {
  const anchor = document.getElementById("anim-heading");
  const add = el => panel.insertBefore(el, anchor);
  add(makeHeading("📖 Lesen"));
  const now = document.createElement("button");
  now.onclick = async () => {
    if (readingActive()) { stopReading(); return; }
    if (getChairState() !== "seated") { if (!(await chairSitDown())) return; }
    startReading();
  };
  add(now);
  add(makeToggle("Liest im Sitzen von selbst", () => READ.enabled, on => { READ.enabled = on; }));
  readPanel = { now };
  updateReadPanel();
}
function updateReadPanel() {
  if (!readPanel) return;
  readPanel.now.textContent = readingActive() ? "📕 Buch weglegen" : "📖 Hinsetzen und lesen";
}

(function setupReading() {
  setInterval(readTick, 1000);
})();
