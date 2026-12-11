/* cloth.js - Rock und Ärmel ohne Physik: feste Regeln, jedes Bild neu gerechnet
   Teil des 3D-Assistenten (siehe viewer.html für die Ladereihenfolge).
   Alle Dateien sind klassische Skripte und teilen sich den globalen Bereich.

   Rock und Ärmel schwingen nicht nach (keine Federn; gemerkt wird nur die Ausweichlage, Regel 3). Sie folgen
   festen Regeln, damit sie nicht in Hände, Ärmel oder Beine ragen:
     Ärmel: 1. Die Glocke sitzt fest am Unterarm und folgt der Handdrehung anteilig
               (CLOTH.sleeveFollowHand) - so bleibt die Hand in der Glocke.
            2. Liegt das Glockenende am Rock, kippt sie ein wenig nach außen - höchstens
               CLOTH.sleeveMaxShift, damit die Hand drin bleibt.
     Rock:  1. hängt anteilig nach unten, wenn sich das Becken neigt (CLOTH.hang)
            2. folgt dem Oberschenkel: Bewegt sich das Bein auf ein Rockteil zu (z. B. nach vorn
               zum vorderen Teil), dreht das Teil mit (CLOTH.legToward), sonst nur leicht
               (CLOTH.legAway). So stößt das Bein den Rock vor sich her statt durchzustechen.
            2b. liegt auf: Ist der Oberschenkel weit angehoben (Sitzen, Hocken; CLOTH.drape), dreht das
               Teil danach zurück Richtung Hängelage, bis es das Bein berührt - sonst klappte der Rock
               mit den ~90° des Oberschenkels hoch, und man sah darunter.
            3. weicht Ärmelglocken und Händen nach innen aus (COLLIDERS.sleeves in physics.js),
               abgewogen gegen die Beine, wo nötig seitlich am Bein vorbei. Die Ausweichlage
               wird von Bild zu Bild weitergeführt und ändert sich höchstens mit CLOTH.dodgeSpeed -
               sonst sprang das Teil zwischen zwei Lagen hin und her (der einzige Zustand hier).
            4. zuletzt: nicht in die Beine (COLLIDERS.legs) - die harte Grenze.
   Beim Backen (bake.js) landet das Ergebnis in den Clips und kann in Blender von Hand
   nachgebessert werden. Während ein Clip läuft, gilt der Clip (applyCloth bekommt Gewicht 0);
   live gerechnet wird nur ohne Clip, z. B. beim Laufen zu einer Station. */

const CLOTH = {
  enabled: true,
  hang: 0.35,               // 0 = Rock steif am Becken, 1 = hängt immer senkrecht wie in der Ruhepose
  legToward: 1.0,           // Anteil der Beindrehung, wenn sich das Bein auf das Rockteil zu bewegt
  legAway: 0.2,             // ... wenn es sich wegbewegt (der Stoff hängt eher)
  // Aufliegen (Regel 2b): Ab so weit angehobenem Oberschenkel (rad gegen die Ruhelage) legt sich das Rockteil
  // wieder auf das Bein, statt hochzuklappen - ganz ab drape.to. Laufen (~0,45) bleibt darunter, Sitzen ~1,6.
  // pad: Polster an der Rockkante (Spitze des Teils) beim Aufliegen - die Bein-Kapsel ist dicker als der Oberschenkel,
  // mit dem vollen Polster schwebte der Rock 3-4 cm darüber, und flach von vorn sah man darunter.
  // padInner: dasselbe für die inneren Punkte - der Hüftansatz der Kapsel ist im Sitzen zu dick (dort knickt der
  // Stoff); stark negativ = die inneren Punkte zählen aufliegend kaum noch.
  drape: { from: 0.7, to: 1.25, pad: -0.004, padInner: -0.07 },
  sleeveFollowHand: 0.5,    // Anteil der Handdrehung (gegenüber dem Unterarm), dem die Glocke folgt
  sleeveRadius: 0.05,       // Radius der Ärmelglocke am Ende (m, aus dem Mesh)
  sleeveMaxShift: 0.012,    // so weit darf das Glockenende vom Rock weg kippen (m) - Hand bleibt drin
  // Abstand der Rockkante (m): Der Rock-Knochen liegt innen im Stoff, die Außenseite des Rocks
  // ist bis zu ~3.5 cm weiter außen. Zu den Beinen: Innenseite plus etwas Luft.
  pad: { sleeves: 0.035, legs: 0.02 },
  maxInward: 0.05,          // so weit darf ein Rockteil vor Ärmeln/Händen nach innen ausweichen (m)
  maxSide: 0.06,           // ... und so weit seitlich daran vorbei, wo das Bein im Weg ist (m)
  legWeight: 10,
  dodgeSpeed: 2.0,          // so schnell darf sich die Ausweichlage ändern (rad/s) - gleiten statt springen            // beim Ausweichen zählt Eindringen ins Bein so viel mehr als in den Ärmel
  skirt: ["SkirtSide.L", "SkirtSide.R", "SkirtFront.L", "SkirtFront.R", "SkirtBack.L", "SkirtBack.R"],
  sleeves: ["Sleeve.L", "Sleeve.R"],
  sleeveRule: true,         // aus: Ärmel bleiben, wie die Animation sie hat (bake_to_blend.py --kleidung --ohne-aermel)
  points: [0.55, 1.0]       // geprüfte Punkte entlang eines Rockteils (Anteil der Länge)
};

let cloth = null;            // Ruhedaten, beim ersten Aufruf angelegt (setupCloth)
const _cq1 = new THREE.Quaternion(), _cq2 = new THREE.Quaternion(), _cq3 = new THREE.Quaternion();
const _cv1 = new THREE.Vector3(), _cv2 = new THREE.Vector3(), _cv3 = new THREE.Vector3();
const _cv4 = new THREE.Vector3(), _cv5 = new THREE.Vector3(), _cv6 = new THREE.Vector3();
const _cIdentity = new THREE.Quaternion();

const sideOf = name => (/\.R$/.test(name) ? "R" : "L");
/** Richtung Hüfte -> Knie (Welt) */
function thighDir(side, out) {
  rig["leg" + side].getWorldPosition(_cv6);
  return rig["knee" + side].getWorldPosition(out).sub(_cv6).normalize();
}

/** Ruhelage merken (Richtungen im Raum der Figur bzw. des Beckens). Die aktuelle Pose bleibt. */
function setupCloth() {
  const saved = [];
  modelRoot.traverse(o => { if (o.isBone) saved.push([o, o.quaternion.clone(), o.position.clone()]); });
  resetToRestPose();
  modelRoot.updateMatrixWorld(true);
  const rootQ = modelRoot.getWorldQuaternion(new THREE.Quaternion()), rootInv = rootQ.clone().invert();
  const lower = rig.lower, lowerInv = lower.getWorldQuaternion(new THREE.Quaternion()).invert();
  const lowerPos = lower.getWorldPosition(new THREE.Vector3());
  cloth = { panels: [], sleeves: [] };
  for (const name of CLOTH.skirt) {
    const bone = boneByName(name), side = sideOf(name);
    if (!bone || !rig["leg" + side] || !rig["knee" + side]) continue;
    const child = bone.children.find(c => c.isBone);
    const axis = child ? child.position.clone().normalize() : new THREE.Vector3(0, 1, 0);
    const len = child ? child.position.length() : 0.2 / bone.getWorldScale(_cv1).x;
    const restDir = axis.clone().applyQuaternion(bone.getWorldQuaternion(_cq1)).applyQuaternion(rootInv);
    // Nach außen zeigende Richtung des Rockteils (waagerecht, Beckenraum)
    const out = bone.localToWorld(axis.clone().multiplyScalar(len)).sub(lowerPos).applyQuaternion(rootInv);
    out.y = 0;
    out.normalize().applyQuaternion(rootQ).applyQuaternion(lowerInv);
    const legRest = thighDir(side, new THREE.Vector3()).applyQuaternion(lowerInv);
    cloth.panels.push({ bone, axis, len, restDir, side, out, legRest });
  }
  for (const name of CLOTH.sleeves) {
    const bone = boneByName(name), side = sideOf(name);
    const elbow = bone && bone.parent, wrist = rig["wrist" + side], tip = rig["handTip" + side];
    if (!bone || !elbow || !wrist || !tip) continue;
    // Hand relativ zum Unterarm (Raum des Ellbogens) in Ruhe
    const restRelInv = elbow.getWorldQuaternion(new THREE.Quaternion()).invert()
      .multiply(wrist.getWorldQuaternion(_cq1)).invert();
    // Glockenende: Mitte zwischen Handgelenk und Fingeransatz, im Raum des Ärmelknochens
    const end = bone.worldToLocal(wrist.getWorldPosition(new THREE.Vector3()).add(tip.getWorldPosition(_cv1)).multiplyScalar(0.5));
    cloth.sleeves.push({ bone, elbow, wrist, restLocal: bone.quaternion.clone(), restRelInv, end });
  }
  for (const [b, q, p] of saved) { b.quaternion.copy(q); b.position.copy(p); }
  modelRoot.updateMatrixWorld(true);
  console.log("Kleidung: " + cloth.panels.length + " Rockteile, " + cloth.sleeves.length + " Ärmel (feste Regeln, keine Physik)");
}

/** Knochen so um seinen Ansatz drehen, dass der Weltpunkt from nach to wandert. */
function turnBoneTowards(bone, from, to) {
  const head = bone.getWorldPosition(_cv6);
  applyWorldRotation(bone, _cq3.setFromUnitVectors(_cv1.subVectors(from, head).normalize(),
                                                     _cv2.subVectors(to, head).normalize()));
}
const panelPoint = (p, f, out) => p.bone.localToWorld(out.copy(p.axis).multiplyScalar(p.len * f));

/** Rockteil um seinen Ansatz drehen, bis kein geprüfter Punkt mehr in einer der Formen liegt. */
function pushPanelOut(panel, shapes, pad, padInner = pad) {
  const from = new THREE.Vector3(), to = new THREE.Vector3();
  for (let iter = 0; iter < 4; iter++) {
    let depth = 0;
    for (const f of CLOTH.points) {
      panelPoint(panel, f, _cv3);
      for (const shape of shapes) {
        _cv4.copy(_cv3);
        pushOut(_cv4, shape, f >= 0.999 ? pad : padInner);
        const d = _cv4.distanceTo(_cv3);
        if (d > depth) { depth = d; from.copy(_cv3); to.copy(_cv4); }   // tiefster Punkt: vorher / nachher
      }
    }
    if (depth < 1e-5) return;
    turnBoneTowards(panel.bone, from, to);
  }
}

/** Wie tief liegt p in der Form (inkl. Polster)? 0 = draußen. Stetig, anders als "drin/draußen". */
const _cPa = new THREE.Vector3(), _cPb = new THREE.Vector3(), _cPd = new THREE.Vector3();
function penetration(p, shape, pad) {
  _cPa.copy(shape.a).applyMatrix4(shape.bone.matrixWorld);
  if (shape.b) {
    _cPb.copy(shape.b).applyMatrix4(shape.bone.matrixWorld).sub(_cPa);
    const t = clamp(_cPd.subVectors(p, _cPa).dot(_cPb) / Math.max(_cPb.lengthSq(), 1e-8), 0, 1);
    _cPa.addScaledVector(_cPb, t);
  }
  return Math.max(0, shape.r + pad - p.distanceTo(_cPa));
}

/** Rockteil Ärmelglocken und Händen ausweichen - nach innen (zur Körpermitte) und, wo das Bein im
    Weg ist, seitlich daran vorbei. Gesucht ist die Lage, in der Ärmel- und Beineindringen zusammen
    am kleinsten sind (Beine zählen CLOTH.legWeight-mal), höchstens CLOTH.maxInward nach innen und
    CLOTH.maxSide zur Seite. Gesucht wird von der Lage des letzten Bildes aus (panel.dodge), immer
    nur bergab: So wandert das Teil stetig mit und springt nicht zwischen zwei möglichen Lagen.
    Früher: erst so weit nach innen, bis die Punkte frei waren, danach aus den Beinen - die beiden
    Regeln schoben sich gegenseitig, und das Teil sprang zwischen zwei Lagen (~20° in einem Bild). */
const _cHead = new THREE.Vector3(), _cIn = new THREE.Vector3(), _cSide = new THREE.Vector3();
const _cRot = new THREE.Quaternion(), _cRot2 = new THREE.Quaternion();
function dodgeRotation(a, b, out) {          // a: nach innen, b: zur Seite (Bogenmaß)
  return out.setFromAxisAngle(_cSide, a).multiply(_cRot2.setFromAxisAngle(_cIn, -b));
}
function pushPanelInward(panel, sleeves, legs, inward, dt) {
  const head = panel.bone.getWorldPosition(_cHead);
  const pts = CLOTH.points.map(f => panelPoint(panel, f, new THREE.Vector3()).sub(head));
  const tip = pts[pts.length - 1], len = tip.length();
  if (len < 1e-4) return;
  // Achsen: um _cSide dreht die Spitze nach innen, um _cIn zur Seite
  const t = tip.clone().normalize();
  _cIn.copy(inward).addScaledVector(t, -inward.dot(t));
  if (_cIn.lengthSq() < 1e-10) return;
  _cIn.normalize();
  _cSide.crossVectors(t, _cIn);
  const maxA = Math.atan2(CLOTH.maxInward, len), maxB = Math.atan2(CLOTH.maxSide, len);
  const p = new THREE.Vector3();
  const cost = (a, b) => {
    dodgeRotation(a, b, _cRot);
    let c = 0;
    for (const v of pts) {
      p.copy(v).applyQuaternion(_cRot).add(head);
      for (const s of sleeves) { const d = penetration(p, s, CLOTH.pad.sleeves); c += d * d; }
      for (const s of legs) { const d = penetration(p, s, CLOTH.pad.legs); c += CLOTH.legWeight * d * d; }
    }
    return c + 2e-5 * (a * a + b * b);                     // ohne Berührung zurück in die Ausgangslage
  };
  const st = panel.dodge || (panel.dodge = { a: 0, b: 0 });
  let a = clamp(st.a, 0, maxA), b = clamp(st.b, -maxB, maxB), c = cost(a, b);
  // Mustersuche: in vier Richtungen probieren, besser -> dorthin, sonst Schritt halbieren
  for (let step = 0.04, k = 0; step > 2e-4 && k < 60; k++) {
    let moved = false;
    for (const [da, db] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
      const na = clamp(a + da, 0, maxA), nb = clamp(b + db, -maxB, maxB), nc = cost(na, nb);
      if (nc < c) { a = na; b = nb; c = nc; moved = true; break; }
    }
    if (!moved) step *= 0.5;
  }
  // Höchstens CLOTH.dodgeSpeed pro Sekunde: Muss das Teil auf die andere Seite des Beins
  // wechseln, gleitet es hinüber statt in einem Bild umzuspringen
  const da = a - st.a, db = b - st.b, dist = Math.hypot(da, db), maxStep = CLOTH.dodgeSpeed * (dt > 0 ? dt : 1 / 60);
  if (dist > maxStep) { a = st.a + da * maxStep / dist; b = st.b + db * maxStep / dist; }
  st.a = a; st.b = b;
  if (a > 1e-5 || Math.abs(b) > 1e-5) applyWorldRotation(panel.bone, dodgeRotation(a, b, _cRot));
}

/** 0 unterhalb von a, 1 oberhalb von b, dazwischen weich (smoothstep). */
function smoothRange(x, a, b) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Berührt das Rockteil (geprüfte Punkte samt Polster: pad an der Spitze, padInner innen) eines der Beine? */
function panelTouchesLegs(panel, legs, pad, padInner) {
  panel.bone.updateMatrixWorld(true);
  for (const f of CLOTH.points) {
    panelPoint(panel, f, _cv5);
    const pd = f >= 0.999 ? pad : padInner;
    for (const s of legs) if (penetration(_cv5, s, pd) > 1e-4) return true;
  }
  return false;
}

/** Regel b2: vom Mitdrehen (aktuelle Lage) Richtung Hängelage hung zurück, höchstens um den Anteil w,
    und nur so weit, bis das Teil das Bein berührt (Halbierungssuche) - es liegt dann auf. */
const _cFollow = new THREE.Quaternion();
function drapePanel(panel, hung, w, legs, pad, padInner) {
  _cFollow.copy(panel.bone.quaternion);
  const at = s => { panel.bone.quaternion.copy(_cFollow).slerp(hung, s); return panelTouchesLegs(panel, legs, pad, padInner); };
  if (!at(w)) return;                       // ganz zurück, ohne das Bein zu berühren
  let lo = 0, hi = w;
  for (let i = 0; i < 9; i++) { const mid = (lo + hi) / 2; if (at(mid)) hi = mid; else lo = mid; }
  at(lo);
}

/** Pro Bild nach der Animation, vor der Haarphysik. w = Anteil der Regeln (1 = ganz, 0 = Clip gilt). */
function applyCloth(w = 1, dt = 1 / 60) {
  if (!CLOTH.enabled || !modelRoot || w <= 0.001 || !rig.lower) return;
  if (!cloth) setupCloth();
  const shapes = typeof colliderShapes !== "undefined" ? colliderShapes : {};

  // 1) Ärmel: Ruhelage am Unterarm, plus anteilig die Drehung der Hand gegenüber dem Unterarm,
  //    dann - wenn nötig - das Glockenende ein wenig vom Rock weg
  for (const s of CLOTH.sleeveRule ? cloth.sleeves : []) {
    const start = s.bone.quaternion.clone();
    s.elbow.getWorldQuaternion(_cq1).invert().multiply(s.wrist.getWorldQuaternion(_cq2));   // Hand im Ellbogen-Raum
    _cq1.multiply(s.restRelInv);                                                            // Abweichung von der Ruhe
    _cq3.copy(_cIdentity).slerp(_cq1, CLOTH.sleeveFollowHand);
    s.bone.quaternion.copy(_cq3).multiply(s.restLocal);
    s.bone.updateMatrixWorld(true);
    if (shapes.skirt) {
      const end = s.bone.localToWorld(s.end.clone()), moved = end.clone();
      for (const shape of shapes.skirt) pushOut(moved, shape, CLOTH.sleeveRadius);
      const d = moved.sub(end);
      if (d.length() > 1e-5) {
        if (d.length() > CLOTH.sleeveMaxShift) d.setLength(CLOTH.sleeveMaxShift);
        turnBoneTowards(s.bone, end, end.clone().add(d));
      }
    }
    if (w < 0.999) s.bone.quaternion.copy(start).slerp(s.bone.quaternion.clone(), w);
  }
  modelRoot.updateMatrixWorld(true);

  // 2) Rock
  const rootQ = modelRoot.getWorldQuaternion(new THREE.Quaternion());
  const lowerQ = rig.lower.getWorldQuaternion(new THREE.Quaternion()), lowerInv = lowerQ.clone().invert();
  for (const p of cloth.panels) {
    const start = p.bone.quaternion.clone();
    // a) Hängen: Richtung anteilig zurück zur Ruherichtung (im Raum der Figur)
    _cv1.copy(p.axis).applyQuaternion(p.bone.getWorldQuaternion(_cq1)).normalize();
    _cv2.copy(p.restDir).applyQuaternion(rootQ).normalize();
    applyWorldRotation(p.bone, _cq3.copy(_cIdentity).slerp(_cq2.setFromUnitVectors(_cv1, _cv2), CLOTH.hang));
    // b) dem Oberschenkel folgen (Beckenraum): voll, wenn er sich auf das Teil zu bewegt
    const dLB = thighDir(p.side, new THREE.Vector3()).applyQuaternion(lowerInv);
    const toward = _cv3.subVectors(dLB, p.legRest).dot(p.out);
    const k = CLOTH.legAway + (CLOTH.legToward - CLOTH.legAway) * clamp(toward / 0.04 + 0.5, 0, 1);
    const hung = p.bone.quaternion.clone();                       // Lage nach a) - Ziel für e)
    _cq1.setFromUnitVectors(p.legRest, dLB);
    _cq2.copy(_cIdentity).slerp(_cq1, k);
    applyWorldRotation(p.bone, _cq3.copy(lowerQ).multiply(_cq2).multiply(lowerInv));
    // b2) Aufliegen: Ist der Oberschenkel weit angehoben (Sitzen, Hocken), legt sich das Teil zurück
    //     auf ihn - es dreht Richtung Hängelage, bis es das Bein berührt. Ohne das klappte der Rock beim
    //     Sitzen hoch: Das Teil steht schon in Ruhe schräg ab und drehte dann noch die ~90° des
    //     Oberschenkels voll mit - die Kante zeigte nach vorn oben, man sah darunter.
    const lift = Math.acos(clamp(dLB.dot(p.legRest), -1, 1));
    const dw = smoothRange(lift, CLOTH.drape.from, CLOTH.drape.to);
    const legPad = CLOTH.pad.legs + (CLOTH.drape.pad - CLOTH.pad.legs) * dw;          // aufliegend: weniger Polster
    const legPadIn = CLOTH.pad.legs + (CLOTH.drape.padInner - CLOTH.pad.legs) * dw;
    if (dw > 0.001 && shapes.legs) drapePanel(p, hung, dw, shapes.legs, legPad, legPadIn);
    // c) Ärmelglocken und Händen nach innen ausweichen, abgewogen gegen die Beine (aufliegend nicht:
    //    Dort liegen die Hände auf dem Rock im Schoß; das Ausweichen klingt dann langsam ab)
    if (shapes.sleeves) pushPanelInward(p, dw < 0.5 ? shapes.sleeves : [], shapes.legs || [],
      p.out.clone().applyQuaternion(lowerQ).negate(), dt);
    // d) harte Grenze: die Beine
    if (shapes.legs) pushPanelOut(p, shapes.legs, legPad, legPadIn);
    if (w < 0.999) {
      const rule = p.bone.quaternion.clone();
      p.bone.quaternion.copy(start).slerp(rule, w);
      p.bone.updateMatrixWorld(true);
    }
  }
}
