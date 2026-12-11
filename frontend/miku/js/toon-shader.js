/* toon-shader.js - Anime-/Toon-Shader, Materialien, Licht
   Teil des 3D-Assistenten (siehe viewer.html für die Ladereihenfolge).
   Alle Dateien sind klassische Skripte und teilen sich den globalen Bereich. */

/* =========================================================================
   Anime-/Toon-Shader
   -------------------------------------------------------------------------
   - Zwei harte Lichtstufen (Licht/Schatten) statt weichem PBR-Verlauf
   - Getönte Schatten je Materialgruppe (Haut warm, Haare/Stoff kühl)
   - Leichtes Rim-Light am Silhouettenrand
   - Konturlinien über THREE.OutlineEffect (Inverted Hull, kann Skinning
     und Morph-Targets, folgt also Animationen und Mimik)
   Die Werte pro Gruppe stehen in TOON_STYLES und lassen sich frei anpassen.
   Farben werden als sRGB-Hex angegeben (wie in einem Malprogramm).
   ========================================================================= */
const TOON_STYLES = {
  // saturation: 1 = Originalfarbe, >1 = kräftiger (wirkt v. a. auf das Türkis)
  //           Schattenfarbe  Schwelle  Weichheit  Rim   Sättigung   Kontur: Farbe, Dicke (0 = keine)
  face:    { shadow: 0xe9c4c4, threshold: -0.30, softness: 0.06, rim: 0.04, saturation: 1.05, line: 0x6b3a3a, width: 0.0028 },
  skin:    { shadow: 0xd59a9e, threshold:  0.05, softness: 0.03, rim: 0.08, saturation: 1.05, line: 0x6b3a3a, width: 0.0040 },
  hair:    { shadow: 0x5b98b3, threshold:  0.10, softness: 0.03, rim: 0.10, saturation: 1.35, line: 0x163f4a, width: 0.0050 },
  cloth:   { shadow: 0x838aa8, threshold:  0.10, softness: 0.03, rim: 0.06, saturation: 1.25, line: 0x15161f, width: 0.0050 },
  eyes:    { shadow: 0xffffff, threshold: -1.00, softness: 0.00, rim: 0.00, saturation: 1.20, line: 0x000000, width: 0 },
  overlay: { shadow: 0xffffff, threshold: -1.00, softness: 0.00, rim: 0.00, saturation: 1.00, line: 0x000000, width: 0 }
};

// Materialname (aus Blender) -> Gruppe. Erste passende Regel gewinnt.
const MATERIAL_RULES = [
  [/gesicht|face/i,                     "face"],
  [/augen|auge|eye|pupill|highlight/i,  "eyes"],
  [/haare schatten|hair.?shadow/i,      "overlay"],
  [/haut|skin|body/i,                   "skin"],
  [/haar|hair|straehn|strähn|zopf/i,    "hair"]
];
const DEFAULT_GROUP = "cloth";

// Schatten unter dem Rock. Sieht man doch einmal darunter - im Sitzen flach von vorn unter die Rockkante,
// oder von unten -, wirkt es wie der Schatten des Rocks statt wie hell beleuchtete Haut und Wäsche:
//  - materials/shade: liegen ganz unter dem Rock (in der .blend die Unterwäsche "Shirt2" samt Schleife
//    "Shirt design2") - Faktor auf die Farbe (linear; 1 = Originalfarbe)
//  - skin: Haut von Becken und Oberschenkeln oberhalb des Saums wird nach oben hin dunkler (Vertex-Farbe):
//    von skinFrom (Höhe in der Ruhepose, m; Saum ~0,75) bis skinTo auf skinShade
// Die Modelldatei bleibt unverändert - alles passiert beim Laden im Viewer.
const UNDER_SKIRT = {
  materials: /^(shirt2|shirt design2)$/i, shade: 0.05,
  skin: /^haut k(ö|o|oe)rper$/i, skinBones: /^(Leg\.?[LR]|LowerBody)$/, skinFrom: 0.745, skinTo: 0.83, skinShade: 0.22
};

/** Haut unter dem Rock abdunkeln (UNDER_SKIRT.skin): Vertex-Farbe nach Höhe in der Ruhepose, nur für Punkte,
    die an Becken und Oberschenkeln hängen (Hände, die neben dem Rock hängen, bleiben hell). */
function shadeUnderSkirt(mesh, material) {
  const g = mesh.geometry, pos = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
  if (!pos || !si || !sw || !mesh.skeleton || g.userData.underSkirt) return;
  const lower = new Set();
  mesh.skeleton.bones.forEach((b, i) => { if (UNDER_SKIRT.skinBones.test(b.name)) lower.add(i); });
  if (!lower.size) return;
  const old = g.attributes.color, out = new Float32Array(pos.count * 3);
  const get = (a, i, k) => (k === 0 ? a.getX(i) : k === 1 ? a.getY(i) : k === 2 ? a.getZ(i) : a.getW(i));
  let shaded = 0;
  for (let i = 0; i < pos.count; i++) {
    let w = 0;
    for (let k = 0; k < 4; k++) if (lower.has(get(si, i, k))) w += get(sw, i, k);
    let t = clamp((pos.getY(i) - UNDER_SKIRT.skinFrom) / (UNDER_SKIRT.skinTo - UNDER_SKIRT.skinFrom), 0, 1);
    t = t * t * (3 - 2 * t) * Math.min(1, w);
    const f = 1 - (1 - UNDER_SKIRT.skinShade) * t;
    if (t > 0.01) shaded++;
    for (let c = 0; c < 3; c++) out[i * 3 + c] = (old ? get(old, i, c) : 1) * f;
  }
  g.setAttribute("color", new THREE.BufferAttribute(out, 3));
  g.userData.underSkirt = true;
  material.vertexColors = true;
  console.log("Schatten unter dem Rock: " + shaded + " Punkte der Haut (" + material.name + ")");
}

// Leuchten im Dunkeln: Türkise/blaue Stellen strahlen selbst, unabhängig vom (nachts gedimmten)
// Licht - Panel "Darstellung" -> "✨ Türkis leuchtet nachts", dazu ein Lichthof (bloom.js).
// Erkannt wird die Farbe in der Textur (Farbton, Sättigung, Helligkeit), nicht das Material:
// So leuchten auch die türkisen Linien auf dem schwarzen Stoff. Haut und Gesicht nie.
const GLOW = {
  times: ["night"],                 // bei diesen Tageszeiten (room.js) - "Darkmode"
  // Stärke je Gruppe: 1 = Texturfarbe ohne Licht, > 1 heller als die Textur; fehlt = leuchtet nicht
  strength: { cloth: 1.5, hair: 1.1, eyes: 1.4 },
  // Anteil am Lichthof (bloom.js): Die Haare haben so viel Fläche, dass ihr voller Schein die
  // ganze Figur überstrahlt - sie leuchten selbst, tragen aber wenig zum Lichthof bei
  bloom: { cloth: 1.0, hair: 0.15, eyes: 0.5 },
  // Sättigung der Leuchtfarbe (1 = Texturfarbe): Das Türkis der Haartextur ist blasser und grünlicher
  // als das der Kleidung (Krawatte, Säume) - leuchtend passte es farblich nicht zusammen.
  saturation: { cloth: 1.0, hair: 1.6, eyes: 1.0 },
  hue: [158, 232],                  // Farbton-Bereich in Grad (Türkis bis Blau), weiche Kanten
  minSaturation: 0.35,
  minValue: 0.30
};
const glowUniform = { value: 0 };      // 0..1, gemeinsam für alle Materialien (applyLighting)
const glowOnlyUniform = { value: 0 };  // 1 = nur das Leuchten zeichnen (Lichthof-Durchgang, bloom.js)
function glowGroupFor(group, name) { return /haarband/i.test(name || "") ? "cloth" : group; }
function glowStrengthFor(group, name) { return GLOW.strength[glowGroupFor(group, name)] || 0; }
function glowBloomFor(group, name) { return GLOW.bloom[glowGroupFor(group, name)] || 0; }
function glowSatFor(group, name) { const v = GLOW.saturation[glowGroupFor(group, name)]; return v === undefined ? 1 : v; }

// Diese Gruppen haben weiche Alpha-Kanten und bleiben echt transparent.
const BLENDED_GROUPS = new Set(["eyes", "overlay"]);

// Licht im Anime-Modus: fast alles kommt vom gerichteten Licht, damit die
// Schattenstufe sichtbar wird. Ambient hebt nur die Schatten minimal an.
const LIGHTING = {
  anime:    { ambient: 0.20, dir: 0.80 },   // Summe 1.0 = Texturfarbe 1:1 (nicht überbelichtet)
  standard: { ambient: 1.0,  dir: 0.6 }
};

function srgbColor(hex) {
  return new THREE.Color(hex).convertSRGBToLinear();
}

function groupForMaterial(name) {
  for (const [re, group] of MATERIAL_RULES) if (re.test(name || "")) return group;
  return DEFAULT_GROUP;
}

const TOON_SHADER_PARS = `
uniform vec3 uShadowColor;
uniform float uThreshold;
uniform float uSoftness;
uniform float uRim;
uniform float uSaturation;
uniform float uGlow;          // 0..1: Leuchten an (nachts) - für alle gleich
uniform float uGlowOnly;      // 1 = nur das Leuchten ausgeben (Lichthof-Durchgang)
uniform float uGlowStrength;  // 0 = dieses Material leuchtet nicht
uniform float uGlowBloom;     // Anteil am Lichthof
uniform float uGlowSat;       // Sättigung der Leuchtfarbe (1 = Texturfarbe)
uniform vec4 uGlowRange;      // Farbton von/bis (0..6), Mindest-Sättigung, Mindest-Helligkeit

// Ersetzt die Standard-Rampe von MeshToonMaterial:
// harter Übergang mit Anti-Aliasing (fwidth) und getöntem Schatten.
vec3 getGradientIrradiance( vec3 normal, vec3 lightDirection ) {
  float d = dot( normal, lightDirection );
  float w = max( fwidth( d ), uSoftness );
  float lit = smoothstep( uThreshold - w, uThreshold + w, d );
  return mix( uShadowColor, vec3( 1.0 ), lit );
}
`;

const TOON_SHADER_RIM = `
{
  // Rim-Light: heller Saum an den Rändern, wo die Fläche von der Kamera wegzeigt
  float facing = clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
  float rim = smoothstep( 0.62, 0.92, 1.0 - facing );
  outgoingLight += diffuseColor.rgb * rim * uRim;
  // Sättigung anheben: Abstand zur Graustufe vergrößern
  float luma = dot( outgoingLight, vec3( 0.2126, 0.7152, 0.0722 ) );
  outgoingLight = max( mix( vec3( luma ), outgoingLight, uSaturation ), 0.0 );
}
vec3 glowLight = vec3( 0.0 );
if ( uGlow * uGlowStrength > 0.001 ) {
  // Leuchten: Farbton der Textur (ungefähr sRGB) prüfen, Türkis/Blau strahlt ohne Licht
  vec3 c = pow( max( diffuseColor.rgb, 0.0 ), vec3( 1.0 / 2.2 ) );
  float mx = max( c.r, max( c.g, c.b ) ), mn = min( c.r, min( c.g, c.b ) ), dl = mx - mn;
  float sat = dl / max( mx, 1e-4 );
  float hue = 0.0;                                   // 0..6 (Rot 0, Grün 2, Cyan 3, Blau 4)
  if ( dl > 1e-4 ) {
    if ( mx == c.r ) hue = mod( ( c.g - c.b ) / dl, 6.0 );
    else if ( mx == c.g ) hue = ( c.b - c.r ) / dl + 2.0;
    else hue = ( c.r - c.g ) / dl + 4.0;
  }
  float mask = smoothstep( uGlowRange.x - 0.15, uGlowRange.x + 0.15, hue )
             * ( 1.0 - smoothstep( uGlowRange.y - 0.15, uGlowRange.y + 0.15, hue ) )
             * smoothstep( uGlowRange.z, uGlowRange.z + 0.15, sat )
             * smoothstep( uGlowRange.w, uGlowRange.w + 0.15, mx );
  vec3 gc = diffuseColor.rgb;
  gc = max( mix( vec3( dot( gc, vec3( 0.2126, 0.7152, 0.0722 ) ) ), gc, uGlowSat ), 0.0 );
  glowLight = gc * uGlowStrength * mask * uGlow;
  outgoingLight = mix( outgoingLight, gc * uGlowStrength, mask * uGlow );
}
// Lichthof-Durchgang: nur Leuchtendes, alles andere schwarz (verdeckt aber, was dahinter leuchtet)
if ( uGlowOnly > 0.5 ) outgoingLight = glowLight * uGlowBloom;
#include <output_fragment>
`;

function createToonMaterial(original, group) {
  const style = TOON_STYLES[group];
  const blended = BLENDED_GROUPS.has(group);
  const mat = new THREE.MeshToonMaterial({
    name: original.name + " (Toon)",
    color: original.color ? original.color.clone() : new THREE.Color(0xffffff),
    map: original.map || null,
    vertexColors: original.vertexColors === true,
    side: original.side,
    transparent: blended,
    // Opake Teile: Alpha nur als Schnittkante -> keine Sortierfehler bei Haaren
    alphaTest: blended ? 0.01 : 0.5,
    depthWrite: !blended
  });
  const uniforms = {
    uShadowColor: { value: srgbColor(style.shadow) },
    uThreshold:   { value: style.threshold },
    uSoftness:    { value: style.softness },
    uRim:         { value: style.rim },
    uSaturation:  { value: style.saturation },
    uGlow:        glowUniform,
    uGlowOnly:    glowOnlyUniform,
    uGlowStrength: { value: glowStrengthFor(group, original.name) },
    uGlowBloom:   { value: glowBloomFor(group, original.name) },
    uGlowSat:     { value: glowSatFor(group, original.name) },
    uGlowRange:   { value: new THREE.Vector4(GLOW.hue[0] / 60, GLOW.hue[1] / 60, GLOW.minSaturation, GLOW.minValue) }
  };
  mat.userData.toonUniforms = uniforms;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <gradientmap_pars_fragment>", TOON_SHADER_PARS)
      .replace("#include <output_fragment>", TOON_SHADER_RIM);
  };
  mat.customProgramCacheKey = () => "anime-toon-v5";

  mat.userData.outlineParameters = {
    thickness: style.width,
    color: srgbColor(style.line).toArray(),
    alpha: 1.0,
    visible: style.width > 0 && !blended,
    keepAlive: true
  };
  return mat;
}

/* Merkt sich Original- und Toon-Material jedes Meshes, damit man live
   umschalten kann (Panel: "Anime-Shader"). */
const styledMeshes = [];
const toonCache = new Map(); // Original-Material -> Toon-Material

function prepareMeshMaterials(mesh) {
  const original = mesh.material;
  if (!original || Array.isArray(original)) return;
  const group = groupForMaterial(original.name);

  // Standard-Modus aufräumen: Die Konvertierung hat jedes Material auf
  // "BLEND" gestellt und MMD-Sphere-Maps in den Metallic/Roughness-Slot
  // gelegt -> Sortierfehler und Plastik-Glanz. Beides hier entschärfen.
  if (!BLENDED_GROUPS.has(group)) {
    original.transparent = false;
    original.alphaTest = 0.5;
  }
  original.depthWrite = !BLENDED_GROUPS.has(group);
  original.metalnessMap = null;
  original.roughnessMap = null;
  original.metalness = 0;
  original.roughness = 1;
  // Schatten unter dem Rock - vor dem Toon-Material, das Farbe und Vertex-Farben übernimmt
  if (UNDER_SKIRT.materials.test(original.name || "") && !original.userData.underSkirt && original.color) {
    original.userData.underSkirt = true;
    original.color.multiplyScalar(UNDER_SKIRT.shade);
  }
  if (UNDER_SKIRT.skin.test(original.name || "") && mesh.isSkinnedMesh) shadeUnderSkirt(mesh, original);
  original.needsUpdate = true;

  if (!toonCache.has(original)) toonCache.set(original, createToonMaterial(original, group));
  mesh.userData.materials = { standard: original, anime: toonCache.get(original) };
  mesh.userData.toonGroup = group;
  // Transparente Teile (Pupillen, Highlights, Haarschatten) nach den opaken zeichnen
  if (BLENDED_GROUPS.has(group)) mesh.renderOrder = 1;
  mesh.layers.enable(BLOOM_LAYER);       // Lichthof-Durchgang zeichnet nur die Figur (bloom.js)
  styledMeshes.push(mesh);
}

// maxFps: höchstens so viele Bilder pro Sekunde (0 = so viele, wie der Bildschirm kann) - siehe main.js
const renderStyle = { anime: true, outline: false, physics: true, eyeDepth: true, debugCamera: false,
                      brightness: 1.0, glow: true, bloom: 1.0, maxFps: 60 };
const MAX_FPS_STEPS = [60, 30, 0];                       // Panel "Darstellung": Knopf schaltet reihum
const BLOOM_LAYER = 1;

/* =========================================================================
   Tiefen-Vorlauf für die Augen-Ebenen
   -------------------------------------------------------------------------
   Augenweiß/Lidstrich ("Augen BG"), Pupillen und Highlights sind halb-
   transparent und schreiben normalerweise keine Tiefe - dann malt three.js
   sie einfach in Material-Reihenfolge übereinander, und Pupillen/Highlights
   scheinen durch, obwohl ein Shape Key (z. B. "X)", "-_-") das Lid davor
   geschoben hat. Lösung: Für jede dieser Ebenen ein unsichtbarer Zwilling,
   der VOR allen transparenten Teilen nur die Tiefe schreibt (nur deckende
   Pixel, Alpha > 0.5). Die sichtbaren Ebenen werden danach normal weich
   überblendet, aber was dahinter liegt, wird korrekt verdeckt.
   ========================================================================= */
const DEPTH_PREPASS_GROUPS = new Set(["eyes"]);
const DEPTH_PREPASS_OFFSET = 8;      // Abstand des Zwillings nach hinten (Tiefen-Einheiten)
const depthPrepassMeshes = [];

function addDepthPrepass(root) {
  const list = [];
  root.traverse(o => { if (o.isMesh && DEPTH_PREPASS_GROUPS.has(o.userData.toonGroup)) list.push(o); });
  for (const mesh of list) {
    const src = mesh.userData.materials ? mesh.userData.materials.standard : mesh.material;
    const mat = new THREE.MeshBasicMaterial({
      name: (src.name || "") + " (Tiefe)", map: src.map || null,
      alphaTest: 0.5, transparent: false, colorWrite: false, depthWrite: true, side: src.side,
      // Tiefe minimal nach hinten versetzt: Sonst verdeckt der Zwilling seine eigene
      // sichtbare Ebene (zwei Shader rechnen die Tiefe nie ganz identisch).
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: DEPTH_PREPASS_OFFSET
    });
    mat.userData.outlineParameters = { visible: false };              // keine Konturlinie
    const twin = mesh.isSkinnedMesh ? new THREE.SkinnedMesh(mesh.geometry, mat) : new THREE.Mesh(mesh.geometry, mat);
    if (mesh.isSkinnedMesh) twin.bind(mesh.skeleton, mesh.bindMatrix);
    twin.morphTargetInfluences = mesh.morphTargetInfluences;          // gleiche Shape Keys (selbes Array)
    twin.morphTargetDictionary = mesh.morphTargetDictionary;
    twin.position.copy(mesh.position);
    twin.quaternion.copy(mesh.quaternion);
    twin.scale.copy(mesh.scale);
    twin.frustumCulled = mesh.frustumCulled;
    twin.name = mesh.name + " (Tiefe)";
    twin.visible = renderStyle.eyeDepth;
    mesh.parent.add(twin);
    twin.layers.enable(BLOOM_LAYER);
    depthPrepassMeshes.push(twin);
  }
  console.log("Augen-Tiefenvorlauf: " + depthPrepassMeshes.length + " Ebenen");
}
function applyEyeDepth() {
  for (const m of depthPrepassMeshes) m.visible = renderStyle.eyeDepth;
}

function applyRenderStyle() {
  styledMeshes.forEach(m => {
    m.material = renderStyle.anime ? m.userData.materials.anime : m.userData.materials.standard;
  });
  applyLighting();
}

/* ---- Darstellung speichern (viewer_settings.json über voice.js, zusammen mit der Stimme) ---- */
let updateDisplayPanel = null;
const DISPLAY_KEYS = ["brightness", "glow", "bloom", "maxFps"];
function applyDisplaySettings(v) {
  if (!v || typeof v !== "object" || !v.display) return;
  const d = v.display;
  if (isFinite(d.brightness)) renderStyle.brightness = Math.min(2.5, Math.max(0.2, +d.brightness));
  if (typeof d.glow === "boolean") renderStyle.glow = d.glow;
  if (isFinite(d.bloom)) renderStyle.bloom = Math.min(3, Math.max(0, +d.bloom));
  if (isFinite(d.maxFps)) renderStyle.maxFps = Math.min(240, Math.max(0, Math.round(+d.maxFps)));
  applyLighting();
  if (typeof updateDisplayPanel === "function") updateDisplayPanel();
}
function saveDisplaySettings() {
  const display = {};
  for (const k of DISPLAY_KEYS) display[k] = typeof renderStyle[k] === "number" ? Math.round(renderStyle[k] * 100) / 100 : renderStyle[k];
  if (typeof saveViewerSettings === "function") saveViewerSettings({ display });
}

function applyLighting() {
  if (!window.__lights) return;
  const l = renderStyle.anime ? LIGHTING.anime : LIGHTING.standard;
  // Stimmung im Raum (room.js: Tag/Abend/Nacht, Lampe) färbt und dimmt das Licht auf der Figur
  const r = window.roomLight || { color: 0xffffff, level: 1 };
  for (const light of [window.__lights.ambient, window.__lights.dir]) light.color.set(r.color).convertSRGBToLinear();
  window.__lights.ambient.intensity = l.ambient * renderStyle.brightness * r.level;
  window.__lights.dir.intensity = l.dir * renderStyle.brightness * r.level;
  // Leuchten nur im Dunkeln (GLOW.times) und wenn im Panel an
  const tod = typeof currentDaytime === "function" ? currentDaytime() : "day";
  glowUniform.value = renderStyle.glow && GLOW.times.includes(tod) ? 1 : 0;
}
