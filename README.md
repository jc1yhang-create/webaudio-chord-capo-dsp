# WebAudio Chord Detection, Key/BPM DSP & Guitar Capo Library (`webaudio-chord-capo-dsp`)

Pure-JavaScript, **zero-dependency** music DSP and guitar theory engine powering browser-side chord recognition, Krumhansl key estimation, beat tracking, optimal guitar capo search, and standard-tuning (`EADGBE`) chord voicings — runs in Web Workers, the browser main thread, or Node.js with zero native addons.

> **Live Web App (Free Local Chord Detection, Key & BPM):** [https://aichorddetector.com/](https://aichorddetector.com/)  
> **Interactive Guitar Chord Finder & Diagrams:** [https://aichorddetector.com/chord-finder](https://aichorddetector.com/chord-finder)  
> **Guitar Capo & Transposition Calculator:** [https://aichorddetector.com/capo-calculator](https://aichorddetector.com/capo-calculator)  
> **Real-Time Browser Guitar Tuner:** [https://aichorddetector.com/guitar-tuner](https://aichorddetector.com/guitar-tuner)  
> **Workflows:** [Suno AI Song Chords](https://aichorddetector.com/suno-chords) · [Worship Chords & Capo](https://aichorddetector.com/worship-chords) · [日本語版 (AIコード検出)](https://aichorddetector.com/ja)

## What's Inside

| Module | Functions | Notes |
|---|---|---|
| **STFT / Chroma DSP** | `fft`, `resampleLinear`, `toMono`, `extractChromaFrames` | In-place radix-2 FFT, 12-bin pitch-class chroma + bass-weighted chroma + spectral-flux onset envelope |
| **Chord & Key Engine** | `recognizeChordsFromChroma`, `detectKeyFromChords`, `detectBeatsFromOnset`, `analyzeChroma` | 96-template Viterbi decoding + Ellis-style DP beat tracker + Krumhansl-Schmuckler major/minor key tie-breaking |
| **Guitar Capo Optimizer** | `recommendCapo`, `shapeDifficulty`, `transposeRoot` | Minimizes barre-chord fatigue weighted by chord duration across frets `0–9` |
| **Voicings & Theory** | `getFingering`, `detectBarre`, `parseChordLabel`, `getChordNotes` | Standard-tuning (`EADGBE`) open shapes + movable E/A-shape fallback across 15 chord qualities |

## Quick Usage (Node.js)

```js
const dsp = require('./index.js');

// 1. Find the easiest guitar capo for a progression in Eb major
const capoPlan = dsp.recommendCapo(['Eb', 'Bb', 'Cm', 'Ab']);
console.log('Best capo fret:', capoPlan.capo);
console.log('Play shapes:', capoPlan.shapes.map((s) => `${s.sounding} -> ${s.shape}`));

// 2. Look up standard-tuning guitar fingering + barre detection
console.log('G fingering:', dsp.getFingering('G'));
console.log('Bm fingering:', dsp.getFingering('Bm'));

// 3. Analyze a synthesized 2-second A-minor triad (A3-C4-E4) in pure JS
const sr = 22050;
const pcm = new Float32Array(sr * 2);
for (let i = 0; i < pcm.length; i++) {
  const t = i / sr;
  pcm[i] = (
    Math.sin(2 * Math.PI * 220.00 * t) +
    Math.sin(2 * Math.PI * 261.63 * t) +
    Math.sin(2 * Math.PI * 329.63 * t)
  ) / 3;
}
const result = dsp.analyzeChroma(pcm, sr);
console.log('Detected:', result.chords[0].symbol, '| Key:', result.key.label);
```

## License

MIT — extracted from the browser-side DSP core of [AI Chord Detector](https://aichorddetector.com/).
