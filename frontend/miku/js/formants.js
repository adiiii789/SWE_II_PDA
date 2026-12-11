/* formants.js - Vokal aus dem Klang der Stimme (Formanten), für den Lippensync (face.js)
   Teil des 3D-Assistenten (siehe viewer.html für die Ladereihenfolge).
   Alle Dateien sind klassische Skripte und teilen sich den globalen Bereich. Ohne Abhängigkeiten,
   damit tests/miku/formants_check.js dieselbe Datei unter Node prüfen kann.

   Warum: Der Text sagt, welche Laute kommen, aber nicht genau wann - die Stimme spricht schneller oder
   langsamer, dehnt Silben, und für Japanisch gibt es gar keine Lautregeln. Der Klang sagt es genau:
   Jeder Vokal hat zwei typische Resonanzen im Mund- und Rachenraum (Formanten F1, F2):
     F1 hoch = Mund weit offen (a), F1 tief = eng (i, u);  F2 hoch = Zunge vorn (i, e), F2 tief = gerundet (o, u)
   So wird's gemacht (pro Bild, aus dem Spektrum des AnalyserNode in voice.js):
     1. Leistungsspektrum bis FORMANTS.maxHz, mit Anhebung der Höhen (wie ein Vorverzerrungsfilter)
     2. daraus die Autokorrelation (Wiener-Chintschin: Kosinus-Summe über das Spektrum) - kein
        Heruntertakten, also kein Aliasing
     3. Levinson-Durbin -> LPC-Filter; seine Hüllkurve glättet die einzelnen Obertöne weg
     4. die ersten Gipfel der Hüllkurve = F1 und F2
     5. Abstand (logarithmisch) zu den Formanten jedes Vokals -> weiche Gewichte für a/e/i/o/u
   Zischlaute (s, z, sch, f) haben ihre Energie über 4 kHz und keine Formanten: Die meldet
   "sibilance"; face.js zeigt dann die Zähne. */

const FORMANTS = {
  enabled: true,           // aus: Mundform nur aus dem Text (wie früher), Öffnung weiter aus der Lautstärke
  mix: 0.8,                // so viel bestimmt der Klang die Mundform, wenn er eindeutig ist (Rest: Text)
  maxHz: 5500,             // analysiertes Band (Hz)
  order: 12,               // Ordnung des LPC-Filters (2 je Formant + Reserve)
  preEmphasis: 0.9,        // Anhebung der Höhen vor der Analyse (wie 1 - 0.9 z^-1)
  // Formanten (Hz) F1, F2 der Vokale einer erwachsenen Frauenstimme - der Ausgangspunkt. Andere Stimmen
  // (Miku liegt ~20-25 % höher, Männer tiefer) gleicht die Sprecher-Anpassung aus (adapt, unten).
  // Live nachsehen beim Sprechen: voiceVowelInfo() in der Konsole.
  vowels: { A: [860, 1450], E: [470, 2250], I: [330, 2700], O: [520, 950], U: [350, 780] },
  // Sprecher-Anpassung: Die Analyse merkt sich die mittlere Lage (log) von F1 und F2 der gerade sprechenden
  // Stimme und verschiebt die Vokale entsprechend - nach ein, zwei Sätzen passt sie zu jeder Stimme.
  adapt: { rate: 0.015, max: 0.3 },   // Anteil je Bild (bei ~60 Bildern/s: ~1 s Sprechen), höchstens ±0,3 Oktaven
  weightF2: 0.6,           // F2 zählt etwas weniger als F1 (schwankt stärker von Sprecher zu Sprecher)
  spread: 0.30,            // Breite der Zuordnung (Oktaven) - größer = weichere Übergänge zwischen Vokalen
  sibilantFrom: 4000,      // Zischlaut: Anteil der Energie oberhalb dieser Frequenz ...
  sibilant: 0.45           // ... ab dem es als Zischlaut zählt (0..1)
};

const VOWEL_KEYS = ["A", "E", "I", "O", "U"];

/* Sprecher-Anpassung (Oktaven, log2): wie weit F1/F2 der aktuellen Stimme über den Referenzen liegen.
   Mitte der Referenzen = Mittel der log-Formanten der fünf Vokale. */
const formantSpeaker = { f1: 0, f2: 0, frames: 0 };
function resetFormantSpeaker() { formantSpeaker.f1 = 0; formantSpeaker.f2 = 0; formantSpeaker.frames = 0; }
function formantCenter(i) {
  let sum = 0;
  for (const k of VOWEL_KEYS) sum += Math.log2(FORMANTS.vowels[k][i]);
  return sum / VOWEL_KEYS.length;
}

/** Lösung der Normalgleichungen (Levinson-Durbin): r[0..p] -> a[1..p] mit A(z) = 1 + Σ a_j z^-j.
    Gibt null zurück, wenn r[0] = 0 (Stille). */
function lpcFromAutocorrelation(r, p) {
  if (!(r[0] > 0)) return null;
  const a = new Float64Array(p + 1), tmp = new Float64Array(p + 1);
  a[0] = 1;
  let err = r[0] * (1 + 1e-9);            // winzige Regularisierung (weißes Rauschen)
  for (let i = 1; i <= p; i++) {
    let acc = r[i];
    for (let j = 1; j < i; j++) acc += a[j] * r[i - j];
    const k = -acc / err;
    tmp.set(a);
    for (let j = 1; j < i; j++) a[j] = tmp[j] + k * tmp[i - j];
    a[i] = k;
    err *= 1 - k * k;
    if (err <= 0) return null;
  }
  return a;
}

/** Hüllkurve 1/|A(e^jw)|² bei der Frequenz f (Hz), w relativ zum Band bis maxHz. */
function lpcEnvelope(a, f, maxHz) {
  const w = Math.PI * f / maxHz;
  let re = 0, im = 0;
  for (let j = 0; j < a.length; j++) { re += a[j] * Math.cos(j * w); im -= a[j] * Math.sin(j * w); }
  return 1 / Math.max(re * re + im * im, 1e-12);
}

/**
 * Spektrum -> Vokal. db: Pegel je Frequenzband in dB (AnalyserNode.getFloatFrequencyData), Band k liegt bei
 * k * sampleRate / (2 * db.length). out (optional) wird wiederverwendet.
 * Ergebnis: { voiced, f1, f2, weights: {A,E,I,O,U} (Summe 1), confidence 0..1, sibilance 0..1 }
 */
function analyzeVoiceSpectrum(db, sampleRate, out) {
  const res = out || { voiced: false, f1: 0, f2: 0, weights: { A: 0, E: 0, I: 0, O: 0, U: 0 }, confidence: 0, sibilance: 0 };
  res.voiced = false; res.f1 = 0; res.f2 = 0; res.confidence = 0;
  for (const k of VOWEL_KEYS) res.weights[k] = 0;
  const n = db.length, binHz = sampleRate / (2 * n), maxHz = Math.min(FORMANTS.maxHz, sampleRate / 2);
  const p = FORMANTS.order, r = new Float64Array(p + 1), pe = FORMANTS.preEmphasis;
  let low = 0, high = 0;
  for (let k = 1; k < n; k++) {
    const f = k * binHz, v = db[k];
    if (!(v > -200)) continue;                 // -Infinity (Stille) und NaN überspringen
    const pow = Math.pow(10, v / 10);
    if (f >= 150 && f < FORMANTS.sibilantFrom) low += pow;
    else if (f >= FORMANTS.sibilantFrom && f < 10000) high += pow;
  }
  res.sibilance = high + low > 0 ? high / (high + low) : 0;
  if (res.sibilance > FORMANTS.sibilant) return res;            // Zischlaut: kein Vokal
  for (let k = 1; k < n; k++) {
    const f = k * binHz, v = db[k];
    if (!(v > -200) || f > maxHz) continue;
    const w = Math.PI * f / maxHz;
    const pw = Math.pow(10, v / 10) * (1 + pe * pe - 2 * pe * Math.cos(w));      // Höhen anheben
    for (let j = 0; j <= p; j++) r[j] += pw * Math.cos(j * w);
  }
  const a = lpcFromAutocorrelation(r, p);
  if (!a) return res;
  // Gipfel der Hüllkurve zwischen 180 Hz und 3,6 kHz (20-Hz-Schritte). Liegen zwei Formanten dicht
  // beieinander (o, u: F1 und F2 nur ~400 Hz auseinander), verschmelzen sie zu einem Gipfel mit "Schulter":
  // Dort flacht der Abfall kurz ab (die Steigung hat ein Maximum, bleibt aber negativ) - zählt auch.
  const peaks = [], le = [];
  for (let f = 160; f <= 4220; f += 20) le.push(lpcEnvelope(a, f, maxHz));
  for (let i = 1; i < le.length - 1; i++) {
    if (le[i] > le[i - 1] && le[i] >= le[i + 1]) { peaks.push({ f: 160 + 20 * i, e: le[i] }); continue; }
    if (i < 3 || i > le.length - 4) continue;
    const s = j => Math.log(le[j + 1] / le[j]);             // Steigung (log) zwischen j und j+1
    const rising = s(i - 1) > 0 && s(i) > 0, falling = s(i - 1) < 0 && s(i) < 0;
    // Schulter: Steigung hat hier ihr Maximum (falling) bzw. Minimum (rising) - knapp an der Null
    // ... und deutlich flacher als zwei Schritte davor und danach (sonst nur ein Wackeln im gleichmäßigen Abfall)
    const flatter = Math.abs(s(i)) < Math.min(Math.abs(s(i - 2)), Math.abs(s(i + 2))) - 0.012;
    if (falling && flatter && s(i - 1) < s(i) && s(i) > s(i + 1) && s(i) > -0.10) peaks.push({ f: 160 + 20 * i, e: le[i], shoulder: true });
    if (rising && flatter && s(i - 1) > s(i) && s(i) < s(i + 1) && s(i) < 0.10) peaks.push({ f: 160 + 20 * i, e: le[i], shoulder: true });
  }
  peaks.sort((p1, p2) => p1.f - p2.f);
  if (!peaks.length) return res;
  // Gipfel genauer: Parabel durch die Nachbarn (log)
  for (const pk of peaks) {
    if (pk.shoulder) continue;
    const l = Math.log(lpcEnvelope(a, pk.f - 20, maxHz)), c = Math.log(pk.e), rr = Math.log(lpcEnvelope(a, pk.f + 20, maxHz));
    const den = l - 2 * c + rr;
    if (den < 0) pk.f += 10 * (l - rr) / den;
  }
  // F1: erster deutlicher Gipfel unter 1,3 kHz (Mikus a liegt bei ~1,1 kHz); F2: der nächste mindestens 200 Hz darüber
  const strongest = Math.max(...peaks.map(pk => pk.e));
  const clear = peaks.filter(pk => pk.e > strongest * 0.02);
  const f1 = clear.find(pk => pk.f >= 200 && pk.f <= 1300);
  if (!f1) return res;
  // F2: lieber ein echter Gipfel; eine Schulter nur, wenn vor dem nächsten Gipfel eine liegt
  const nextPeak = clear.find(pk => !pk.shoulder && pk.f > f1.f + 200 && pk.f <= 4000);
  // Schulter als F2 nur, wenn sie nah bei F1 und kaum leiser ist (o, u) - nicht das Abflachen im Tal vor
  // einem weit entfernten F2 (e, i)
  const shoulder = clear.find(pk => pk.shoulder && pk.f > f1.f + 200 && pk.f < Math.min(2.4 * f1.f, 1700) &&
                                    pk.e > f1.e * 0.06 && pk.f < (nextPeak ? nextPeak.f : Infinity));
  const f2 = shoulder && (!nextPeak || nextPeak.f > 1800) ? shoulder : nextPeak;
  res.f1 = f1.f;
  res.f2 = f2 ? f2.f : 0;
  // Sprecher-Anpassung: mittlere Lage dieser Stimme gegenüber den Referenzen nachführen (nur mit F1 und F2)
  const sp = formantSpeaker, ad = FORMANTS.adapt;
  if (res.f2 && ad && ad.rate > 0) {
    const rate = ad.rate;          // gleichmäßig: Ein langer erster Vokal soll nicht gleich als "Mitte" gelten
    sp.f1 = clamp01s(sp.f1 + (Math.log2(res.f1) - formantCenter(0) - sp.f1) * rate, ad.max);
    sp.f2 = clamp01s(sp.f2 + (Math.log2(res.f2) - formantCenter(1) - sp.f2) * rate, ad.max);
    sp.frames++;
  }
  // Gewichte: Gauß über den logarithmischen Abstand zu jedem (verschobenen) Vokal
  let sum = 0, best = 0;
  const s2 = 2 * FORMANTS.spread * FORMANTS.spread;
  const l1 = Math.log2(res.f1) - sp.f1, l2 = res.f2 ? Math.log2(res.f2) - sp.f2 : 0;
  for (const k of VOWEL_KEYS) {
    const [v1, v2] = FORMANTS.vowels[k];
    let d = (l1 - Math.log2(v1)) ** 2;
    d += res.f2 ? FORMANTS.weightF2 * (l2 - Math.log2(v2)) ** 2 : 0.5 * FORMANTS.weightF2;   // kein F2: unsicher
    const w = Math.exp(-d / s2);
    res.weights[k] = w; sum += w; best = Math.max(best, w);
  }
  if (sum < 1e-6) return res;
  for (const k of VOWEL_KEYS) res.weights[k] /= sum;
  res.confidence = Math.min(1, best * 1.25);                   // nah an einem Vokal = sicher
  res.voiced = true;
  return res;
}

/** Auf ±max begrenzen. */
function clamp01s(v, max) { return Math.max(-max, Math.min(max, v)); }

if (typeof module !== "undefined" && module.exports) {
  module.exports = { FORMANTS, analyzeVoiceSpectrum, lpcFromAutocorrelation, lpcEnvelope, resetFormantSpeaker, formantSpeaker };
}
