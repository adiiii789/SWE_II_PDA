/* room3d.js - 3D-Raum als Hintergrund: ein Modell (GLB/glTF) mit Himmel und Wasser als Boden
   Teil des 3D-Assistenten (siehe viewer.html für die Ladereihenfolge).
   Alle Dateien sind klassische Skripte und teilen sich den globalen Bereich.

   Liegt ein Raum-Modell in assets/models/ (siehe ROOM3D.files), ersetzt es den gezeichneten Raum
   aus room.js. Ohne Datei bleibt alles beim gezeichneten Raum.

   Aufbau: Der 3D-Raum wird in ein EIGENES Canvas ganz hinten gezeichnet (unter dem Board),
   die Figur wie bisher in ihr Canvas ganz vorne - so bleibt das Board (eine normale Webseite)
   zwischen Raum und Figur. Beide Canvas nutzen dieselbe Kamera, die Figur steht also wirklich
   im Raum. Der Raum steht still; neu gezeichnet wird er nur, wenn sich die Kamera ändert,
   und für das Wasser ein paar Mal pro Sekunde (ROOM3D.water.fps) - das schont die Bildrate.
   Damit jedes dieser Bilder wenig kostet: Teile mit demselben Material werden beim Laden zu einem
   Mesh zusammengefasst (room3dMergeStatic - aus über 300 Zeichenaufrufen werden etwa 16), und die
   Schattenkarten entstehen nur neu, wenn sich Licht oder Lage ändern (room3dShadowsChanged).

   Einrichten: Panel -> "🧊 3D-Raum": Größe, Lage, Drehung und Wasserhöhe mit den Reglern
   einstellen (wird in room_state.json gespeichert). Die Figur steht immer bei x = 0, z = 0 auf
   Höhe 0 und schaut nach +z (zur Kamera); verschoben wird der Raum um sie herum.

   Von außen: setRoom3dPlace({ scale, x, y, z, rot, water }), getRoom3dPlace()              */

const ROOM3D = {
  enabled: MODE !== "companion",   // als Begleiter (pda.js) nur die Figur
  // Erste Datei, die es gibt, wird geladen. Sketchfab-Download "glTF": Ordner entpacken nach
  // assets/models/room/ (scene.gltf + scene.bin + textures/). Oder eine einzelne assets/models/room.glb.
  files: ["assets/models/room.glb", "assets/models/room/Arona room.glb", "assets/models/room/scene.gltf", "assets/models/room/scene.glb"],
  unlit: true,           // Texturen ohne Lichtberechnung zeigen (hell und flach, passt zum Anime-Look)
  height: 2.4,           // Das Modell wird so skaliert, dass der Raum so hoch ist (m) - egal in welchen Einheiten es gebaut ist
  // Teile des Modells, die nicht gezeigt werden (Namen wie in Blender):
  // Cube.141 = riesiger grauer Hintergrundwürfel, Cube = der Boden (stattdessen Wasser)
  hide: ["Cube.141", "Cube"],
  // Ausgeblendeter Boden (Name wie in Blender): Was vom Raum unter seiner Oberseite liegt, wird
  // abgeschnitten (cutBelowFloor) - sonst schaut z. B. der schräge Tisch, der über die Bruchkante
  // hängt, unter dem fehlenden Boden hervor.
  floor: "Cube",
  cutBelowFloor: true,
  // Ausgangslage; die Regler im Panel überschreiben das (room_state.json)
  // (Werte für "Arona room": Fenster und zerbrochene Wand hinter der Figur, Tischstapel rechts)
  place: { scale: 1, x: 1.95, y: 0, z: -0.45, rot: 30, water: 0.02 },
  water: {
    enabled: true,
    size: 600,           // Kantenlänge der Wasserfläche (m) - reicht bis zum Horizont
    glint: 34,           // so weit um die Figur sieht man das Lichtnetz auf dem Wasser (m)
    // Lichtnetz als Bild: eine nahtlos kachelbare Graustufen-Kachel (hell = Licht, schwarz = nichts).
    // Fehlt es (oder null), wird es wie früher beim Start gemalt (room3dPaintGlint).
    glintImage: "assets/effects/water_glint.png",
    tile: [2.9, 4.6],    // Kachelgröße der beiden Lichtnetz-Ebenen (m); verschieden, damit sich nichts wiederholt
    speed: 0.022,        // Kacheln pro Sekunde, die das Lichtnetz wandert
    fps: 20              // so oft wird der Raum für das Wasser neu gezeichnet (0 = Wasser steht)
  },
  // Licht im Raum: Himmels-/Bodenlicht, Sonne bzw. Mond mit Schatten, nachts dazu ein türkiser
  // Schein von der Figur, solange sie leuchtet (GLOW in toon-shader.js). Aus = Texturen flach
  // ohne Licht wie früher. Regler/Schalter im Panel; gespeichert in room_state.json (light3d).
  light: {
    lit: true, shadows: true, power: 1, miku: 1,
    // Lichteinfall durchs Fenster (wie Vollmond): Stärke (0 = aus), Richtung (° nach links/rechts,
    // 0 = gerade durchs Fenster), Höhe (° über dem Horizont), Breite des Lichtkegels (°), Weichheit
    // des Rands (0-1). Regler im Panel, gespeichert mit dem übrigen Licht (light3d).
    beam: 1, beamDir: -40, beamTilt: 22, beamWidth: 12, beamSoft: 0.35,
    // Das Fenster: Mitte der Teile (Namen wie in Blender, Werte für "Arona room": Rahmen des
    // Fensters in der Rückwand). Das Licht kommt aus "distance" m Entfernung; "facing" = in welche
    // Richtung das Fenster in den Raum zeigt (° um die Hochachse, 0 = +z).
    window: { nodes: ["Cube.119", "Cube.120", "Cube.125"], distance: 8, facing: 0 },
    // je Tageszeit: Himmel-/Bodenfarbe des Umgebungslichts, Hauptlicht und woher es kommt
    // (Welt: x nach rechts, y nach oben, z zur Kamera), Farbe und Stärke des Lichteinfalls
    looks: {
      day:     { sky: "#ffffff", ground: "#aeb9cc", ambient: 0.72, sun: "#fff3df", sunPower: 0.6,  from: [4, 7, 5],
                 beam: "#fff4dc", beamPower: 0.7 },
      evening: { sky: "#ffd9c8", ground: "#6f5670", ambient: 0.66, sun: "#ffb27a", sunPower: 0.7,  from: [-6, 3.5, -3],
                 beam: "#ffc896", beamPower: 0.9 },
      night:   { sky: "#a9c2ff", ground: "#24365f", ambient: 0.66, sun: "#c4dcff", sunPower: 0.5,  from: [3, 6, -6],
                 beam: "#c6dcff", beamPower: 1.2 }
    },
    mikuLight: { color: "#5ff2ff", power: 3.0, distance: 5.0, height: 1.0 }
  },
  // Himmel als Bild je Tageszeit ({tod} = day / evening / night), z. B. assets/sky/night.png.
  // Horizont auf halber Bildhöhe, die untere Hälfte verdeckt das Wasser. Fehlt ein Bild
  // (oder null), wird der Himmel wie früher gemalt (room3dSkyTexture).
  skyImages: "assets/sky/{tod}.png",
  nightClouds: false,      // nachts Wolken vor den Sternen (aus: nur Sternenhimmel) - nur gemalter Himmel
  // Lichtnetz: Regler im Panel (1 = wie in "water"/"looks" eingestellt); wird in room_state.json gespeichert
  glint: { power: 1, size: 1, speed: 1 },
  // Tische und Stühle kräftiger färben: Sättigung (1 = wie im Modell, 0 = grau). Regler im Panel,
  // gespeichert in room_state.json (furniture3d). Materialien (Namen wie in Blender, "Arona room"):
  // Holz von Tischplatten und Sitzen (heißt im Modell so), Metallgestell, Füße.
  furniture: {
    saturation: 1.6,
    materials: ["TexturesCom_Pavement_CobblestoneWave2_3.2x1.6_512_albedo-mi", "Material.001", "Material.007"]
  },
  // Je Tageszeit: Himmel (oben, Mitte, Horizont), Wasser (Grundfarbe, Lichtnetz + Stärke),
  // Färbung des Raums (Wände, Tische) - nachts taucht alles in Blau
  looks: {
    day:     { sky: ["#2a86ea", "#7cc6ff", "#dff4ff"], water: "#2f8fe0", glint: "#e9fbff", glintPower: 0.26, tint: "#ffffff" },
    evening: { sky: ["#3b3f97", "#e98a78", "#ffd9a0"], water: "#8a5a8f", glint: "#ffe2c0", glintPower: 0.24, tint: "#ffd9cc" },
    night:   { sky: ["#071238", "#12408f", "#2f9fd0"], water: "#1458c8", glint: "#9fecff", glintPower: 0.27, tint: "#4a78e6" }
  }
};

const room3d = {
  ready: false, renderer: null, scene: null, camera: null,
  pivot: null, inner: null, water: null, glints: [], materials: [], dirty: true, lastDraw: 0, tod: null, file: null,
  camLast: new Float64Array(9).fill(NaN), camNow: new Float64Array(9),   // Kamera beim letzten Zeichnen
  custom: false,          // Lage im Panel verändert -> wird gespeichert (sonst gilt ROOM3D.place)
  glint: Object.assign({}, ROOM3D.glint), glintCustom: false,   // Lichtnetz: Stärke, Maschengröße, Tempo
  place: Object.assign({}, ROOM3D.place),
  light: {}, lightCustom: false,      // Schalter und Regler aus ROOM3D.light (unten gefüllt)
  hemi: null, sun: null, mikuLight: null, mikuLast: null,   // mikuLast: [Stärke, x, y, z] beim letzten Zeichnen
  beamLight: null, beamWindow: null,  // Lichteinfall durchs Fenster und die Mitte des Fensters
  furniture: { saturation: ROOM3D.furniture.saturation }, furnitureCustom: false,
  satUniform: { value: ROOM3D.furniture.saturation }   // Sättigung im Shader der Holz-Textur
};
const ROOM3D_LIGHT_KEYS = ["lit", "shadows", "power", "miku"];
const ROOM3D_BEAM_KEYS = ["beam", "beamDir", "beamTilt", "beamWidth", "beamSoft"];
for (const k of ROOM3D_LIGHT_KEYS.concat(ROOM3D_BEAM_KEYS)) room3d.light[k] = ROOM3D.light[k];
const room3dPick = (obj, keys) => {
  const o = {};
  for (const k of keys) o[k] = obj[k];
  return o;
};

/* ---- Himmel: gemalt. Die Kamera schaut waagerecht, der Horizont liegt deshalb immer auf
   halber Bildhöhe - gemalt wird also nur die obere Hälfte, darunter liegt das Wasser. ---- */
function room3dSkyTexture(tod) {
  const W = 1600, H = 1024, HZ = H / 2;
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const g = cv.getContext("2d"), c = (ROOM3D.looks[tod] || ROOM3D.looks.day).sky;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const grad = g.createLinearGradient(0, 0, 0, HZ);
  grad.addColorStop(0, c[0]); grad.addColorStop(0.62, c[1]); grad.addColorStop(1, c[2]);
  g.fillStyle = grad; g.fillRect(0, 0, W, HZ);
  g.fillStyle = c[2]; g.fillRect(0, HZ, W, H - HZ);
  const glow = (x, y, r, color, alpha) => {
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, color); rg.addColorStop(1, "rgba(0,0,0,0)");
    g.globalAlpha = alpha; g.fillStyle = rg; g.fillRect(x - r, y - r, r * 2, r * 2);
  };
  // Haufenwolke: Kreise auf einer flachen Unterkante, in der Mitte höher. Erst der helle Rand
  // (etwas größer, nach oben versetzt), dann der Körper - leicht weichgezeichnet.
  const cloud = (x, y, w, body, rim, alpha) => {
    const n = Math.max(5, Math.round(w / 26)), puffs = [];
    for (let k = 0; k < n; k++) {
      const t = (k + rnd(-0.3, 0.3)) / (n - 1), mid = Math.sin(Math.PI * clamp(t, 0, 1));
      puffs.push([x + (t - 0.5) * w, w * (0.045 + 0.085 * mid) * rnd(0.75, 1.25)]);
    }
    g.save();
    g.beginPath(); g.rect(0, 0, W, y); g.clip();                 // flache Unterkante
    g.filter = "blur(" + Math.max(1.5, w / 140).toFixed(1) + "px)";
    for (const [color, grow, lift] of [[rim, 1.14, 0.25], [body, 1, 0]]) {
      g.globalAlpha = alpha; g.fillStyle = color;
      g.beginPath();
      for (const [px, r] of puffs) { g.moveTo(px + r * grow, y - r * 0.55 - r * lift); g.arc(px, y - r * 0.55 - r * lift, r * grow, 0, 7); }
      g.rect(x - w * 0.5, y - w * 0.035, w, w * 0.04);
      g.fill();
    }
    g.restore();
  };
  if (tod === "night") {
    // Leuchten über dem Horizont und ein schräges Band wie eine Milchstraße
    glow(W * 0.55, HZ, W * 0.6, "#3fd6e6", 0.55);
    glow(W * 0.3, HZ * 0.55, W * 0.35, "#2a7fe0", 0.4);
    for (let i = 0; i < 26; i++) glow(W * (0.15 + i * 0.03) + rnd(-40, 40), HZ * (0.75 - i * 0.027) + rnd(-30, 30), rnd(70, 150), i % 3 ? "#3f8cf0" : "#59d8f0", 0.13);
    // Sterne: sehr viele feine, einige helle mit Schein, wenige mit Strahlen - dichter im Band
    g.globalCompositeOperation = "lighter";
    const star = (x, y, r, a, color) => { g.globalAlpha = a; g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
    const colors = ["#ffffff", "#ffffff", "#cfe8ff", "#bfe0ff", "#fff3d6", "#a8f0ff"];
    for (let i = 0; i < 4200; i++) {
      let x = rnd(0, W), y = rnd(0, HZ) * rnd(0.3, 1);
      if (i % 3 === 0) { const t = Math.random(); x = W * (0.12 + t * 0.8) + rnd(-90, 90); y = HZ * (0.8 - t * 0.72) + rnd(-70, 70); }   // im Band
      star(x, y, rnd(0.35, 1.05), rnd(0.25, 0.9), colors[i % colors.length]);
    }
    for (let i = 0; i < 150; i++) {
      const x = rnd(0, W), y = rnd(0, HZ * 0.92), r = rnd(1.0, 1.9), col = colors[i % colors.length];
      glow(x, y, r * 6, col, 0.35); star(x, y, r, 1, "#ffffff");
    }
    for (let i = 0; i < 16; i++) {
      const x = rnd(0, W), y = rnd(0, HZ * 0.8), len = rnd(7, 15);
      glow(x, y, len * 1.6, "#bfeaff", 0.5); star(x, y, 2, 1, "#ffffff");
      g.globalAlpha = 0.8; g.strokeStyle = "#ffffff"; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x - len, y); g.lineTo(x + len, y); g.moveTo(x, y - len); g.lineTo(x, y + len); g.stroke();
    }
    g.globalCompositeOperation = "source-over";
    // Wolken: dunkle Bänke mit türkis beleuchtetem Rand, zum Horizont hin dichter (ROOM3D.nightClouds)
    if (ROOM3D.nightClouds) {
      for (let i = 0; i < 7; i++) cloud(rnd(0, W), rnd(0.1, 0.5) * HZ, rnd(200, 520), "#0b2060", "#1c4fae", 0.8);
      for (let i = 0; i < 12; i++) cloud(rnd(0, W), rnd(0.58, 0.99) * HZ, rnd(220, 560), "#103487", "#3aa6d6", 0.85);
    }
    glow(W * 0.55, HZ, W * 0.45, "#7fe6f0", 0.3);
  } else {
    const eve = tod === "evening";
    glow(W * 0.6, HZ, W * 0.6, eve ? "#fff0c0" : "#ffffff", eve ? 0.6 : 0.55);
    for (let i = 0; i < 6; i++) cloud(rnd(0, W), rnd(0.12, 0.5) * HZ, rnd(200, 520), eve ? "#e9a79c" : "#f4fbff", eve ? "#ffe6cf" : "#ffffff", 0.85);
    for (let i = 0; i < 10; i++) cloud(rnd(0, W), rnd(0.6, 0.99) * HZ, rnd(220, 560), eve ? "#d08a90" : "#e6f5ff", eve ? "#ffe0b8" : "#ffffff", 0.9);
  }
  g.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(cv);
  tex.encoding = THREE.sRGBEncoding;
  return tex;
}

/* ---- Wasser: Lichtnetz wie am Grund von flachem Wasser. Eine nahtlose Kachel aus hellen,
   unregelmäßigen Maschen (ROOM3D.water.glintImage); zwei Ebenen davon wandern in verschiedene
   Richtungen und werden auf die Wasserfarbe addiert - so verformt sich das Netz ständig, ohne
   dass etwas berechnet werden muss. ---- */

/** Lichtnetz-Kachel malen (Grenzen zwischen Zufallspunkten) - nur, wenn das Bild fehlt. */
function room3dPaintGlint() {
  const S = 256, N = 22, pts = [];
  for (let i = 0; i < N; i++) pts.push([Math.random(), Math.random()]);
  const cv = document.createElement("canvas");
  cv.width = cv.height = S;
  const g = cv.getContext("2d"), img = g.createImageData(S, S);
  const T = Math.PI * 2;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    // Koordinaten leicht verbiegen (ganze Wellen pro Kachel -> bleibt nahtlos): gebogene statt gerader Maschen
    const u0 = x / S, v0 = y / S;
    const u = u0 + 0.028 * Math.sin(T * (2 * v0 + 0.3)) + 0.014 * Math.sin(T * (5 * v0 + 3 * u0));
    const w = v0 + 0.028 * Math.sin(T * (2 * u0 + 0.7)) + 0.014 * Math.sin(T * (4 * u0 - 3 * v0));
    let d1 = 9, d2 = 9;
    for (const p of pts) {
      let dx = Math.abs(u - p[0]) % 1, dy = Math.abs(w - p[1]) % 1;
      if (dx > 0.5) dx = 1 - dx;                              // über den Rand hinweg messen -> nahtlos
      if (dy > 0.5) dy = 1 - dy;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    const e = d2 - d1;                                        // 0 genau auf der Grenze zwischen zwei Maschen
    const line = Math.max(0, 1 - e / 0.013), halo = Math.max(0, 1 - e / 0.07);
    // nicht jede Linie gleich hell: großflächig mal kräftiger, mal fast weg
    const vary = 0.55 + 0.45 * Math.sin(T * (u0 + 2 * v0)) * Math.sin(T * (3 * u0 - v0) + 1.3);
    const v = Math.min(1, (line * line * 0.9 + halo * halo * 0.16) * (0.35 + 0.65 * vary));
    const i = (y * S + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return cv;
}

let room3dGlintSource = null;   // Promise: Bild (oder gemalte Kachel) - einmal geladen, für beide Ebenen
/** Textur einer Lichtnetz-Ebene; das Bild kommt nach, sobald es geladen ist (bis dahin kein Netz). */
function room3dGlintTexture() {
  const tex = new THREE.Texture();
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = room3d.renderer.capabilities.getMaxAnisotropy();
  if (!room3dGlintSource) {
    const url = ROOM3D.water.glintImage;
    room3dGlintSource = new Promise(resolve => {
      if (!url) { resolve(room3dPaintGlint()); return; }
      new THREE.ImageLoader().load(url, resolve, undefined, () => {
        console.warn("Lichtnetz-Bild nicht gefunden, wird gemalt: " + url);
        resolve(room3dPaintGlint());
      });
    });
  }
  room3dGlintSource.then(image => { tex.image = image; tex.needsUpdate = true; room3d.dirty = true; });
  return tex;
}

/** Himmel setzen: Bild aus ROOM3D.skyImages, sonst (fehlt es) gemalt. */
function room3dSetSky(tod) {
  const show = tex => {
    if (room3d.tod !== tod) { tex.dispose(); return; }      // Tageszeit inzwischen gewechselt
    if (room3d.scene.background) room3d.scene.background.dispose();
    room3d.scene.background = tex;
    room3d.dirty = true;
  };
  if (!ROOM3D.skyImages) { show(room3dSkyTexture(tod)); return; }
  const url = ROOM3D.skyImages.replace("{tod}", tod);
  new THREE.TextureLoader().load(url,
    tex => { tex.encoding = THREE.sRGBEncoding; show(tex); },
    undefined,
    () => { console.warn("Himmelsbild nicht gefunden, wird gemalt: " + url); show(room3dSkyTexture(tod)); });
}

/** Tageszeit aus room.js übernehmen: Himmel, Wasserfarbe, Färbung des Raums. */
function room3dApply() {
  if (!room3d.ready) return;
  const tod = typeof currentDaytime === "function" ? currentDaytime() : "day";
  if (tod === room3d.tod) return;
  room3d.tod = tod;
  const look = ROOM3D.looks[tod] || ROOM3D.looks.day;
  room3dSetSky(tod);
  // Wasser läuft zum Horizont in dessen Farbe aus (Dunst)
  room3d.scene.fog = new THREE.Fog(new THREE.Color(look.sky[2]).convertSRGBToLinear(), 10, 70);
  if (room3d.water) room3d.water.material.color.set(look.water).convertSRGBToLinear();
  applyRoom3dGlint();
  room3dTint();
  applyRoom3dLight();
  room3d.dirty = true;
}

/** Farben der Materialien: Grundfarbe (bei Tischen/Stühlen gesättigt) mal Färbung der Tageszeit. */
function room3dTint() {
  if (!room3d.tod) return;
  const look = ROOM3D.looks[room3d.tod] || ROOM3D.looks.day;
  const tint = new THREE.Color(look.tint).convertSRGBToLinear(), s = room3d.furniture.saturation;
  for (const m of room3d.materials) {
    m.color.copy(m.userData.baseColor);
    if (m.userData.furniture) {                     // wie im Shader: Abstand zum Grau gleicher Helligkeit
      const c = m.color, l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      c.setRGB(Math.max(0, l + (c.r - l) * s), Math.max(0, l + (c.g - l) * s), Math.max(0, l + (c.b - l) * s));
    }
    m.color.multiply(tint);
  }
}

/* ---- Tische und Stühle: Sättigung ---- */
/** Material als Tisch/Stuhl markieren: Textur wird im Shader gesättigt (vor der Färbung der
    Tageszeit, sonst würde nachts auch das Blau kräftiger), die Grundfarbe in room3dTint. */
function room3dMarkFurniture(m) {
  m.userData.furniture = true;
  if (!m.map) return;
  m.onBeforeCompile = sh => {
    sh.uniforms.furnitureSat = room3d.satUniform;
    sh.fragmentShader = "uniform float furnitureSat;\n" + sh.fragmentShader.replace("#include <map_fragment>", `
      #ifdef USE_MAP
        vec4 sampledDiffuseColor = texture2D( map, vUv );
        float satLuma = dot( sampledDiffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
        sampledDiffuseColor.rgb = max( mix( vec3( satLuma ), sampledDiffuseColor.rgb, furnitureSat ), 0.0 );
        diffuseColor *= sampledDiffuseColor;
      #endif`);
  };
  m.customProgramCacheKey = () => "room3d-furniture";
  m.needsUpdate = true;
}
function setRoom3dFurniture(v, save = true) {
  if (v && isFinite(v.saturation)) room3d.furniture.saturation = Math.max(0, +v.saturation);
  room3d.furnitureCustom = Math.abs(room3d.furniture.saturation - ROOM3D.furniture.saturation) > 1e-6;
  room3d.satUniform.value = room3d.furniture.saturation;
  room3dTint();
  room3d.dirty = true;
  if (save && typeof saveRoom === "function") saveRoom();
  if (typeof updateRoom3dPanel === "function") updateRoom3dPanel();
}
function savedRoom3dFurniture() { return room3d.furnitureCustom ? Object.assign({}, room3d.furniture) : null; }

/* ---- Licht im Raum ---- */
function applyRoom3dLight() {
  if (!room3d.ready || !room3d.tod) return;
  const L = room3d.light, look = ROOM3D.light.looks[room3d.tod] || ROOM3D.light.looks.day;
  const beamOn = !!room3d.beamLight && L.lit && L.beam > 0.001;
  // Material je Mesh: beleuchtet (Lambert) oder flach (Basic)
  room3d.inner.traverse(o => {
    const m = o.userData.room3dMats;
    if (!m) return;
    const pick = m.map(x => (L.lit ? x.lit : x.basic));
    o.material = Array.isArray(o.material) ? pick : pick[0];
    // Schatten auch ohne Sonnenschatten, solange Licht durchs Fenster fällt: Wände und Sprossen
    // geben ihm erst die Form des Fensters
    o.castShadow = o.receiveShadow = L.lit && (L.shadows || beamOn);
  });
  const lin = c => new THREE.Color(c).convertSRGBToLinear();
  room3d.hemi.color.copy(lin(look.sky)); room3d.hemi.groundColor.copy(lin(look.ground));
  room3d.hemi.intensity = look.ambient * L.power;
  room3d.sun.color.copy(lin(look.sun));
  room3d.sun.intensity = look.sunPower * L.power;
  room3d.sun.position.fromArray(look.from).normalize().multiplyScalar(14);
  room3d.sun.castShadow = L.lit && L.shadows;
  const B = room3d.beamLight;
  if (B) {
    // Licht fällt von draußen durchs Fenster: Lampe "distance" m vor dem Fenster, Ziel genauso weit
    // dahinter im Raum. Richtung = Fenster-Ausrichtung + Regler, Höhe = wie steil es herabfällt.
    const W = ROOM3D.light.window, rad = THREE.MathUtils.degToRad;
    const az = rad((W.facing || 0) + L.beamDir), el = rad(L.beamTilt);
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), -Math.sin(el), Math.cos(az) * Math.cos(el));
    B.position.copy(room3d.beamWindow).addScaledVector(dir, -W.distance);
    B.target.position.copy(room3d.beamWindow).addScaledVector(dir, W.distance);
    B.angle = rad(L.beamWidth);
    B.penumbra = L.beamSoft;
    B.color.copy(lin(look.beam || look.sun));
    B.intensity = (look.beamPower || 0.5) * L.beam * L.power;
    B.visible = B.castShadow = beamOn;
  }
  room3d.mikuLight.color.copy(lin(ROOM3D.light.mikuLight.color));
  room3d.mikuLast = null;                           // Schein der Figur neu setzen (updateRoom3d)
  room3dShadowsChanged();                           // Sonne/Mondlicht/Schalter: Schattenkarten neu
}
function setRoom3dLight(light, save = true) {
  for (const k of Object.keys(room3d.light)) {
    if (!light || light[k] === undefined) continue;
    room3d.light[k] = typeof ROOM3D.light[k] === "boolean" ? !!light[k] : (isFinite(light[k]) ? +light[k] : room3d.light[k]);
  }
  room3d.lightCustom = Object.keys(room3d.light).some(k => room3d.light[k] !== ROOM3D.light[k]);
  applyRoom3dLight();
  if (save && typeof saveRoom === "function") saveRoom();
  if (typeof updateRoom3dPanel === "function") updateRoom3dPanel();
}
function savedRoom3dLight() { return room3d.lightCustom ? Object.assign({}, room3d.light) : null; }

/** Lichteinfall durchs Fenster anlegen (Spot mit Schatten), sitzt im Raum und wandert mit ihm. */
function room3dAddBeam(model) {
  const W = ROOM3D.light.window, box = new THREE.Box3();
  if (!W || !W.nodes) return;
  model.updateMatrixWorld(true);
  for (const n of W.nodes) {
    const o = model.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(n));
    if (o) box.expandByObject(o);
  }
  if (box.isEmpty()) { console.log("3D-Raum: Fenster (" + W.nodes.join(", ") + ") nicht im Modell - kein Lichteinfall"); return; }
  // Raum (inner) steht hier noch ohne Verschiebung da: Weltkoordinaten = Koordinaten im Raum
  room3d.beamWindow = box.getCenter(new THREE.Vector3());
  const B = room3d.beamLight = new THREE.SpotLight(0xffffff, 0, 0, 0.2, 0.3, 1);
  B.shadow.mapSize.set(2048, 2048);
  B.shadow.camera.near = 0.5; B.shadow.camera.far = W.distance * 3;
  B.shadow.bias = -0.0003; B.shadow.normalBias = 0.02; B.shadow.radius = 2;
  room3d.inner.add(B, B.target);
}
/** Schein der leuchtenden Figur (nachts): folgt ihr, so hell wie ihr Leuchten. true = geändert. */
function updateRoom3dMikuLight() {
  const ml = room3d.mikuLight, cfg = ROOM3D.light.mikuLight;
  if (!ml) return false;
  const glow = typeof glowUniform !== "undefined" ? glowUniform.value : 0;
  const k = room3d.light.lit ? glow * cfg.power * room3d.light.miku : 0;
  if (modelRoot) modelRoot.getWorldPosition(ml.position);
  ml.position.y += cfg.height;
  ml.intensity = k;
  ml.visible = k > 0.001;
  // Neu zeichnen nur, wenn man es sieht: Ist der Schein aus (tagsüber), zählt nicht, wo die Figur läuft
  const p = ml.position, last = room3d.mikuLast, near = (a, b) => Math.abs(a - b) < 5e-4;
  if (last && near(k, last[0]) && (!ml.visible || (near(p.x, last[1]) && near(p.y, last[2]) && near(p.z, last[3])))) return false;
  room3d.mikuLast = [k, p.x, p.y, p.z];
  return true;
}

/* ---- Lichtnetz auf dem Wasser: Stärke, Maschengröße (Tempo wirkt in updateRoom3d) ---- */
function applyRoom3dGlint() {
  if (!room3d.ready) return;
  const look = ROOM3D.looks[room3d.tod] || ROOM3D.looks.day, G = room3d.glint, W = ROOM3D.water;
  room3d.glints.forEach((m, i) => {
    m.material.color.set(look.glint).convertSRGBToLinear().multiplyScalar(look.glintPower * G.power);
    m.visible = G.power > 0.001;
    const n = 2 * W.glint / (W.tile[i] * Math.max(G.size, 0.05));
    m.material.map.repeat.set(n, n);
  });
  room3d.dirty = true;
}
function setRoom3dGlint(glint, save = true) {
  for (const k of Object.keys(ROOM3D.glint)) if (glint && isFinite(glint[k])) room3d.glint[k] = +glint[k];
  room3d.glintCustom = Object.keys(ROOM3D.glint).some(k => Math.abs(room3d.glint[k] - ROOM3D.glint[k]) > 1e-6);
  applyRoom3dGlint();
  if (save && typeof saveRoom === "function") saveRoom();
  if (typeof updateRoom3dPanel === "function") updateRoom3dPanel();
}
function getRoom3dGlint() { return Object.assign({}, room3d.glint); }
function savedRoom3dGlint() { return room3d.glintCustom ? getRoom3dGlint() : null; }

/* ---- Lage des Raums ---- */
function applyRoom3dPlace() {
  if (!room3d.ready) return;
  const p = room3d.place;
  // Verschoben wird der Raum (inner), gedreht um den Platz der Figur (pivot) - so bleibt beim
  // Drehen stehen, wo sie steht, und nur die Blickrichtung in den Raum ändert sich.
  room3d.inner.position.set(p.x, 0, p.z);
  room3d.pivot.scale.setScalar(p.scale);
  room3d.pivot.position.y = p.y;
  room3d.pivot.rotation.y = -THREE.MathUtils.degToRad(p.rot);   // größerer Wert = Raum dreht im Uhrzeigersinn (von oben)
  if (room3d.water) room3d.water.position.y = p.water;
  // Schnittebene: Oberseite des Bodens in Weltkoordinaten (knapp darunter, damit Tisch- und
  // Stuhlbeine, die auf dem Boden stehen, ganz bleiben)
  if (room3d.cut) room3d.cut.constant = -(p.y + p.scale * room3d.floorTop - 0.005);
  room3d.glints.forEach((m, i) => { m.position.y = p.water + 0.004 * (i + 1); });
  room3dShadowsChanged();                           // Raum bewegt sich gegen die Sonne
}
function setRoom3dPlace(place, save = true) {
  for (const k of Object.keys(ROOM3D.place)) if (place && isFinite(place[k])) room3d.place[k] = +place[k];
  room3d.custom = Object.keys(ROOM3D.place).some(k => Math.abs(room3d.place[k] - ROOM3D.place[k]) > 1e-6);
  applyRoom3dPlace();
  if (save && typeof saveRoom === "function") saveRoom();
  if (typeof updateRoom3dPanel === "function") updateRoom3dPanel();
}
function getRoom3dPlace() { return Object.assign({}, room3d.place); }
/** Nur eine selbst eingestellte Lage wird gespeichert - sonst gelten geänderte Vorgaben sofort. */
function savedRoom3dPlace() { return room3d.custom ? getRoom3dPlace() : null; }

/* ---- Laden ---- */
function room3dPrepare(model) {
  // Lampen aus dem Modell (KHR_lights_punctual, aus Blender in Watt - viel zu hell) entfernen:
  // Es gilt nur das eigene Licht (ROOM3D.light)
  const lamps = [];
  model.traverse(o => { if (o.isLight) lamps.push(o); });
  for (const l of lamps) l.parent.remove(l);
  if (lamps.length) console.log("3D-Raum: " + lamps.length + " Lampen aus dem Modell entfernt");
  const pairs = new Map();             // Material aus der Datei -> { basic, lit } (geteilt wie in der Datei)
  model.traverse(o => {
    if (!o.isMesh) return;
    o.frustumCulled = false;
    const mats = (Array.isArray(o.material) ? o.material : [o.material]).map(m => {
      if (pairs.has(m)) return pairs.get(m);
      if (m.map) { m.map.encoding = THREE.sRGBEncoding; m.map.anisotropy = room3d.renderer.capabilities.getMaxAnisotropy(); }
      const furniture = ROOM3D.furniture.materials.includes(m.name);
      if (!ROOM3D.unlit) { if (furniture) room3dMarkFurniture(m); pairs.set(m, { basic: m, lit: m }); return pairs.get(m); }
      const props = {
        name: m.name, map: m.map || null, color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
        transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest, side: m.side,
        vertexColors: m.vertexColors, depthWrite: m.depthWrite, fog: false
      };
      // flach (ohne Licht) und beleuchtet - umgeschaltet in applyRoom3dLight
      const pair = { basic: new THREE.MeshBasicMaterial(props), lit: new THREE.MeshLambertMaterial(props) };
      for (const x of [pair.basic, pair.lit]) {
        x.userData.baseColor = x.color.clone();                // Tageszeit färbt darauf (room3dApply)
        if (furniture) room3dMarkFurniture(x);
        room3d.materials.push(x);
      }
      pairs.set(m, pair);
      return pair;
    });
    if (!ROOM3D.unlit) return;
    o.userData.room3dMats = mats;
    o.material = Array.isArray(o.material) ? mats.map(x => x.lit) : mats[0].lit;
  });
  // Ausgeblendete Teile (der Loader entfernt Punkte aus Namen: "Cube.141" -> "Cube141")
  const hidden = new Set(ROOM3D.hide.map(n => THREE.PropertyBinding.sanitizeNodeName(n)));
  model.traverse(o => { if (hidden.has(o.name)) o.visible = false; });
  // Auf Raumhöhe skalieren, auf den Boden stellen und mittig ausrichten
  // (setFromObject zählt unsichtbare Teile mit - deshalb selbst über die sichtbaren Meshes gehen)
  const measure = () => {
    const b = new THREE.Box3();
    model.updateMatrixWorld(true);
    model.traverse(o => {
      let shown = o.isMesh;
      for (let n = o; n && shown; n = n.parent) shown = n.visible;
      if (shown) b.expandByObject(o);
    });
    return b;
  };
  let box = measure();
  const size = box.getSize(new THREE.Vector3());
  if (size.y > 0) { model.scale.multiplyScalar(ROOM3D.height / size.y); box = measure(); }
  const c = box.getCenter(new THREE.Vector3());
  model.position.x -= c.x; model.position.z -= c.z; model.position.y -= box.min.y;
  // Oberseite des (ausgeblendeten) Bodens merken: darunter wird abgeschnitten (applyRoom3dPlace)
  const floor = ROOM3D.floor && model.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(ROOM3D.floor));
  model.updateMatrixWorld(true);
  room3d.floorTop = floor ? new THREE.Box3().setFromObject(floor).max.y : null;
  if (ROOM3D.cutBelowFloor && room3d.floorTop != null) {
    room3d.cut = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    for (const m of room3d.materials) m.clippingPlanes = [room3d.cut];
    model.traverse(o => {
      if (o.isMesh) for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.clippingPlanes = [room3d.cut];
    });
  }
  console.log("3D-Raum: " + room3d.file + ", Größe (m): " + box.getSize(new THREE.Vector3()).toArray().map(v => v.toFixed(1)).join(" x "));
}

/* ---- Zusammenfassen: Der Raum steht still, jedes Teil kostet aber pro Bild einen Zeichenaufruf (mit
   Schatten drei). "Arona room" hat über 300 Teile mit nur 15 Materialien - Tische und Stühle stehen als
   Kopien mehrfach darin. Teile mit demselben Material werden darum zu einem Mesh verschmolzen (Lage
   eingerechnet). Aussehen, Licht und Schatten bleiben gleich; ausgeblendete Teile (ROOM3D.hide) bleiben
   einzeln. Muss nach room3dAddBeam laufen (das sucht die Fensterteile noch beim Namen). ---- */
function room3dMergeStatic(model) {
  model.updateMatrixWorld(true);
  const toModel = new THREE.Matrix4().copy(model.matrixWorld).invert();
  const groups = new Map();                                 // Material -> [Meshes]
  model.traverse(o => {
    if (!o.isMesh || o.isSkinnedMesh || o.morphTargetInfluences || Array.isArray(o.material)) return;
    for (let n = o; n; n = n.parent) if (!n.visible) return;
    const g = o.geometry;
    if (!g.index || !g.attributes.position || g.groups.length > 1) return;
    if (!groups.has(o.material)) groups.set(o.material, []);
    groups.get(o.material).push(o);
  });
  let before = 0, after = 0;
  for (const [material, meshes] of groups) {
    before += meshes.length;
    const geometry = meshes.length > 1 ? room3dMergeGeometries(meshes, toModel) : null;
    if (!geometry) { after += meshes.length; continue; }
    const merged = new THREE.Mesh(geometry, material);
    merged.name = "Raum: " + (material.name || "Material");
    merged.frustumCulled = false;
    merged.renderOrder = meshes[0].renderOrder;
    merged.userData.room3dMats = meshes[0].userData.room3dMats;
    model.add(merged);
    for (const m of meshes) m.parent.remove(m);
    after++;
  }
  console.log("3D-Raum: " + before + " Teile zu " + after + " Meshes zusammengefasst");
}

/** Geometrien der Meshes (gleiche Attribute, mit Index) in Modellkoordinaten zu einer verbinden. */
function room3dMergeGeometries(meshes, toModel) {
  const names = Object.keys(meshes[0].geometry.attributes).sort();
  let vertices = 0, indices = 0;
  for (const m of meshes) {
    const a = m.geometry.attributes;
    if (Object.keys(a).sort().join() !== names.join()) return null;          // andere Attribute: einzeln lassen
    if (names.some(n => !(a[n].array instanceof Float32Array) || a[n].isInterleavedBufferAttribute)) return null;
    if (a.tangent) return null;
    vertices += a.position.count;
    indices += m.geometry.index.count;
  }
  const out = {};
  for (const n of names) out[n] = new Float32Array(vertices * meshes[0].geometry.attributes[n].itemSize);
  const index = new (vertices > 65535 ? Uint32Array : Uint16Array)(indices);
  const v = new THREE.Vector3(), local = new THREE.Matrix4(), normalMatrix = new THREE.Matrix3();
  let vo = 0, io = 0;
  for (const m of meshes) {
    const g = m.geometry, count = g.attributes.position.count;
    local.multiplyMatrices(toModel, m.matrixWorld);
    normalMatrix.getNormalMatrix(local);
    for (const n of names) {
      const src = g.attributes[n], size = src.itemSize;
      if (n === "position" || n === "normal") {
        for (let i = 0; i < count; i++) {
          v.fromBufferAttribute(src, i);
          if (n === "position") v.applyMatrix4(local); else v.applyMatrix3(normalMatrix).normalize();
          v.toArray(out[n], (vo + i) * 3);
        }
      } else {
        out[n].set(src.array.subarray(0, count * size), vo * size);
      }
    }
    // Gespiegelte Kopie (negative Skalierung): Dreiecke umdrehen, sonst zeigt die Rückseite nach vorn
    const flip = local.determinant() < 0, idx = g.index.array, n = g.index.count;
    for (let i = 0; i < n; i += 3) {
      index[io + i] = idx[i] + vo;
      index[io + i + 1] = idx[flip ? i + 2 : i + 1] + vo;
      index[io + i + 2] = idx[flip ? i + 1 : i + 2] + vo;
    }
    vo += count; io += n;
  }
  const geometry = new THREE.BufferGeometry();
  for (const n of names) {
    const src = meshes[0].geometry.attributes[n];
    geometry.setAttribute(n, new THREE.BufferAttribute(out[n], src.itemSize, src.normalized));
  }
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

/** Schattenkarten neu zeichnen lassen (beim nächsten Bild). Der Raum steht still - die Karten werden
    nur nach Änderungen an Licht, Lage oder Schaltern neu gezeichnet, nicht bei jedem Bild fürs Wasser. */
function room3dShadowsChanged() {
  if (!room3d.renderer) return;
  room3d.renderer.shadowMap.needsUpdate = true;
  room3d.dirty = true;
}

function room3dStart(gltf) {
  const canvas = document.createElement("canvas");
  canvas.id = "room3d";
  document.body.insertBefore(canvas, document.body.firstChild);
  room3d.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
  room3d.renderer.outputEncoding = THREE.sRGBEncoding;
  room3d.renderer.localClippingEnabled = true;          // Schnitt unter dem Boden (cutBelowFloor)
  room3d.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  room3d.renderer.setSize(window.innerWidth, window.innerHeight, false);
  room3d.scene = new THREE.Scene();
  room3d.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 500);
  // Licht (wirkt nur auf die beleuchteten Materialien; Werte je Tageszeit: applyRoom3dLight)
  room3d.renderer.shadowMap.enabled = true;
  room3d.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  room3d.renderer.shadowMap.autoUpdate = false;           // nur nach Änderungen (room3dShadowsChanged)
  room3d.hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 0.7);
  room3d.sun = new THREE.DirectionalLight(0xffffff, 0.6);
  const sc = room3d.sun.shadow;
  sc.mapSize.set(2048, 2048);
  Object.assign(sc.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 32 });
  sc.bias = -0.0004; sc.normalBias = 0.03; sc.radius = 3;
  room3d.mikuLight = new THREE.PointLight(0xffffff, 0, ROOM3D.light.mikuLight.distance, 2);
  room3d.scene.add(room3d.hemi, room3d.sun, room3d.sun.target, room3d.mikuLight);
  room3d.pivot = new THREE.Group();
  room3d.inner = new THREE.Group();
  room3d.scene.add(room3d.pivot);
  room3d.pivot.add(room3d.inner);
  room3dPrepare(gltf.scene);
  room3d.inner.add(gltf.scene);
  room3dAddBeam(gltf.scene);
  room3dMergeStatic(gltf.scene);
  if (ROOM3D.water.enabled) {
    const W = ROOM3D.water;
    // Wasserfläche bis zum Horizont ...
    // Das Wasser ist der Boden: Es schreibt Tiefe, damit alles darunter verdeckt ist - auch Teile
    // mit durchsichtigem Material (Tische), die erst nach dem Wasser gezeichnet werden
    room3d.water = new THREE.Mesh(new THREE.PlaneGeometry(W.size, W.size), new THREE.MeshBasicMaterial());
    room3d.water.rotation.x = -Math.PI / 2;
    room3d.water.renderOrder = 5;
    room3d.scene.add(room3d.water);
    // ... und darauf zwei Ebenen Lichtnetz: rund um die Figur, nach außen ausgeblendet (Eckfarben)
    W.tile.forEach((tile, i) => {
      const geo = new THREE.CircleGeometry(W.glint, 40);
      const col = new Float32Array(geo.attributes.position.count * 3);   // Mitte weiß, Rand schwarz
      col[0] = col[1] = col[2] = 1;
      geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
      const map = room3dGlintTexture();
      map.repeat.set(2 * W.glint / tile, 2 * W.glint / tile);
      map.rotation = i * 1.1;
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        map, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      mesh.rotation.x = -Math.PI / 2;
      mesh.renderOrder = 6 + i;
      room3d.scene.add(mesh);
      room3d.glints.push(mesh);
    });
  }
  room3d.ready = true;
  document.body.classList.add("room-3d");        // viewer.css blendet den gezeichneten Raum aus
  window.addEventListener("resize", () => {
    room3d.renderer.setSize(window.innerWidth, window.innerHeight, false);
    room3d.dirty = true;
  });
  applyRoom3dPlace();
  room3dApply();
  if (typeof updateRoom3dPanel === "function") updateRoom3dPanel();
}

(function loadRoom3d() {
  if (!ROOM3D.enabled || STAGE.background) return;
  const wanted = new URLSearchParams(location.search).get("room");       // zum Testen: viewer.html?room=assets/models/x.glb
  const files = wanted ? [wanted] : ROOM3D.files.slice();
  const next = () => {
    const file = files.shift();
    if (!file) { console.log("3D-Raum: keine Datei gefunden (" + ROOM3D.files.join(", ") + ") - gezeichneter Raum bleibt"); return; }
    // Erst nachsehen, ob es die Datei gibt - sonst meldet der Loader für jede fehlende einen Fehler
    fetch(file, { method: "HEAD" }).then(r => {
      if (!r.ok) return next();
      new THREE.GLTFLoader().load(file, gltf => { room3d.file = file; room3dStart(gltf); },
        undefined, e => { console.warn("3D-Raum: " + file + " ließ sich nicht laden", e); next(); });
    }).catch(next);
  };
  next();
})();

/** Pro Frame (main.js): Kamera der Figur übernehmen; zeichnen nur bei Bedarf. */
function updateRoom3d(dt) {
  if (!room3d.ready || !camera) return;
  if (document.body.classList.contains("view-popup") && stageState.narrow) return;   // durchsichtiges Popup: kein Raum
  const cam = room3d.camera;
  cam.position.copy(camera.position);
  cam.quaternion.copy(camera.quaternion);
  // Kamera seit dem letzten Zeichnen bewegt? (Zahlen vergleichen - ohne jedes Bild Text zu bauen)
  const camNow = room3d.camNow, camLast = room3d.camLast;
  camera.position.toArray(camNow, 0); camera.quaternion.toArray(camNow, 3); camNow[7] = camera.fov; camNow[8] = camera.aspect;
  let moved = false;
  for (let i = 0; i < 9 && !moved; i++) moved = !(Math.abs(camNow[i] - camLast[i]) < 5e-5);
  if (moved) {
    camLast.set(camNow);
    cam.fov = camera.fov; cam.aspect = camera.aspect;
    cam.updateProjectionMatrix();
    room3d.dirty = true;
  }
  const now = performance.now() / 1000, W = ROOM3D.water;
  room3d.flow = (room3d.flow || 0) + dt * W.speed * room3d.glint.speed;
  const moving = room3d.glint.speed > 0 && room3d.glint.power > 0.001;
  const waterDue = room3d.water && moving && W.fps > 0 && now - room3d.lastDraw >= 1 / W.fps;
  if (updateRoom3dMikuLight()) room3d.dirty = true;
  if (!room3d.dirty && !waterDue) return;
  room3d.glints.forEach((m, i) => {                 // die beiden Netze wandern gegeneinander
    const o = m.material.map.offset, dir = i ? -1 : 1;
    // Weg statt Zeit * Tempo: sonst springt das Netz, wenn man am Tempo-Regler zieht
    o.x = (room3d.flow * dir) % 1; o.y = (room3d.flow * (0.7 + 0.5 * i)) % 1;
  });
  room3d.renderer.render(room3d.scene, cam);
  room3d.lastDraw = now;
  room3d.dirty = false;
}

/* ---- Panel-Abschnitt "🧊 3D-Raum": Lage und Lichtnetz einstellen ---- */
let updateRoom3dPanel = null;
function buildRoom3dSection(panel) {
  if (!ROOM3D.enabled || STAGE.background) return;
  panel.appendChild(makeHeading("🧊 3D-Raum"));
  const status = document.createElement("div");
  status.style.cssText = "font-size:1.2vh;opacity:0.7;margin:0 0 0.6vh 0;";
  panel.appendChild(status);
  const sliders = [];
  /** Eine Reihe Regler. get() liefert die Werte, set({key: wert}, speichern) übernimmt einen. */
  const addSliders = (defs, get, set) => {
    for (const [key, label, min, max, step] of defs) {
      const row = document.createElement("label");
      row.style.cssText = "display:flex;align-items:center;font-size:1.3vh;margin:0.2vh 0;";
      const text = document.createElement("span");
      text.textContent = label;
      text.style.cssText = "flex:0 0 38%;";
      const input = document.createElement("input");
      input.type = "range"; input.min = min; input.max = max; input.step = step;
      input.style.cssText = "flex:1 1 auto;min-width:0;margin:0 0.4vw;";
      const out = document.createElement("span");
      out.style.cssText = "flex:0 0 3.4em;text-align:right;font-variant-numeric:tabular-nums;";
      input.oninput = () => { out.textContent = (+input.value).toFixed(2); set({ [key]: +input.value }, false); };
      input.onchange = () => { if (typeof saveRoom === "function") saveRoom(); };     // speichern erst beim Loslassen
      row.append(text, input, out);
      panel.appendChild(row);
      sliders.push({ key, input, out, get });
    }
  };
  const note = text => { const d = document.createElement("div"); d.textContent = text; d.style.cssText = "font-size:1.3vh;font-weight:600;margin:0.8vh 0 0.2vh 0;"; panel.appendChild(d); };
  const button = (text, onclick) => { const b = document.createElement("button"); b.textContent = text; b.onclick = onclick; panel.appendChild(b); };

  note("Lage");
  addSliders([["scale", "Größe", 0.1, 4, 0.01], ["x", "links / rechts", -12, 12, 0.05], ["z", "vor / zurück", -12, 12, 0.05],
              ["y", "Höhe", -3, 3, 0.01], ["rot", "Drehung °", -180, 180, 1], ["water", "Wasserhöhe", -0.5, 0.5, 0.005]],
             () => room3d.place, setRoom3dPlace);
  button("↺ Lage zurücksetzen", () => setRoom3dPlace(ROOM3D.place));

  note("Lichtnetz auf dem Wasser");
  addSliders([["power", "Stärke", 0, 3, 0.05], ["size", "Maschengröße", 0.3, 3, 0.05], ["speed", "Tempo", 0, 4, 0.05]],
             () => room3d.glint, setRoom3dGlint);
  button("↺ Lichtnetz zurücksetzen", () => setRoom3dGlint(ROOM3D.glint));

  note("Tische und Stühle");
  addSliders([["saturation", "Farbsättigung", 0, 3, 0.05]], () => room3d.furniture, setRoom3dFurniture);
  button("↺ Farbe zurücksetzen", () => setRoom3dFurniture(ROOM3D.furniture));

  note("Licht im Raum");
  for (const [key, label] of [["lit", "💡 Raum beleuchten"], ["shadows", "🌑 Schatten"]])
    panel.appendChild(makeToggle(label, () => room3d.light[key], v => setRoom3dLight({ [key]: v })));
  addSliders([["power", "Helligkeit", 0.2, 2.5, 0.05], ["miku", "Schein der Figur", 0, 3, 0.05]],
             () => room3d.light, setRoom3dLight);
  button("↺ Licht zurücksetzen", () => setRoom3dLight(room3dPick(ROOM3D.light, ROOM3D_LIGHT_KEYS)));

  note("Mondlicht durchs Fenster");
  addSliders([["beam", "Stärke (0 = aus)", 0, 3, 0.05], ["beamDir", "Richtung °", -70, 70, 1],
              ["beamTilt", "Höhe °", 5, 75, 1], ["beamWidth", "Breite °", 3, 40, 0.5], ["beamSoft", "Weicher Rand", 0, 1, 0.05]],
             () => room3d.light, setRoom3dLight);
  button("↺ Mondlicht zurücksetzen", () => setRoom3dLight(room3dPick(ROOM3D.light, ROOM3D_BEAM_KEYS)));

  updateRoom3dPanel = () => {
    status.textContent = room3d.ready ? "Geladen: " + room3d.file + (room3d.beamLight ? "" : " (kein Fenster für Mondlicht gefunden)")
      : "Kein Modell gefunden. Datei nach assets/models/room.glb legen (oder assets/models/room/scene.gltf) und neu öffnen.";
    for (const s of sliders) { const v = s.get()[s.key]; s.input.value = v; s.out.textContent = (+v).toFixed(2); }
  };
  updateRoom3dPanel();
}
