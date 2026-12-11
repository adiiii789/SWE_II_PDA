// Prüfstand für frontend/miku/js/formants.js (läuft unter Node, aufgerufen von test_miku.py).
// Erzeugt Vokale nach dem Quelle-Filter-Modell (Obertöne einer Grundfrequenz, geformt von vier
// Formant-Resonatoren), rechnet daraus das Spektrum wie der AnalyserNode im Browser (Blackman-Fenster,
// 1024 Punkte, dB) und gibt aus, was die Analyse erkennt - als JSON auf stdout.
// Die Formanten der Testvokale weichen bewusst von FORMANTS.vowels ab (andere Sprecherin).
"use strict";
const path = require("path");
const { analyzeVoiceSpectrum, resetFormantSpeaker, formantSpeaker } = require(path.join(__dirname, "..", "..", "frontend", "miku", "js", "formants.js"));

const FS = 48000, N = 1024;
let seed = 12345;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

function resonator(F, B, f) {           // Betrag eines Resonators 2. Ordnung bei f
  const w0 = 2 * Math.PI * F, w = 2 * Math.PI * f, b = 2 * Math.PI * B;
  return (w0 * w0) / Math.sqrt((w0 * w0 - w * w) ** 2 + (b * w) ** 2);
}

/** Zeitsignal -> dB-Spektrum wie AnalyserNode.getFloatFrequencyData (ohne zeitliche Glättung). */
function analyserDb(x) {
  const db = new Float32Array(N / 2);
  const win = x.map((v, n) => v * (0.42 - 0.5 * Math.cos(2 * Math.PI * n / N) + 0.08 * Math.cos(4 * Math.PI * n / N)));
  for (let k = 0; k < N / 2; k++) {
    let re = 0, im = 0;
    for (let n = 0; n < N; n++) { const a = 2 * Math.PI * k * n / N; re += win[n] * Math.cos(a); im -= win[n] * Math.sin(a); }
    db[k] = 20 * Math.log10(Math.hypot(re, im) / N + 1e-12);
  }
  return db;
}

function vowel(formants, f0) {
  const bws = [90, 110, 160, 220];
  const x = new Float64Array(N);
  const t0 = rand() * 0.01;
  for (let h = 1; h * f0 < 10000; h++) {
    const f = h * f0;
    let amp = 1 / h;                                   // Quelle + Abstrahlung: etwa -6 dB/Oktave
    formants.forEach((F, i) => { amp *= resonator(F, bws[i], f) ; });
    const ph = rand() * 2 * Math.PI;
    for (let n = 0; n < N; n++) x[n] += amp * Math.cos(2 * Math.PI * f * (n / FS + t0) + ph);
  }
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  for (let n = 0; n < N; n++) x[n] = x[n] / peak * 0.5 + (rand() - 0.5) * 0.002;   // etwas Rauschen
  return analyserDb(Array.from(x));
}

function hiss() {                                      // Zischlaut: Rauschen, Energie über 4 kHz
  const db = new Float32Array(N / 2);
  for (let k = 0; k < N / 2; k++) {
    const f = k * FS / N;
    db[k] = (f > 4000 && f < 11000 ? -40 : -75) + (rand() - 0.5) * 8;
  }
  return db;
}

const VOWELS = {
  A: [800, 1350, 2700, 3700],
  E: [500, 2150, 2900, 3800],
  I: [310, 2600, 3200, 3950],
  O: [550, 1000, 2700, 3700],
  U: [370, 830, 2600, 3700]
};
function main() {
const results = [];
for (const [name, formants] of Object.entries(VOWELS)) {
  for (const f0 of [190, 240, 290]) {
    resetFormantSpeaker();                             // jeder Fall für sich (ohne Sprecher-Anpassung)
    const r = analyzeVoiceSpectrum(vowel(formants, f0), FS);
    const best = Object.entries(r.weights).sort((a, b) => b[1] - a[1])[0];
    results.push({ case: name + "@" + f0, expected: name, got: r.voiced ? best[0] : null, voiced: r.voiced,
                   f1: Math.round(r.f1), f2: Math.round(r.f2), confidence: +r.confidence.toFixed(2),
                   weight: +(best ? best[1] : 0).toFixed(2) });
  }
}
// Hohe Stimme (wie Miku: F1 ~20 %, F2 ~25 % höher, Grundton 300-340 Hz; ab ~380 Hz stößt das Verfahren an Grenzen): erst ein paar Sätze "zuhören"
// (alle Vokale reihum), dann muss jeder Vokal stimmen - die Sprecher-Anpassung verschiebt die Referenzen.
resetFormantSpeaker();
const high = Object.fromEntries(Object.entries(VOWELS).map(([k, f]) => [k, [f[0] * 1.2, f[1] * 1.25, f[2] * 1.15, f[3] * 1.1]]));
const spectra = Object.fromEntries(Object.entries(high).map(([k, f]) => [k, [300, 320, 340].map(f0 => vowel(f, f0))]));
for (let round = 0; round < 40; round++) {
  for (const k of Object.keys(spectra)) for (const db of spectra[k]) analyzeVoiceSpectrum(db, FS);
}
for (const [name, list] of Object.entries(spectra)) {
  const r = analyzeVoiceSpectrum(list[1], FS);
  const best = Object.entries(r.weights).sort((a, b) => b[1] - a[1])[0];
  results.push({ case: name + " hoch", expected: name, got: r.voiced ? best[0] : null, voiced: r.voiced,
                 f1: Math.round(r.f1), f2: Math.round(r.f2), confidence: +r.confidence.toFixed(2),
                 shift: [+formantSpeaker.f1.toFixed(2), +formantSpeaker.f2.toFixed(2)] });
}
resetFormantSpeaker();
const s = analyzeVoiceSpectrum(hiss(), FS);
results.push({ case: "Zischlaut", expected: null, got: s.voiced ? "Vokal" : null, voiced: s.voiced, sibilance: +s.sibilance.toFixed(2) });
const silent = analyzeVoiceSpectrum(new Float32Array(N / 2).fill(-Infinity), FS);
results.push({ case: "Stille", expected: null, got: silent.voiced ? "Vokal" : null, voiced: silent.voiced });
process.stdout.write(JSON.stringify(results));
}
if (require.main === module) main();
else module.exports = { vowel, hiss, analyserDb, VOWELS, FS, N };
