/* main.js - Start: Three.js-Setup, Modell laden, Kamera, Render-Schleife
   Teil des 3D-Assistenten (siehe viewer.html für die Ladereihenfolge).
   Alle Dateien sind klassische Skripte und teilen sich den globalen Bereich. */

/* -------------------------
   Three.js Setup & Loader
   ------------------------- */
function init() {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 1000);
  camera.position.set(0, 0.7, 1.7);

  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    console.log("✅ Renderer erstellt (WebGLRenderer)");
  } catch (e) {
    renderer = new THREE.WebGL1Renderer({ antialias: true, alpha: true });
    console.warn("⚠️ Fallback auf WebGL1Renderer");
  }

  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setClearColor(0x000000, 0);     // transparent: dahinter liegt die Bühne (stage.js)
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  document.body.appendChild(renderer.domElement);
  setupDebugCameraControls();
  applyCameraFraming();                    // Figur links, Board rechts frei
  addGroundShadow();

  window.__lights = {};
  const ambientLight = new THREE.AmbientLight(0xffffff, 1.0);
  scene.add(ambientLight);
  window.__lights.ambient = ambientLight;

  // Hauptlicht hängt an der Kamera (schräg von vorne oben), damit das Gesicht
  // aus jedem Blickwinkel sauber beleuchtet ist - typisch für Anime-Look.
  const directionalLight = new THREE.DirectionalLight(0xffffff, 0.6);
  directionalLight.position.set(1.2, 1.6, 1.0);
  directionalLight.target.position.set(0, 0, -3);
  camera.add(directionalLight);
  camera.add(directionalLight.target);
  window.__lights.dir = directionalLight;
  applyLighting();

  // Konturlinien (Inverted Hull); Parameter kommen pro Material aus TOON_STYLES
  outlineEffect = new THREE.OutlineEffect(renderer, {
    defaultThickness: 0.003,
    defaultColor: [0, 0, 0],
    defaultAlpha: 1.0,
    defaultKeepAlive: true
  });

  const loader = new THREE.GLTFLoader();
  loader.load("./assets/models/miku/model.glb",
    function (gltf) {
      const withoutShapeKeys = new Set();   // Meshes, an denen die Shape Keys nichts bewegen (Namen)
      gltf.scene.traverse((child) => {
        if (child.isMesh) {
          const mat = child.material;
          if (mat && mat.map) {
            mat.map.encoding = THREE.sRGBEncoding;
            mat.map.anisotropy = renderer.capabilities.getMaxAnisotropy();
            mat.map.needsUpdate = true;
          }
          prepareMeshMaterials(child);

          if (child.morphTargetInfluences && child.morphTargetInfluences.length > 0) {
            if (keepShapeKeysIfUsed(child)) morphMeshes.push(child);   // Shape Keys: expressions.js / face.js
            else withoutShapeKeys.add(child.name);
          }
        }
      });
      if (morphMeshes.length) console.log("Shape Keys:", Object.keys(morphMeshes[0].morphTargetDictionary).join(", "),
                                          "- an", morphMeshes.map(m => m.name).join(", "));
      if (withoutShapeKeys.size) console.log("Leere Shape Keys weggelassen (spart Grafikspeicher): " + [...withoutShapeKeys].join(", "));

      // Ohne WebGL 2 kann three.js nur 4 Shape Keys gleichzeitig zeigen, wenn
      // sie auch Normalen verschieben (8 ohne). Die Normalen-Anteile sind für
      // die Mimik kaum sichtbar -> weglassen, damit mehr Shape Keys gleichzeitig wirken.
      if (!renderer.capabilities.isWebGL2) {
        for (const m of morphMeshes) {
          if (m.geometry.morphAttributes.normal) {
            delete m.geometry.morphAttributes.normal;
            console.warn("WebGL 1: Shape-Key-Normalen entfernt (sonst nur 4 Shape Keys gleichzeitig)");
          }
        }
      }
      console.log("Renderer: " + (renderer.capabilities.isWebGL2 ? "WebGL 2" : "WebGL 1"));

      scene.add(gltf.scene);
      addDepthPrepass(gltf.scene);         // Augen-Ebenen verdecken sich korrekt (toon-shader.js)
      applyRenderStyle();
      buildStyleSection(document.getElementById("anim-panel"));
      indexBones(gltf.scene);
      if (typeof setupProps === "function") setupProps(gltf.scene);   // Stuhl, Zeigestock (chair.js)
      document.getElementById("hint").style.display = "none";

      // Eigene Animationen aus Blender (Actions im GLB) - siehe clips.js. Spuren für Shape Keys, die es
      // nicht mehr gibt (keepShapeKeysIfUsed), entfallen - der Mixer müsste sie sonst jedes Bild rechnen.
      const animations = (gltf.animations || []).map(clip => dropShapeKeyTracks(clip, withoutShapeKeys));
      const skipped = setupClips(gltf.scene, animations);
      setupAnimationPanel(skipped);
      playAnimation(IDLE_NAME);   // Standard: Idle aus Blender (clips.js), sonst prozedural
    },
    undefined,
    function (error) {
      console.error("❌ Fehler beim Laden:", error);
      document.getElementById("hint").innerHTML =
        "⚠️ Modell nicht gefunden.<br>Bitte <b>model.glb</b> nach " +
        (PDA_HOST ? "<code>frontend/miku/assets/models/miku/</code> legen (Git LFS: <code>git lfs pull</code>)."
                  : "<code>scripts/_a3d/viewer/models/</code> kopieren und das Plugin neu öffnen.");
    }
  );

  scene.add(camera);

  window.addEventListener("resize", () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    applyCameraFraming();
  });
}

/* -------------------------
   Shape Keys nur dort, wo sie etwas bewegen
   -------------------------
   In Blender ist Miku ein Objekt mit 45 Shape Keys (Mimik). Im glTF wird daraus ein Mesh je Material,
   und JEDES trägt alle 45 - auch Körper, Haare und Kleidung, an denen sie nichts verschieben. three.js
   legt sie trotzdem vollständig auf die Grafikkarte (als Textur und als Vertex-Puffer) und rechnet sie
   bei jeder Mimik für alle Vertices mit: rund 50 MB Grafik- und 50 MB Arbeitsspeicher für Nullen.
   Hier fallen sie beim Laden weg; die Datei (und die .blend) bleiben, wie sie sind. */
const SHAPE_KEY_MIN = { position: 1e-5, normal: 1e-4 };   // kleiner = Rundungsrauschen des Exports

/** true, wenn ein Shape Key des Meshes wirklich etwas verschiebt - sonst werden alle entfernt. */
function keepShapeKeysIfUsed(mesh) {
  const morph = mesh.geometry.morphAttributes;
  for (const key of Object.keys(morph)) {
    const min = SHAPE_KEY_MIN[key];
    if (min === undefined) return true;                    // z. B. Farb-Keys: nicht anfassen
    for (const attr of morph[key]) {
      const a = attr.isInterleavedBufferAttribute ? null : attr.array;
      if (!a) return true;
      for (let i = 0; i < a.length; i++) if (a[i] > min || a[i] < -min) return true;
    }
  }
  mesh.geometry.morphAttributes = {};                       // three.js rechnet ohne Shape Keys
  return false;
}

/** Spuren eines Clips entfernen, die Shape Keys der genannten Meshes animieren (ohne Wirkung). */
function dropShapeKeyTracks(clip, meshNames) {
  if (!meshNames.size) return clip;
  clip.tracks = clip.tracks.filter(t => !(t.name.endsWith(".morphTargetInfluences") &&
                                          meshNames.has(t.name.slice(0, t.name.lastIndexOf(".")))));
  return clip;
}

/* -------------------------
   Animate Loop
   -------------------------
   Bildrate: höchstens renderStyle.maxFps Bilder pro Sekunde (Panel "Darstellung", Standard 60). Ohne
   Grenze zeichnet ein 144-Hz-Monitor 144 Bilder pro Sekunde - mehr als die doppelte Arbeit für Grafikkarte
   und Prozessor, ohne dass sich die Figur sichtbar flüssiger bewegt. Gezeichnet wird jedes n-te Bild des
   Bildschirms, damit der Takt gleichmäßig bleibt: 144 Hz -> 72, 120 Hz -> 60, 165 Hz -> 55, 60 Hz -> 60.
   Die Haarphysik rechnet ohnehin in festen 1/60-s-Schritten (physics.js). */
const __clock = new THREE.Clock();
const frameGate = { last: 0, period: 1000 / 60, count: 0 };

/** Ist in diesem Bild des Bildschirms ein neues fällig? (now = Zeitstempel von requestAnimationFrame) */
function frameDue(now) {
  const d = now - frameGate.last;
  frameGate.last = now;
  if (d > 0 && d < 100) frameGate.period += (d - frameGate.period) * 0.05;   // Bildwiederholrate schätzen
  const fps = renderStyle.maxFps;
  if (!(fps > 0)) return true;
  const every = Math.max(1, Math.floor(1000 / fps / frameGate.period + 0.3));
  if (++frameGate.count < every) return false;
  frameGate.count = 0;
  return true;
}

function animate(now) {
  requestAnimationFrame(animate);
  if (!frameDue(now || performance.now())) return;
  const __dt = Math.min(__clock.getDelta(), 0.1);
  updatePose(__dt);
  if (typeof updateProps === "function") updateProps(__dt);   // Stuhl folgt den Händen, Zeigestock (chair.js)
  updateGroundShadow();
  updateStageFraming(__dt);           // Figur gleitet bei Layoutwechsel an die neue Stelle
  updateRoom(__dt);                   // Wind bei offenem Fenster (room.js)
  updateRoom3d(__dt);                 // 3D-Raum im Hintergrund, falls geladen (room3d.js)

  updateFace(__dt);

  if (renderStyle.anime && renderStyle.outline) outlineEffect.render(scene, camera);
  else renderer.render(scene, camera);
  renderBloom();                      // Lichthof um Leuchtendes (nachts, bloom.js)
}

/* -------------------------
   Start
   ------------------------- */
init();
animate();
