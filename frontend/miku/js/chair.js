/* chair.js - Requisiten (Stuhl, Zeigestock) und der Ablauf rund ums Sitzen
   Teil des 3D-Assistenten (siehe viewer.html für die Ladereihenfolge; nach sit.js und gestures.js).
   Alle Dateien sind klassische Skripte und teilen sich den globalen Bereich.

   Requisiten kommen aus der .blend (mit der GLB exportiert): Objekte "Prop_Stuhl" und "Prop_Zeigestock"
   mit Armature-Modifier (eine Vertexgruppe: Root bzw. Wrist.L). Hier werden sie zu eigenen Objekten:
     Stuhl      steht frei im Raum (nicht mehr an der Figur); seine Lage in der .blend ist die Lage beim
                Sitzen (hinter ihr) - verschiebt man ihn dort, sitzt sie im Viewer entsprechend.
     Zeigestock hängt an der linken Hand, fährt bei der Geste "🪄 Zeigestock" aus ihr heraus (PROPS).

   Ablauf (Zustandsautomat, chair.state):
     none      kein Stuhl im Bild
     fetch     holt ihn: läuft links aus dem Bild, kommt mit dem Stuhl zurück (Tragen: applyCarry)
     place     stellt ihn ab (Clip Stuhl_Abstellen), geht vor ihn
     ready     Stuhl steht, sie steht
     down      setzt sich (Clip Sitzen_Hinsetzen)
     seated    sitzt (Sitzen_Idle in Schleife: Atmen, Blick und Mimik laufen live obendrauf)
     up        steht auf (Sitzen_Aufstehen) -> ready
   Auslöser: CHAIR.idleMinutes lang nichts los (kein Chat, keine Antwort, keine Geste, kein Klick), Fenster
   sichtbar -> Stuhl holen (bzw. hingehen, wenn er schon steht) und hinsetzen. Kommt etwas, wofür sie stehen
   muss (Geste, Laufen, Board; actions.js, stations.js, gestures.js: ensureStanding), steht sie erst auf.
   Sprechen und Mimik gehen auch im Sitzen.
   Ohne die Clips (oder "Gesten aus Blender" aus) rechnet sit.js dieselben Bewegungen im Code.

   Von außen: chairSitDown(), chairStandUp(), chairPutAway(), getChairState()                      */

const CHAIR = {
  enabled: true,
  idleMinutes: 3,          // so lange nichts los -> Stuhl holen und hinsetzen (0 = nie von selbst; Panel)
  exitSx: -0.16,           // hier geht sie links aus dem Bild (Anteil der Fensterbreite) ...
  away: 0.9,               // ... und bleibt so lange draußen (s)
  tempo: 1.1,              // Lauftempo dabei (1 = normal)
  // Tragen: Sitzmitte so weit vor ihr und so hoch angehoben (m); der Stuhl schaut dabei zu ihrer rechten
  // Seite - nach dem Abstellen also zum Publikum, wenn sie von links hereinkommt.
  carry: { forward: 0.47, lift: 0.30 },
  // Griffe (m) vom Stuhl aus gesehen: x = seine linke Seite, y = hoch, z = nach vorn (Sitz-Mitte = 0):
  // beide Hände an der rechten Sitzkante, die rechte vorn, die linke hinten
  grips: { R: [-0.24, 0.40, 0.17], L: [-0.24, 0.40, -0.17] },
  releaseAt: 0.60,         // Stuhl_Abstellen: ab diesem Anteil (der Geste, 2,4 s) steht der Stuhl, die Hände lassen los
  frontGap: 0.16,          // so weit vor der Vorderkante des Stuhls geht sie zu ihrem Platz (m)
  colliders: true          // Zöpfe fallen nicht durch Sitz und Lehne (physics.js)
};

const chair = {
  state: "none", token: 0, busy: null,       // busy: Promise des laufenden Ablaufs
  obj: null, center: new THREE.Vector3(),    // Stuhl (Gruppe im Raum) und Mitte seiner Standfläche (Stuhl-Raum)
  holding: false, carry: 0,                  // trägt sie ihn? / Gewicht der Trage-Haltung (0..1, weich)
  follow: null,                              // Stuhl folgt beim Abstellen den Händen: {h0, c0}
  seated: false,                             // für clips.js: Idle = Sitzen_Idle
  lastActive: performance.now() / 1000,
  colliders: []
};
const PROPS = { stick: null, stickShown: 0 };

/* ---- Requisiten aus der GLB --------------------------------------------------------- */

/** Ein Requisit, das per Armature-Modifier fest an EINEM Knochen hängt, in eigene (unverformte) Meshes
    umbauen. In der GLB liegen die Vertices in Blenders Ruhepose; relativ zum Knochen gilt für jede Pose
    boneInverse * bindMatrix * Vertex. toTarget(bone) = Knochen-Raum -> Zielraum. Gibt eine Gruppe zurück;
    die Haut-Meshes verschwinden. */
function propFromSkinned(group, toTarget) {
  const out = new THREE.Group();
  out.name = group.name;
  const meshes = [];
  group.traverse(o => { if (o.isMesh) meshes.push(o); });
  for (const m of meshes) {
    const geo = m.geometry.clone();
    let toBone = m.matrixWorld.clone(), bone = null;
    if (m.isSkinnedMesh && geo.attributes.skinIndex) {
      const bi = geo.attributes.skinIndex.getX(0);
      bone = m.skeleton.bones[bi];
      toBone = new THREE.Matrix4().multiplyMatrices(m.skeleton.boneInverses[bi], m.bindMatrix);
    }
    geo.deleteAttribute("skinIndex"); geo.deleteAttribute("skinWeight");
    geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(toTarget(bone), toBone));
    const mesh = new THREE.Mesh(geo, m.material);
    mesh.name = m.name;
    mesh.layers.mask = m.layers.mask;
    mesh.renderOrder = m.renderOrder;
    mesh.userData = Object.assign({}, m.userData);
    const i = typeof styledMeshes !== "undefined" ? styledMeshes.indexOf(m) : -1;   // Anime/Standard (toon-shader.js)
    if (i >= 0) styledMeshes[i] = mesh;
    out.add(mesh);
  }
  group.parent.remove(group);
  return out;
}

/** Beim Laden (main.js): Stuhl und Zeigestock aus dem Modell lösen und verstecken. */
function setupProps(root) {
  root.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const stuhl = root.getObjectByName("Prop_Stuhl");
  if (stuhl) {
    // Koordinaten: Figur-Raum beim Sitzen (der Knochen Root steht still - seine Lage beim Laden gilt immer)
    chair.obj = propFromSkinned(stuhl, bone => (bone ? toRoot.clone().multiply(bone.matrixWorld) : toRoot));
    const box = new THREE.Box3().setFromObject(chair.obj);
    chair.center.set((box.min.x + box.max.x) / 2, 0, (box.min.z + box.max.z) / 2);
    chair.size = box.getSize(new THREE.Vector3());
    chair.obj.visible = false;
    chair.obj.matrixAutoUpdate = false;                     // Lage setzt dieser Code (placeChair...)
    scene.add(chair.obj);
    console.log("Stuhl: " + chair.size.toArray().map(v => v.toFixed(2)).join(" x ") + " m, Mitte " +
                chair.center.toArray().map(v => v.toFixed(2)).join(", "));
  } else {
    console.log("Stuhl: kein Prop_Stuhl in der GLB - Sitzen nur ohne Stuhl (Panel)");
  }
  const stock = root.getObjectByName("Prop_Zeigestock");
  if (stock && rig.wristL) {
    // In den Raum der Hand (Wrist.L) umrechnen; Ursprung = Griffende, +z = Richtung des Stocks (fährt aus der Faust)
    const toHand = new THREE.Matrix4().copy(rig.wristL.matrixWorld).invert();
    const g = propFromSkinned(stock, bone => (bone === rig.wristL ? new THREE.Matrix4() :
      bone ? toHand.clone().multiply(bone.matrixWorld) : toHand));
    const pts = [];
    g.traverse(o => { if (o.isMesh) { const p = o.geometry.attributes.position; for (let i = 0; i < p.count; i++) pts.push(new THREE.Vector3().fromBufferAttribute(p, i)); } });
    const mid = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length);
    const far = pts.reduce((a, p) => (p.distanceToSquared(mid) > a.distanceToSquared(mid) ? p : a), pts[0]);
    let axis = far.clone().sub(mid).normalize();                // Längsachse - Richtung noch offen
    const proj = pts.map(p => p.clone().sub(mid).dot(axis));
    const endA = mid.clone().addScaledVector(axis, Math.min(...proj)), endB = mid.clone().addScaledVector(axis, Math.max(...proj));
    // Der Griff ist das Ende an der Hand (näher am Handgelenk = Ursprung dieses Raums) - von dort zeigt +z
    // zur Spitze. (Früher: "weitester Punkt von der Mitte" = Spitze - das konnte auch der Griff sein.)
    const handEnd = endA.lengthSq() < endB.lengthSq() ? endA : endB, tipEnd = handEnd === endA ? endB : endA;
    axis = tipEnd.clone().sub(handEnd).normalize();
    const base = handEnd;
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis);
    const toStick = new THREE.Matrix4().compose(base, q, new THREE.Vector3(1, 1, 1)).invert();
    g.traverse(o => { if (o.isMesh) o.geometry.applyMatrix4(toStick); });
    g.position.copy(base); g.quaternion.copy(q);
    g.visible = false;
    rig.wristL.add(g);
    PROPS.stick = g;
  }
  // Stand der Stuhl beim letzten Mal noch im Raum (room.js hat den Zustand vielleicht schon vor dem Modell geladen)
  if (typeof setupBook === "function") setupBook(root);              // Buch zum Lesen (read.js)
  const pending = chair.pending || (typeof room !== "undefined" && room.chair && room.chair.matrix);
  chair.pending = null;
  if (pending) restoreChair({ matrix: pending });
}

/** Requisit zeigen (0 = weg, 1 = ganz): der Zeigestock fährt aus der Faust heraus. Gilt für dieses Bild. */
function setPropShown(name, amount) {
  if (name === "stick") PROPS.stickShown = Math.max(PROPS.stickShown, clamp(amount, 0, 1));
}

/* ---- Lage des Stuhls ------------------------------------------------------------------ */
const _cm = new THREE.Matrix4(), _cm2 = new THREE.Matrix4(), _cq = new THREE.Quaternion(), _cv = new THREE.Vector3();

/** Stuhl-Raum -> Figur-Raum beim Tragen (lift = wie hoch angehoben). */
function carryMatrix(lift, out = new THREE.Matrix4()) {
  const c = CHAIR.carry;
  out.makeTranslation(0, lift, c.forward);
  out.multiply(_cm2.makeRotationY(-Math.PI / 2));
  return out.multiply(_cm2.makeTranslation(-chair.center.x, 0, -chair.center.z));
}
/** Weltlage eines Griffs (Stuhl-Raum: Mitte + CHAIR.grips) bei gegebener Stuhl-Matrix (Welt). */
function chairGripWorld(side, chairWorld, out = new THREE.Vector3()) {
  const g = CHAIR.grips[side];
  return out.set(chair.center.x + g[0], g[1], chair.center.z + g[2]).applyMatrix4(chairWorld);
}
function chairWorldFromCarry(lift, out = new THREE.Matrix4()) {
  modelRoot.updateMatrixWorld();
  return out.multiplyMatrices(modelRoot.matrixWorld, carryMatrix(lift, _cm));
}
function showChair(matrix) {
  if (!chair.obj) return;
  chair.obj.matrix.copy(matrix);
  chair.obj.matrixWorldNeedsUpdate = true;
  chair.obj.visible = true;
}
/** Wo sie stehen muss, um sich zu setzen (Welt): Ursprung des Stuhl-Raums, Blick wie der Stuhl. */
function chairSeatSpot() {
  const m = chair.obj.matrix, p = new THREE.Vector3().setFromMatrixPosition(m);
  const f = new THREE.Vector3(0, 0, 1).transformDirection(m);
  return { x: p.x, z: p.z, yaw: Math.atan2(f.x, f.z), front: f };
}

/* ---- Tragen (prozedural, auch beim Gehen) ------------------------------------------------ */
/** Pro Frame (pose.js, vor den Gesten): Hände an die Griffe des getragenen Stuhls. */
function applyCarry(dt) {
  // weich ein- und ausblenden (wie ein Clip), damit die Arme beim Übergang zum Abstellen nicht springen
  chair.carry = chair.holding ? 1 : damp(chair.carry, 0, 1 / Math.max(CLIPS.fade, 0.05) * 3, dt);
  if (chair.carry <= 0.001 || !modelRoot) { chair.carry = chair.holding ? chair.carry : 0; return; }
  const w = chair.carry;
  const m = chairWorldFromCarry(CHAIR.carry.lift);
  holdChair(m, w);
  rotate(rig.upper, AXIS.x, -0.04 * w);                    // hält das Gewicht: Oberkörper minimal zurück
}
/** Hände an die Griffe eines Stuhls (Weltmatrix), Gewicht w. */
function holdChair(m, w) {
  for (const [side, sx] of [["L", 1], ["R", -1]]) {
    const p = chairGripWorld(side, m);
    reachTo(side, p, w, dir(0.55 * sx, -0.6, -0.55));
    hand(side, "half", w);
    orientPalm(side, dir(-0.35 * sx, -0.2, 1), w);          // Handfläche zur Sitzkante
  }
}

/** Stuhl abstellen (Vorlage für den Clip Stuhl_Abstellen und Ersatz ohne ihn): senken, dabei in die Knie
    und vorbeugen, loslassen, aufrichten. Der Stuhl selbst folgt im Viewer den Händen (updateProps). */
function placeChairGesture(t, g) {
  const lower = keys(t, [[0, 0], [0.10, 0], [CHAIR.releaseAt - 0.02, 1, "inOut"], [1, 1]]);
  const bend = keys(t, [[0, 0], [0.12, 0.08, "in"], [CHAIR.releaseAt - 0.04, 1, "inOut"], [CHAIR.releaseAt + 0.12, 1], [1, 0, "inOut"]]);
  const hold = keys(t, [[0, 1], [CHAIR.releaseAt, 1], [CHAIR.releaseAt + 0.16, 0, "inOut"], [1, 0]]);
  translateBody(rig.center, 0, -0.20 * bend, -0.06 * bend);   // in die Knie (die Füße bleiben stehen)
  rotate(rig.upper, AXIS.x, 0.34 * bend);
  rotate(rig.upper2, AXIS.x, 0.08 * bend);
  rotate(rig.neck, AXIS.x, 0.10 * bend);                      // schaut auf den Stuhl
  if (hold > 0.001) holdChair(chairWorldFromCarry(CHAIR.carry.lift * (1 - lower)), hold);
  g.shift(0);
}

/* ---- Pro Frame nach der Pose (main.js) -------------------------------------------------- */
const _hL = new THREE.Vector3(), _hR = new THREE.Vector3();
function updateProps(dt) {
  // Zeigestock: ein- und ausfahren (nur, solange eine Geste ihn verlangt)
  if (PROPS.stick) {
    const s = PROPS.stickShown;
    PROPS.stick.visible = s > 0.02;
    PROPS.stick.scale.set(1, 1, Math.max(0.02, s));
    PROPS.stickShown = 0;
  }
  if (!chair.obj || !modelRoot) return;
  if (chair.holding) showChair(chairWorldFromCarry(CHAIR.carry.lift));
  if (chair.follow && chair.follow.mode === "lift") {       // beim Aufheben: folgt den Händen, sobald sie zugreifen
    const f = chair.follow;
    if (f.progress() >= 1 - CHAIR.releaseAt) {
      rig.wristL.getWorldPosition(_hL); rig.wristR.getWorldPosition(_hR);
      const h = _hL.add(_hR).multiplyScalar(0.5);
      if (!f.h0) { f.h0 = h.clone(); f.c0 = new THREE.Vector3().setFromMatrixPosition(chair.obj.matrix); }
      const pos = f.c0.clone().add(h.sub(f.h0));
      pos.y = Math.max(f.c0.y, pos.y);
      chair.obj.matrix.setPosition(pos);
      chair.obj.matrixWorldNeedsUpdate = true;
    }
  } else if (chair.follow) {                                // beim Abstellen: folgt der Mitte zwischen den Händen
    const f = chair.follow;
    rig.wristL.getWorldPosition(_hL); rig.wristR.getWorldPosition(_hR);
    const h = _hL.add(_hR).multiplyScalar(0.5);
    if (!f.h0) { f.h0 = h.clone(); f.c0 = new THREE.Vector3().setFromMatrixPosition(chair.obj.matrix); }
    const pos = f.c0.clone().add(h.sub(f.h0));
    // Losgelassen, sobald er auf dem Boden steht - spätestens bei CHAIR.releaseAt (falls der Clip ihn in
    // Blender nicht ganz absetzt); danach heben die Hände ihn nicht wieder mit hoch
    const done = pos.y <= 0.003 || f.progress() >= CHAIR.releaseAt;
    if (done || pos.y < 0) pos.y = 0;
    chair.obj.matrix.setPosition(pos);
    chair.obj.matrixWorldNeedsUpdate = true;
    if (done) { chair.follow = null; updateChairColliders(); }
  }
}

/* ---- Zöpfe gegen den Stuhl (physics.js: PHYSICS.extraColliders) -------------------------- */
function updateChairColliders() {
  if (typeof PHYSICS === "undefined") return;
  const list = [];
  if (CHAIR.colliders && chair.obj && chair.obj.visible && !chair.holding && !chair.follow) {
    const c = chair.center, s = chair.size, seatY = 0.40, half = s.x * 0.42;
    const P = (x, y, z) => new THREE.Vector3(c.x + x, y, c.z + z);
    // Sitzfläche: zwei Kapseln quer; Lehne: eine Kapsel oben quer (Stuhl-Raum, am Stuhl-Objekt)
    list.push({ bone: chair.obj, a: P(-half, seatY - 0.03, 0.10), b: P(half, seatY - 0.03, 0.10), r: 0.05 });
    list.push({ bone: chair.obj, a: P(-half, seatY - 0.03, -0.12), b: P(half, seatY - 0.03, -0.12), r: 0.05 });
    list.push({ bone: chair.obj, a: P(-half, seatY + 0.30, -s.z * 0.40), b: P(half, seatY + 0.30, -s.z * 0.40), r: 0.05 });
  }
  PHYSICS.extraColliders = list;
}

/* ---- Ablauf ------------------------------------------------------------------------------ */
const chairWait = s => new Promise(r => setTimeout(r, s * 1000));
const chairClips = () => CLIPS.gesturesFromBlender && typeof clipLibrary !== "undefined" &&
                         !!clipLibrary.clips.Sitzen_Hinsetzen && !!clipLibrary.clips.Sitzen_Aufstehen;

/** Es ist etwas los (Chat, Antwort, Klick, Geste): Zeit bis zum Hinsetzen beginnt neu. */
function noteActivity() {
  chair.lastActive = performance.now() / 1000;
  if (typeof wakeOnActivity === "function") wakeOnActivity();      // schläft sie, wacht sie auf (sleep.js)
  if (typeof stopReading === "function") stopReading();            // liest sie, legt sie das Buch weg (read.js)
}
/** Sitzt sie (oder setzt sich gerade)? Dann muss sie für Gesten und Laufen erst aufstehen. */
function chairNeedsStandUp() { return chair.state === "down" || chair.state === "seated"; }
/** Für clips.js: solange sie sitzt, ist das Idle der Clip Sitzen_Idle. */
function chairSeated() { return chair.seated; }
function getChairState() { return chair.state; }

/** Bis sie steht (Promise true): sitzt sie, steht sie auf; holt sie gerade den Stuhl, bricht das ab. */
function ensureStanding() {
  noteActivity();
  if (chair.state === "putaway") return chairCancelFetch().then(() => true);   // trägt ihn gerade hinaus
  if (typeof sleep !== "undefined" && sleep.state !== "awake")     // erst aufwachen, dann aufstehen
    return ensureAwake().then(() => ensureStanding());
  if (chair.state === "seated" || chair.state === "down") return chairStandUp();
  if (chair.state === "up" || chair.state === "place") return (chair.busy || Promise.resolve(true)).then(() => true);
  if (chair.state === "fetch") return chairCancelFetch().then(() => true);
  return Promise.resolve(true);
}

/** Nichts los, Fenster sichtbar, sie steht im Idle -> hinsetzen (pro Sekunde geprüft). */
function chairTick() {
  if (!CHAIR.enabled || !(CHAIR.idleMinutes > 0) || !modelRoot || !chair.obj || document.hidden) return;
  if (chair.state !== "none" && chair.state !== "ready") return;
  const now = performance.now() / 1000;
  if (now - chair.lastActive < CHAIR.idleMinutes * 60) return;
  const idle = (idleEnabled || idleClipActive()) && !gesture && !walk.target && walk.mode === "none";
  const quiet = !(typeof isSpeaking === "function" && isSpeaking()) && !(typeof PDA !== "undefined" && PDA.saying) &&
                !(typeof room !== "undefined" && (room.pushing || room.fetching || room.drag));
  if (!idle || !quiet || stageState.narrow || MODE === "companion" || stageState.debugCamera) return;
  chairSitDown();
}

/** Stuhl holen (falls er noch nicht steht), hingehen und hinsetzen. Promise true = sitzt. */
function chairSitDown() {
  if (!modelRoot || !chair.obj) return Promise.resolve(false);
  if (chair.state === "seated" || chair.state === "down") return chair.busy || Promise.resolve(true);
  if (chair.state !== "none" && chair.state !== "ready") return Promise.resolve(false);
  const token = ++chair.token;
  chair.busy = (async () => {
    if (chair.state === "none" && !(await chairFetch(token))) return false;
    if (token !== chair.token) return false;
    if (!(await chairGoToSeat(token))) return false;
    if (token !== chair.token) return false;
    return chairSitTransition(true, token);
  })().finally(() => { if (token === chair.token) chair.busy = null; });
  return chair.busy;
}

/** Links aus dem Bild gehen, mit dem Stuhl zurückkommen und ihn abstellen. */
async function chairFetch(token) {
  chair.state = "fetch";
  const ok = s => s && token === chair.token;
  // Wo sie stehen bleibt: so, dass der Stuhl danach hinter ihrem Startplatz (x = 0, z = 0) steht - sie
  // sitzt dann dort. Getragen wird er vor ihr (+x, sie schaut nach rechts).
  const stop = { x: chair.center.x - CHAIR.carry.forward, z: chair.center.z };
  if (!ok(await walkTo({ sx: CHAIR.exitSx, face: "left", tempo: CHAIR.tempo }))) return false;
  await chairWait(CHAIR.away);
  if (token !== chair.token) return false;
  chair.holding = true; chair.carry = 1;                    // jetzt hat sie ihn (außerhalb des Bilds)
  showChair(chairWorldFromCarry(CHAIR.carry.lift));
  updateChairColliders();
  if (!ok(await walkTo({ x: stop.x, z: stop.z, yaw: Math.PI / 2, tempo: CHAIR.tempo }))) return false;
  return chairPlace(token);
}

/** Getragenen Stuhl abstellen (Clip Stuhl_Abstellen oder im Code), Stuhl folgt dabei den Händen. */
async function chairPlace(token) {
  chair.state = "place";
  const name = "🪑 Stuhl abstellen", def = GESTURES[name];
  chair.holding = false;                                    // Trage-Haltung blendet aus, der Clip übernimmt
  const dur = playGesture(name) || def.dur;                 // Clip: inkl. Ausklingen (länger als def.dur)
  const t0 = performance.now() / 1000;
  chair.follow = { h0: null, c0: null, progress: () => (performance.now() / 1000 - t0) / def.dur };
  await chairWait(dur + 0.1);
  chair.follow = null;
  const m = chair.obj.matrix, pos = new THREE.Vector3().setFromMatrixPosition(m);
  if (pos.y !== 0) { pos.y = 0; m.setPosition(pos); chair.obj.matrixWorldNeedsUpdate = true; }
  updateChairColliders();
  chair.state = "ready";
  saveChairState();
  return token === chair.token;
}

/** Vor den Stuhl gehen: erst nach vorn bis vor seine Vorderkante, dann seitlich davor, zuletzt rückwärts auf
    den Platz (ohne sich umzudrehen) - so geht sie nicht durch den Stuhl. */
async function chairGoToSeat(token) {
  const spot = chairSeatSpot(), f = spot.front;
  const r = new THREE.Vector3(f.z, 0, -f.x);                // rechts vom Stuhl aus (in der Bodenebene)
  const front = (chair.size ? chair.size.z / 2 : 0.29) + (chair.center.z) + CHAIR.frontGap;   // vor der Vorderkante
  const me = modelRoot.position;
  const rel = new THREE.Vector3(me.x - spot.x, 0, me.z - spot.z);
  const side = rel.dot(r), ahead = rel.dot(f);
  const at = (a, b) => ({ x: spot.x + r.x * a + f.x * b, z: spot.z + r.z * a + f.z * b });
  const ok = s => s && token === chair.token;
  if (Math.abs(side) > 0.05 || ahead < front - 0.05) {
    if (Math.abs(side) > 0.05 && ahead < front - 0.02) {
      const w1 = at(side, front);
      if (!ok(await walkTo({ x: w1.x, z: w1.z, yaw: spot.yaw, tempo: CHAIR.tempo }))) return false;
    }
    const w2 = at(0, front);
    if (!ok(await walkTo({ x: w2.x, z: w2.z, yaw: spot.yaw, tempo: CHAIR.tempo }))) return false;
  }
  const classic = WALK.classic;                             // rückwärts treten: mit einzelnen Schritten (walk.js)
  WALK.classic = false;
  try {
    return ok(await walkTo({ x: spot.x, z: spot.z, yaw: spot.yaw, shuffle: true, tempo: 0.8 }));
  } finally { WALK.classic = classic; }
}

/** Hinsetzen (down = true) oder aufstehen - Clips aus Blender oder im Code (sit.js). */
function chairSitTransition(down, token) {
  chair.state = down ? "down" : "up";
  return new Promise(resolve => {
    const finish = () => {
      if (token !== chair.token) { resolve(false); return; }
      chair.state = down ? "seated" : "ready";
      resolve(true);
    };
    if (chairClips()) {
      chair.seated = down;                                  // Idle danach: Sitzen_Idle bzw. wieder das im Stand
      const name = down ? "Sitzen_Hinsetzen" : "Sitzen_Aufstehen";
      playClip(name, { loop: false });
      if (typeof markActiveAnimation === "function") markActiveAnimation(IDLE_NAME);
      setTimeout(finish, clipLibrary.clips[name].clip.duration * 1000);
    } else {
      chair.seated = false;
      if (currentAction) stopClip();
      idleEnabled = true;
      if (!down) sit.mode = "seated";
      sitTransition(down, finish);
    }
  });
}

/** Aufstehen (Promise true, wenn sie steht). */
function chairStandUp() {
  if (typeof sleep !== "undefined" && sleep.state !== "awake") return ensureAwake().then(() => chairStandUp());
  if (chair.state === "up") return chair.busy || Promise.resolve(true);
  if (chair.state !== "seated" && chair.state !== "down") return Promise.resolve(true);
  const token = ++chair.token;
  const wasDown = chair.state === "down";
  chair.busy = (async () => {
    if (wasDown) await chairWait(0.4);                      // mitten im Hinsetzen: erst ankommen lassen
    return chairSitTransition(false, token);
  })().finally(() => { if (token === chair.token) chair.busy = null; });
  return chair.busy;
}

/** Holen abbrechen: Trägt sie ihn schon, stellt sie ihn ab; ist sie noch draußen, kommt sie ohne zurück. */
async function chairCancelFetch() {
  const token = ++chair.token;
  cancelWalkTarget();
  if (chair.holding) { await chairPlace(token); return; }
  if (chair.follow && chair.follow.mode === "lift" && chair.obj && chair.obj.visible) {   // greift gerade zu
    chair.follow = null;
    const m = chair.obj.matrix, p = new THREE.Vector3().setFromMatrixPosition(m);
    p.y = 0; m.setPosition(p); chair.obj.matrixWorldNeedsUpdate = true;
  }
  if (chair.obj && chair.obj.visible && chair.state === "putaway") {   // noch nicht aufgehoben: bleibt stehen
    chair.state = "ready";
    updateChairColliders();
    return;
  }
  chair.carry = 0;
  if (chair.obj) chair.obj.visible = false;
  chair.state = "none";
  updateChairColliders();
  if (modelRoot.position.x < screenXToWorld(0.02)) await walkTo("Start");   // war schon draußen: zurück ins Bild
}

/** Stuhl sofort weg (ohne ihn hinauszutragen; steht sie davor oder sitzt, steht sie vorher auf). */
async function chairPutAway() {
  if (chairNeedsStandUp()) await chairStandUp();
  ++chair.token;
  chair.holding = false; chair.carry = 0; chair.follow = null; chair.seated = false;
  if (chair.obj) chair.obj.visible = false;
  chair.state = "none";
  sit.mode = "stand"; sit.amount = 0;
  updateChairColliders();
  saveChairState();
}

/** Stuhl hinaustragen: aufstehen, an seine Seite gehen, aufheben (Clip Stuhl_Aufheben oder im Code), links aus
    dem Bild tragen und ohne ihn zurückkommen. Promise true = weg. */
function chairCarryOut() {
  if (!chair.obj || !modelRoot) return Promise.resolve(false);
  if (chair.state === "none") return Promise.resolve(true);
  if (chair.state === "putaway") return chair.busy || Promise.resolve(false);
  chair.busy = (async () => {
    if (chairNeedsStandUp() && !(await chairStandUp())) return false;
    if (chair.state !== "ready") return false;
    const token = ++chair.token;
    chair.state = "putaway";
    const ok = s => s && token === chair.token;
    // Wo sie stehen muss: so, dass der Stuhl in ihren gesenkten Händen (Trage-Matrix ohne Anheben) genau dort
    // ist, wo er steht - wie beim Abstellen, nur rückwärts
    const root = chair.obj.matrix.clone().multiply(carryMatrix(0, new THREE.Matrix4()).invert());
    const pos = new THREE.Vector3().setFromMatrixPosition(root);
    const f = new THREE.Vector3(0, 0, 1).transformDirection(root);
    const yaw = Math.atan2(f.x, f.z);
    // erst vor die Vorderkante (nicht durch den Stuhl), dann seitlich daneben
    const spot = chairSeatSpot(), front = (chair.size ? chair.size.z / 2 : 0.29) + chair.center.z + CHAIR.frontGap;
    const ahead = new THREE.Vector3(pos.x - spot.x, 0, pos.z - spot.z).dot(spot.front);
    if (ahead < front) {
      const w1 = pos.clone().addScaledVector(spot.front, front - ahead);
      if (!ok(await walkTo({ x: w1.x, z: w1.z, yaw, tempo: CHAIR.tempo }))) return false;
    }
    if (!ok(await walkTo({ x: pos.x, z: pos.z, yaw, tempo: 0.8 }))) return false;
    const name = "🪑 Stuhl aufheben", def = GESTURES[name];
    const dur = playGesture(name) || def.dur;
    const t0 = performance.now() / 1000;
    chair.follow = { mode: "lift", h0: null, c0: null, progress: () => (performance.now() / 1000 - t0) / def.dur };
    updateChairColliders();                                 // die Zöpfe stoßen jetzt nicht mehr an ihn
    await chairWait(Math.min(dur, def.dur) + 0.02);
    if (token !== chair.token) return false;
    chair.follow = null;
    chair.holding = true; chair.carry = 1;                  // jetzt trägt sie ihn (Trage-Haltung im Code)
    showChair(chairWorldFromCarry(CHAIR.carry.lift));
    if (!ok(await walkTo({ sx: CHAIR.exitSx, face: "left", tempo: CHAIR.tempo }))) return false;
    chair.holding = false; chair.carry = 0;
    chair.obj.visible = false;
    chair.state = "none";
    updateChairColliders();
    saveChairState();
    await chairWait(CHAIR.away);
    if (token === chair.token) await walkTo("Start");
    return true;
  })().finally(() => { chair.busy = null; });
  return chair.busy;
}

/* ---- Merken, wo der Stuhl steht (room.js: room_state.json -> "chair") -------------------- */
/** Stuhl-Matrix (16 Zahlen), wenn er im Raum steht - sonst null. */
function chairPlacedState() {
  const placed = chair.obj && chair.obj.visible && !chair.holding && !chair.follow &&
                 ["ready", "seated", "down", "up"].includes(chair.state);
  return placed ? { matrix: chair.obj.matrix.toArray().map(v => +v.toFixed(5)) } : null;
}
function saveChairState() {
  if (typeof room === "undefined" || typeof saveRoom !== "function") return;
  room.chair = chairPlacedState();
  saveRoom();
}
/** Beim Start (room.js: restoreRoom): Stand der Stuhl beim letzten Mal, steht er wieder da. */
function restoreChair(state) {
  const m = state && Array.isArray(state.matrix) && state.matrix.length === 16 && state.matrix.every(Number.isFinite)
    ? state.matrix : null;
  if (!m) return;
  if (!chair.obj) { chair.pending = m; return; }           // Modell noch nicht geladen (setupProps holt es nach)
  if (chair.state !== "none") return;
  showChair(new THREE.Matrix4().fromArray(m));
  chair.state = "ready";
  updateChairColliders();
}

/* ---- Panel-Abschnitt "🪑 Stuhl" --------------------------------------------------------- */
let updateChairPanel = null;
function buildChairSection(panel) {
  panel.appendChild(makeHeading("🪑 Stuhl"));
  const go = document.createElement("button"), away = document.createElement("button"), wait = document.createElement("button");
  go.onclick = () => (chairNeedsStandUp() ? chairStandUp() : chairSitDown());
  away.textContent = "🧹 Stuhl wegräumen";
  away.onclick = () => chairCarryOut();
  const steps = [1, 3, 5, 10, 0];
  wait.title = "So lange nichts los ist (kein Chat, keine Antwort, kein Klick), holt sie sich den Stuhl";
  wait.onclick = () => { CHAIR.idleMinutes = steps[(steps.indexOf(CHAIR.idleMinutes) + 1) % steps.length]; noteActivity(); updateChairPanel(); };
  panel.append(go, away, wait);
  updateChairPanel = () => {
    go.textContent = chairNeedsStandUp() ? "🧍 Aufstehen" : chair.state === "none" ? "🪑 Stuhl holen und hinsetzen" : "🪑 Hinsetzen";
    go.disabled = !chair.obj;
    away.disabled = chair.state === "none";
    wait.textContent = "⏳ Setzt sich nach: " + (CHAIR.idleMinutes > 0 ? CHAIR.idleMinutes + " min Ruhe" : "nie von selbst");
  };
  updateChairPanel();
}

(function setupChair() {
  setInterval(() => {
    chairTick();
    if (updateChairPanel) updateChairPanel();
  }, 1000);
  // Klicks und Tasten im Fenster zählen als "es ist etwas los"
  window.addEventListener("pointerdown", noteActivity, true);
  window.addEventListener("keydown", noteActivity, true);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) noteActivity(); });
})();
