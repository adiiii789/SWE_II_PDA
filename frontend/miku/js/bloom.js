/* bloom.js - Lichthof um leuchtende Teile der Figur (nachts, siehe GLOW in toon-shader.js)
   Teil des 3D-Assistenten (siehe viewer.html für die Ladereihenfolge).
   Alle Dateien sind klassische Skripte und teilen sich den globalen Bereich.

   Ablauf pro Bild (nur wenn das Leuchten gerade an ist):
     1. Die Figur noch einmal in halber Auflösung zeichnen - nur das Leuchtende (uGlowOnly),
        alles andere schwarz. So verdeckt z. B. ein Arm, was hinter ihm leuchtet.
     2. Das Ergebnis in drei immer kleineren Stufen weichzeichnen (je waagerecht + senkrecht):
        kleine Stufe = enger, heller Saum, große Stufe = weiter, schwacher Schein.
     3. Die Stufen auf das fertige Bild addieren (auch neben der Figur, wo das Canvas
        durchsichtig ist - dort leuchtet der Schein über den Raum dahinter).
   Stärke: Panel "Darstellung" -> "🌟 Lichthof" (renderStyle.bloom, 0 = aus). */

const BLOOM = {
  levels: [4, 8, 16],          // Verkleinerung der Stufen gegenüber dem Bild
  weights: [0.9, 0.7, 0.5],    // Anteil jeder Stufe
  intensity: 0.6               // Gesamtstärke bei Regler 1
};

const bloom = { ready: false, w: 0, h: 0, glowRT: null, levels: [], quad: null, cam: null, mats: {} };

const BLOOM_VERT = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;

function bloomSetup() {
  const half = renderer.capabilities.isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const opts = { type: half, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
  bloom.glowRT = new THREE.WebGLRenderTarget(1, 1, Object.assign({}, opts, { depthBuffer: true }));
  bloom.levels = BLOOM.levels.map(() => ({ a: new THREE.WebGLRenderTarget(1, 1, opts), b: new THREE.WebGLRenderTarget(1, 1, opts) }));
  bloom.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  bloom.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  bloom.quad.frustumCulled = false;
  bloom.scene = new THREE.Scene();
  bloom.scene.add(bloom.quad);
  // Verkleinern: 4 Proben (weicher als eine)
  bloom.mats.down = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } },
    vertexShader: BLOOM_VERT,
    fragmentShader: `
      uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
      void main() {
        vec2 o = uTexel * 0.5;
        gl_FragColor = 0.25 * ( texture2D( tSrc, vUv + vec2( -o.x, -o.y ) ) + texture2D( tSrc, vUv + vec2( o.x, -o.y ) )
                              + texture2D( tSrc, vUv + vec2( -o.x, o.y ) ) + texture2D( tSrc, vUv + vec2( o.x, o.y ) ) );
      }`,
    depthTest: false, depthWrite: false
  });
  // Gauß, 9 Proben über lineares Filtern (5 Zugriffe)
  bloom.mats.blur = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } },
    vertexShader: BLOOM_VERT,
    fragmentShader: `
      uniform sampler2D tSrc; uniform vec2 uDir; varying vec2 vUv;
      void main() {
        vec4 s = texture2D( tSrc, vUv ) * 0.227027;
        s += ( texture2D( tSrc, vUv + uDir * 1.384615 ) + texture2D( tSrc, vUv - uDir * 1.384615 ) ) * 0.316216;
        s += ( texture2D( tSrc, vUv + uDir * 3.230769 ) + texture2D( tSrc, vUv - uDir * 3.230769 ) ) * 0.070270;
        gl_FragColor = s;
      }`,
    depthTest: false, depthWrite: false
  });
  // Zusammensetzen: Licht addieren, Alpha des Canvas nicht anfassen
  bloom.mats.add = new THREE.ShaderMaterial({
    uniforms: { t0: { value: null }, t1: { value: null }, t2: { value: null },
                uW: { value: new THREE.Vector3() } },
    vertexShader: BLOOM_VERT,
    fragmentShader: `
      uniform sampler2D t0, t1, t2; uniform vec3 uW; varying vec2 vUv;
      void main() {
        vec3 c = texture2D( t0, vUv ).rgb * uW.x + texture2D( t1, vUv ).rgb * uW.y + texture2D( t2, vUv ).rgb * uW.z;
        gl_FragColor = vec4( c, 0.0 );
        #include <encodings_fragment>
      }`,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    depthTest: false, depthWrite: false, transparent: true
  });
  bloom.ready = true;
}

function bloomResize(w, h) {
  bloom.w = w; bloom.h = h;
  bloom.glowRT.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
  BLOOM.levels.forEach((f, i) => {
    const lw = Math.max(1, Math.round(w / f)), lh = Math.max(1, Math.round(h / f));
    bloom.levels[i].a.setSize(lw, lh); bloom.levels[i].b.setSize(lw, lh);
  });
}

function bloomPass(material, target) {
  bloom.quad.material = material;
  renderer.setRenderTarget(target);
  renderer.render(bloom.scene, bloom.cam);
}

const _bloomSize = new THREE.Vector2();
/** Nach dem normalen Bild (main.js): Lichthof addieren, wenn gerade etwas leuchtet. */
function renderBloom() {
  if (!renderer || !scene || !camera) return;
  if (!renderStyle.anime || renderStyle.bloom <= 0.001 || glowUniform.value <= 0.001) return;
  if (!bloom.ready) bloomSetup();
  renderer.getDrawingBufferSize(_bloomSize);
  if (_bloomSize.x !== bloom.w || _bloomSize.y !== bloom.h) bloomResize(_bloomSize.x, _bloomSize.y);

  const autoClear = renderer.autoClear, mask = camera.layers.mask;
  // 1) Nur das Leuchtende, nur die Figur (BLOOM_LAYER), halbe Auflösung
  glowOnlyUniform.value = 1;
  camera.layers.set(BLOOM_LAYER);
  renderer.setRenderTarget(bloom.glowRT);
  renderer.clear();
  renderer.render(scene, camera);
  camera.layers.mask = mask;
  glowOnlyUniform.value = 0;

  // 2) Stufen: verkleinern, waagerecht + senkrecht weichzeichnen
  let src = bloom.glowRT;
  bloom.levels.forEach(lv => {
    const d = bloom.mats.down.uniforms, b = bloom.mats.blur.uniforms;
    d.tSrc.value = src.texture; d.uTexel.value.set(1 / src.width, 1 / src.height);
    bloomPass(bloom.mats.down, lv.a);
    b.tSrc.value = lv.a.texture; b.uDir.value.set(1 / lv.a.width, 0);
    bloomPass(bloom.mats.blur, lv.b);
    b.tSrc.value = lv.b.texture; b.uDir.value.set(0, 1 / lv.b.height);
    bloomPass(bloom.mats.blur, lv.a);
    src = lv.a;
  });

  // 3) Addieren
  const u = bloom.mats.add.uniforms, k = BLOOM.intensity * renderStyle.bloom;
  u.t0.value = bloom.levels[0].a.texture; u.t1.value = bloom.levels[1].a.texture; u.t2.value = bloom.levels[2].a.texture;
  u.uW.value.set(BLOOM.weights[0] * k, BLOOM.weights[1] * k, BLOOM.weights[2] * k);
  renderer.autoClear = false;
  bloomPass(bloom.mats.add, null);
  renderer.autoClear = autoClear;
}
