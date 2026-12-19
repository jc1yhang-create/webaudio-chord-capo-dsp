/**
 * webaudio-chord-capo-dsp
 *
 * Pure-JavaScript, zero-dependency music DSP, chord recognition, key & beat detection,
 * guitar capo optimization, and standard-tuning (EADGBE) chord fingering library.
 *
 * Designed for browser main thread, Web Workers, and Node.js.
 * Interactive web app: https://aichorddetector.com/
 * License: MIT
 */

(function (rootScope, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    rootScope.WebAudioChordCapoDSP = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PITCH_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const PITCH_NAMES_FLAT  = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

  const FLAT_KEYS = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb']);
  const KEY_MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const KEY_MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

  const QUALITY_INTERVALS = {
    '': [0, 4, 7],
    'm': [0, 3, 7],
    '7': [0, 4, 7, 10],
    'maj7': [0, 4, 7, 11],
    'm7': [0, 3, 7, 10],
    '6': [0, 4, 7, 9],
    'm6': [0, 3, 7, 9],
    'dim': [0, 3, 6],
    'aug': [0, 4, 8],
    'sus4': [0, 5, 7],
    'sus2': [0, 2, 7],
    'dim7': [0, 3, 6, 9],
    'hdim7': [0, 3, 6, 10],
    'minmaj7': [0, 3, 7, 11],
    '5': [0, 7],
  };

  const ALIAS_TO_INTERNAL = {
    'maj': '', 'min': 'm', 'maj7': 'maj7', 'min7': 'm7', '7': '7',
    'maj6': '6', 'min6': 'm6', 'dim': 'dim', 'aug': 'aug', 'sus4': 'sus4',
    'sus2': 'sus2', 'dim7': 'dim7', 'hdim7': 'hdim7', 'minmaj7': 'minmaj7',
    '5': '5',
  };

  // ---------- Music Theory Helpers ----------

  function pcOf(name) {
    const m = String(name).trim().match(/^([A-G][#b]?)/);
    if (!m) return 0;
    const map = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    let pc = map[m[1][0]];
    if (m[1][1] === '#') pc += 1;
    if (m[1][1] === 'b') pc -= 1;
    return (pc + 12) % 12;
  }

  function normalizeQuality(q) {
    const s = String(q || '').trim();
    if (s === 'm7b5' || s === 'ø7' || s === 'ø') return 'hdim7';
    if (s === 'm(maj7)' || s === 'mmaj7') return 'minmaj7';
    if (s === 'maj') return '';
    if (s === 'min') return 'm';
    if (ALIAS_TO_INTERNAL[s] !== undefined) return ALIAS_TO_INTERNAL[s];
    return s;
  }

  function parseChordLabel(label) {
    if (!label) return null;
    const s = String(label).trim();
    if (s === 'N' || s === 'X' || s === 'no_chord') return { root: null, quality: '', label: 'N' };
    if (s.includes(':')) {
      const [rootPart, qualPartRaw] = s.split(':');
      return { root: pcOf(rootPart), quality: normalizeQuality(qualPartRaw || 'maj') };
    }
    const m = s.match(/^([A-G][#b]?)(.*)$/);
    if (!m) return null;
    return { root: pcOf(m[1]), quality: normalizeQuality(m[2]) };
  }

  function isFlatKeyName(keyName) {
    const root = String(keyName || '').split(' ')[0];
    return FLAT_KEYS.has(root);
  }

  function spellPc(pc, preferFlats = false) {
    return (preferFlats ? PITCH_NAMES_FLAT : PITCH_NAMES_SHARP)[((pc % 12) + 12) % 12];
  }

  function spellShapePc(pc) {
    const table = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
    return table[((pc % 12) + 12) % 12];
  }

  const SHARP_MAJOR_ROOTS = new Set([7, 2, 9, 4, 11, 6]);
  const FLAT_MAJOR_ROOTS  = new Set([5, 10, 3, 8, 1]);

  function prefersFlatsForKey(keyRoot, keyMode = 'major') {
    const relMajor = keyMode === 'minor' ? ((keyRoot + 3) % 12 + 12) % 12 : ((keyRoot % 12) + 12) % 12;
    if (SHARP_MAJOR_ROOTS.has(relMajor)) return false;
    if (FLAT_MAJOR_ROOTS.has(relMajor)) return true;
    return null;
  }

  function spellPcForKey(pc, keyRoot, keyMode = 'major') {
    const flats = prefersFlatsForKey(keyRoot, keyMode);
    if (flats === null) return spellShapePc(pc);
    return spellPc(pc, flats);
  }

  function formatQuality(quality = '') {
    const q = String(quality || '');
    if (q === 'hdim7') return 'm7b5';
    if (q === 'minmaj7') return 'm(maj7)';
    return q;
  }

  function chordSymbol(root, quality = '', preferFlats = false) {
    if (root === null || root === undefined) return 'N';
    return spellPc(root, preferFlats) + formatQuality(quality);
  }

  function transposeRoot(root, semitones) {
    return ((root + semitones) % 12 + 12) % 12;
  }

  function getChordNotes(root, quality = '', preferFlats = false) {
    const q = normalizeQuality(quality);
    const intervals = QUALITY_INTERVALS[q] || QUALITY_INTERVALS[''];
    return intervals.map((iv) => spellPc((root + iv) % 12, preferFlats));
  }

  // ---------- Core DSP Utilities ----------

  function toMono(channels, length) {
    const out = new Float32Array(length);
    const n = channels.length;
    for (let c = 0; c < n; c++) {
      const ch = channels[c];
      for (let i = 0; i < length; i++) out[i] += ch[i] || 0;
    }
    for (let i = 0; i < length; i++) out[i] /= n;
    return out;
  }

  function resampleLinear(pcm, srcRate, dstRate) {
    if (srcRate === dstRate) return pcm;
    const ratio = dstRate / srcRate;
    const n = Math.max(1, Math.floor(pcm.length * ratio));
    const out = new Float32Array(n);
    const maxI = pcm.length - 1;
    for (let i = 0; i < n; i++) {
      const x = i / ratio;
      const i0 = Math.floor(x);
      const f = x - i0;
      const a = pcm[Math.min(i0, maxI)] || 0;
      const b = pcm[Math.min(i0 + 1, maxI)] || 0;
      out[i] = a * (1 - f) + b * f;
    }
    return out;
  }

  // In-place radix-2 Cooley-Tukey FFT
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len;
      const wr = Math.cos(ang), wi = Math.sin(ang);
      const half = len >> 1;
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let j = 0; j < half; j++) {
          const ur = re[i + j], ui = im[i + j];
          const xr = re[i + j + half], xi = im[i + j + half];
          const vr = xr * cr - xi * ci;
          const vi = xr * ci + xi * cr;
          re[i + j] = ur + vr; im[i + j] = ui + vi;
          re[i + j + half] = ur - vr; im[i + j + half] = ui - vi;
          const ncr = cr * wr - ci * wi;
          ci = cr * wi + ci * wr;
          cr = ncr;
        }
      }
    }
  }

  // ---------- Chroma / STFT Feature Extraction ----------

  function extractChromaFrames(pcm22050, opts = {}) {
    const sr = 22050;
    const nFft = opts.nFft || 4096;
    const hop = opts.hop || 1024;
    const frameDur = hop / sr;
    const nBins = nFft / 2;
    const pad = nFft / 2;
    const len = pcm22050.length;
    const padded = new Float32Array(len + 2 * pad);
    for (let i = 0; i < pad; i++) {
      padded[i] = pcm22050[Math.min(len - 1, pad - i)] || 0;
      padded[padded.length - 1 - i] = pcm22050[Math.max(0, len - 1 - pad + i)] || 0;
    }
    padded.set(pcm22050, pad);
    const nFrames = Math.max(1, Math.floor((padded.length - nFft) / hop) + 1);
    const window = new Float32Array(nFft);
    for (let i = 0; i < nFft; i++) window[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / nFft);

    const binPc = new Int8Array(nBins + 1).fill(-1);
    const binWeight = new Float32Array(nBins + 1);
    for (let k = 1; k <= nBins; k++) {
      const f = k * sr / nFft;
      if (f < 62 || f > 2400) continue;
      const midi = Math.round(69 + 12 * Math.log2(f / 440));
      const midiF = 69 + 12 * Math.log2(f / 440);
      const cents = Math.abs(midiF - midi) * 100;
      if (cents > 38) continue;
      binPc[k] = ((midi % 12) + 12) % 12;
      binWeight[k] = Math.exp(-(cents * cents) / (2 * 22 * 22));
    }

    const chromaRaw = new Float32Array(nFrames * 12);
    const chromaBass = new Float32Array(nFrames * 12);
    const onset = new Float32Array(nFrames);
    const magPrev = new Float32Array(nBins + 1);
    const re = new Float32Array(nFft);
    const im = new Float32Array(nFft);

    for (let t = 0; t < nFrames; t++) {
      const off = t * hop;
      for (let i = 0; i < nFft; i++) { re[i] = padded[off + i] * window[i]; im[i] = 0; }
      fft(re, im);
      let flux = 0;
      const cBase = t * 12;
      for (let k = 1; k <= nBins; k++) {
        const m = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
        const d = m - magPrev[k];
        if (d > 0) flux += d;
        const pc = binPc[k];
        if (pc >= 0) {
          const w = m * binWeight[k];
          chromaRaw[cBase + pc] += w;
          const f = k * sr / nFft;
          if (f < 145) chromaBass[cBase + pc] += w * 1.5;
        }
        magPrev[k] = m;
      }
      onset[t] = flux;
      let norm = 0, bnorm = 0;
      for (let p = 0; p < 12; p++) { norm += chromaRaw[cBase + p] ** 2; bnorm += chromaBass[cBase + p] ** 2; }
      norm = Math.sqrt(norm) || 1; bnorm = Math.sqrt(bnorm) || 1;
      for (let p = 0; p < 12; p++) { chromaRaw[cBase + p] /= norm; chromaBass[cBase + p] /= bnorm; }
    }

    const onsetProc = new Float32Array(nFrames);
    const win = 8;
    for (let t = 0; t < nFrames; t++) {
      let mean = 0, c = 0;
      for (let j = Math.max(0, t - win); j <= Math.min(nFrames - 1, t + win); j++) { mean += onset[j]; c++; }
      mean /= c || 1;
      onsetProc[t] = Math.max(0, onset[t] - mean * 0.9);
    }
    let omax = 0;
    for (let t = 0; t < nFrames; t++) omax = Math.max(omax, onsetProc[t]);
    if (omax > 0) for (let t = 0; t < nFrames; t++) onsetProc[t] /= omax;

    return { nFrames, hop, sr, frameDur, chroma: chromaRaw, chromaBass, onset: onsetProc, duration: len / sr };
  }

  // ---------- Template + Viterbi Chord Recognition ----------

  function recognizeChordsFromChroma(feat, opts = {}) {
    const { nFrames, chroma, chromaBass, frameDur } = feat;
    const qualities = [
      { q: '', w: 1.0, iv: [0, 4, 7] },
      { q: 'm', w: 1.0, iv: [0, 3, 7] },
      { q: '7', w: 0.74, iv: [0, 4, 7, 10] },
      { q: 'm7', w: 0.72, iv: [0, 3, 7, 10] },
      { q: 'maj7', w: 0.72, iv: [0, 4, 7, 11] },
      { q: 'sus4', w: 0.6, iv: [0, 5, 7] },
      { q: 'sus2', w: 0.55, iv: [0, 2, 7] },
      { q: 'dim', w: 0.45, iv: [0, 3, 6] },
    ];
    const templates = [];
    for (let r = 0; r < 12; r++) {
      for (const qd of qualities) {
        const v = new Float32Array(12);
        for (const iv of qd.iv) v[(r + iv) % 12] = 1;
        v[r] *= 1.15;
        let norm = 0;
        for (let i = 0; i < 12; i++) norm += v[i] * v[i];
        norm = Math.sqrt(norm);
        for (let i = 0; i < 12; i++) v[i] /= norm;
        templates.push({ root: r, q: qd.q, qualityWeight: qd.w, vec: v });
      }
    }
    const T = templates.length;
    const N = nFrames;
    const scores = new Float32Array(N * T);
    for (let t = 0; t < N; t++) {
      const cBase = t * 12;
      const ctx = new Float32Array(12);
      for (let dt = -1; dt <= 1; dt++) {
        const tt = Math.min(N - 1, Math.max(0, t + dt));
        const w = dt === 0 ? 1 : 0.5;
        for (let p = 0; p < 12; p++) ctx[p] += chroma[tt * 12 + p] * w;
      }
      let cn = 0;
      for (let p = 0; p < 12; p++) cn += ctx[p] * ctx[p];
      cn = Math.sqrt(cn) || 1;
      for (let p = 0; p < 12; p++) ctx[p] /= cn;

      let bc = 0;
      for (let p = 0; p < 12; p++) bc += chromaBass[cBase + p];
      let bassPc = -1, bassMax = 0;
      if (bc > 0.05) {
        for (let p = 0; p < 12; p++) {
          if (chromaBass[cBase + p] > bassMax) { bassMax = chromaBass[cBase + p]; bassPc = p; }
        }
      }

      for (let k = 0; k < T; k++) {
        const tp = templates[k];
        let dot = 0;
        for (let p = 0; p < 12; p++) dot += ctx[p] * tp.vec[p];
        let s = dot * tp.qualityWeight;
        if (bassPc === tp.root) s += 0.06;
        else if (bassPc >= 0) {
          const isFifth = (tp.root + 7) % 12 === bassPc;
          const isThird = tp.q === 'm' || tp.q === 'm7' || tp.q === 'dim'
            ? (tp.root + 3) % 12 === bassPc
            : (tp.root + 4) % 12 === bassPc;
          if (isFifth || isThird) s += 0.015;
        }
        scores[t * T + k] = s;
      }
    }

    const switchPenalty = opts.switchPenalty ?? 0.055;
    const dpPrev = new Float32Array(T);
    const dpCur = new Float32Array(T);
    const back = new Int16Array(N * T);
    const selfBonus = 0.035;
    for (let k = 0; k < T; k++) dpPrev[k] = scores[k];
    for (let t = 1; t < N; t++) {
      let top1 = -1e9, top2 = -1e9, idx1 = 0;
      for (let k = 0; k < T; k++) {
        const v = dpPrev[k];
        if (v > top1) { top2 = top1; top1 = v; idx1 = k; }
        else if (v > top2) top2 = v;
      }
      for (let k = 0; k < T; k++) {
        const bestOtherVal = idx1 === k ? top2 : top1;
        const bestOtherIdx = idx1 === k ? -1 : idx1;
        const stayVal = dpPrev[k] + selfBonus;
        if (stayVal >= bestOtherVal - switchPenalty) {
          dpCur[k] = scores[t * T + k] + stayVal;
          back[t * T + k] = k;
        } else {
          dpCur[k] = scores[t * T + k] + bestOtherVal - switchPenalty;
          back[t * T + k] = bestOtherIdx < 0 ? k : bestOtherIdx;
        }
      }
      dpPrev.set(dpCur);
    }
    let last = 0, bv = -1e9;
    for (let k = 0; k < T; k++) if (dpPrev[k] > bv) { bv = dpPrev[k]; last = k; }
    const path = new Int16Array(N);
    let cur = last;
    for (let t = N - 1; t >= 0; t--) {
      path[t] = cur;
      cur = back[t * T + cur];
    }

    const segs = [];
    let s0 = 0;
    for (let t = 1; t <= N; t++) {
      if (t === N || path[t] !== path[s0]) {
        const tp = templates[path[s0]];
        segs.push({ start: s0 * frameDur, end: t * frameDur, root: tp.root, quality: tp.q });
        s0 = t;
      }
    }
    const minDur = opts.minDuration ?? 0.32;
    const merged = [];
    for (const seg of segs) {
      const dur = seg.end - seg.start;
      const prev = merged[merged.length - 1];
      if (dur < minDur && prev) prev.end = seg.end;
      else if (prev && prev.root === seg.root && prev.quality === seg.quality) prev.end = seg.end;
      else merged.push({ ...seg });
    }
    const finalSegs = [];
    for (const seg of merged) {
      const prev = finalSegs[finalSegs.length - 1];
      if (prev && prev.root === seg.root && prev.quality === seg.quality) prev.end = seg.end;
      else finalSegs.push(seg);
    }
    return finalSegs;
  }

  // ---------- Key & Tempo Detection ----------

  function detectKeyFromChords(chords, chromaAverage = null) {
    const durByPc = new Float32Array(12);
    const qualityByPc = new Array(12).fill(null).map(() => ({ maj: 0, min: 0, other: 0, total: 0 }));
    let first = null, last = null;
    for (const c of chords) {
      if (c.root === null || c.root === undefined) continue;
      const d = Math.max(0.01, c.end - c.start);
      durByPc[c.root] += d;
      const q = c.quality || '';
      const isMin = q.startsWith('m') && q !== 'maj7';
      if (isMin) qualityByPc[c.root].min += d;
      else if (q === '' || q === 'maj7' || q === '7' || q === '6' || q === 'sus4' || q === 'sus2') qualityByPc[c.root].maj += d;
      else qualityByPc[c.root].other += d;
      qualityByPc[c.root].total += d;
      if (!first) first = c;
      last = c;
    }
    const total = durByPc.reduce((a, b) => a + b, 0) || 1;
    const majorDegrees = { 0: 'maj', 2: 'min', 4: 'min', 5: 'maj', 7: 'maj', 9: 'min', 11: 'dim' };
    const minorDegrees = { 0: 'min', 2: 'dim', 3: 'maj', 5: 'min', 7: 'min', 8: 'maj', 10: 'maj' };
    let best = null;
    for (let root = 0; root < 12; root++) {
      for (const mode of ['major', 'minor']) {
        const degrees = mode === 'major' ? majorDegrees : minorDegrees;
        let score = 0;
        for (let pc = 0; pc < 12; pc++) {
          const rel = (pc - root + 12) % 12;
          const exp = degrees[rel];
          if (!exp) continue;
          const qd = qualityByPc[pc];
          if (exp === 'maj') score += qd.maj * 1.25 + qd.min * 0.15;
          else if (exp === 'min') score += qd.min * 1.25 + qd.maj * 0.15;
          else score += (qd.maj + qd.min) * 0.5;
        }
        score /= total;
        score += (durByPc[root] / total) * 0.35;
        if (first && first.root === root) score += 0.12;
        if (last && last.root === root) score += 0.12;
        if (chromaAverage) {
          const prof = mode === 'major' ? KEY_MAJOR_PROFILE : KEY_MINOR_PROFILE;
          let dot = 0, n1 = 0, n2 = 0;
          for (let i = 0; i < 12; i++) {
            const cv = chromaAverage[(i - root + 12) % 12] || 0;
            dot += cv * prof[i];
            n1 += cv * cv; n2 += prof[i] * prof[i];
          }
          const corr = dot / (Math.sqrt(n1 * n2) || 1);
          score += corr * 0.18;
        }
        if (!best || score > best.score) best = { root, mode, score };
      }
    }
    const flatPreferredPcs = new Set([1, 3, 5, 8, 10]);
    const sharpKeys = new Set(['G', 'D', 'A', 'E', 'B', 'F#']);
    const keyRootSharp = spellPc(best.root, false);
    const keyRootFlat = spellPc(best.root, true);
    let useFlats;
    if (sharpKeys.has(keyRootSharp)) useFlats = false;
    else if (FLAT_KEYS.has(keyRootFlat)) useFlats = true;
    else useFlats = flatPreferredPcs.has(best.root);
    return {
      root: best.root,
      mode: best.mode,
      label: `${spellPc(best.root, useFlats)} ${best.mode}`,
      tonic: spellPc(best.root, useFlats),
      preferFlats: useFlats,
      score: best.score,
    };
  }

  function detectBeatsFromOnset(feat, opts = {}) {
    const { onset, frameDur, nFrames } = feat;
    const frameRate = 1 / frameDur;
    const minBpm = opts.minBpm ?? 58;
    const maxBpm = opts.maxBpm ?? 185;
    const minLag = Math.max(2, Math.floor(60 / maxBpm * frameRate));
    const maxLag = Math.min(nFrames - 2, Math.ceil(60 / minBpm * frameRate));

    let bestLag = minLag, bestScore = -1e9;
    const ac = new Float32Array(maxLag + 2);
    for (let lag = minLag; lag <= maxLag; lag++) {
      let sum = 0;
      for (let t = lag; t < nFrames; t++) sum += onset[t] * onset[t - lag];
      sum /= (nFrames - lag) || 1;
      ac[lag] = sum;
      const l2 = lag * 2, l3 = Math.round(lag * 3), l4 = lag * 4;
      let comb = sum;
      if (l2 <= maxLag) comb += ac[l2] * 0.5;
      if (l3 <= maxLag) comb += ac[l3] * 0.25;
      if (l4 <= maxLag) comb += ac[l4] * 0.25;
      const bpm = 60 / (lag * frameDur);
      const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 108) / 0.85, 2));
      const score = comb * prior;
      if (score > bestScore) { bestScore = score; bestLag = lag; }
    }
    let bpmGuess = 60 / (bestLag * frameDur);
    while (bpmGuess < 70) bpmGuess *= 2;
    while (bpmGuess > 165) bpmGuess /= 2;
    const period = 60 / bpmGuess / frameDur;

    const tightness = opts.tightness ?? 90;
    const score = new Float32Array(nFrames);
    const back = new Int32Array(nFrames).fill(-1);
    const minStep = Math.max(2, Math.floor(period * 0.55));
    const maxStep = Math.ceil(period * 1.8);
    for (let t = 0; t < nFrames; t++) {
      let best = onset[t];
      let bestIdx = -1;
      for (let step = minStep; step <= maxStep; step++) {
        const prev = t - step;
        if (prev < 0) break;
        const penalty = -tightness * Math.pow(Math.log(step / period), 2);
        const v = score[prev] + penalty;
        if (v > best) { best = v; bestIdx = prev; }
      }
      score[t] = onset[t] + best;
      back[t] = bestIdx;
    }
    let endIdx = nFrames - 1, endVal = -1e9;
    for (let t = Math.max(0, nFrames - Math.ceil(period * 1.5)); t < nFrames; t++) {
      if (score[t] > endVal) { endVal = score[t]; endIdx = t; }
    }
    const beatFrames = [];
    for (let t = endIdx; t >= 0; t = back[t]) {
      beatFrames.push(t);
      if (back[t] < 0) break;
    }
    beatFrames.reverse();
    const beats = beatFrames.map((t) => {
      let best = t, bv = onset[t] || 0;
      for (let d = -2; d <= 2; d++) {
        const tt = t + d;
        if (tt >= 0 && tt < nFrames && onset[tt] > bv) { bv = onset[tt]; best = tt; }
      }
      return +(best * frameDur).toFixed(3);
    }).filter((t, i, arr) => i === 0 || t - arr[i - 1] > 0.12);

    let refinedBpm = bpmGuess;
    if (beats.length >= 4) {
      const n = beats.length;
      let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
      for (let i = 0; i < n; i++) { sumX += i; sumY += beats[i]; sumXY += i * beats[i]; sumXX += i * i; }
      const denom = n * sumXX - sumX * sumX;
      const slope = denom ? (n * sumXY - sumX * sumY) / denom : 0;
      if (slope > 0.2 && slope < 1.8) {
        refinedBpm = 60 / slope;
        while (refinedBpm < 65) refinedBpm *= 2;
        while (refinedBpm > 175) refinedBpm /= 2;
      }
    }
    const downbeats = [];
    if (beats.length >= 4) {
      let bestPhase = 0, bestVal = -1;
      for (let p = 0; p < 4; p++) {
        let s = 0;
        for (let i = p; i < beats.length; i += 4) {
          const fi = Math.min(nFrames - 1, Math.round(beats[i] / frameDur));
          s += onset[fi] || 0;
        }
        if (s > bestVal) { bestVal = s; bestPhase = p; }
      }
      for (let i = bestPhase; i < beats.length; i += 4) downbeats.push(beats[i]);
    }
    return {
      bpm: Math.round(refinedBpm * 10) / 10,
      beats,
      downbeats,
      beatInterval: refinedBpm > 0 ? 60 / refinedBpm : 0.5,
    };
  }

  function snapChordsToBeats(chords, beats, tolerance = 0.18) {
    if (!beats || beats.length < 3) return chords;
    const snapped = chords.map((c) => ({ ...c }));
    for (let i = 1; i < snapped.length; i++) {
      const boundary = snapped[i].start;
      let nearest = null, nd = tolerance + 1;
      for (const b of beats) {
        const d = Math.abs(b - boundary);
        if (d < nd) { nd = d; nearest = b; }
      }
      if (nearest !== null && nd <= tolerance) {
        snapped[i - 1].end = nearest;
        snapped[i].start = nearest;
      }
    }
    return snapped.filter((c) => c.end - c.start > 0.08);
  }

  function normalizeQualities(chords) {
    const present = new Map();
    for (const c of chords) {
      if (c.root === null || c.root === undefined) continue;
      if (!present.has(c.root)) present.set(c.root, new Set());
      present.get(c.root).add(c.quality || '');
    }
    return chords.map((c) => {
      if (c.root === null || c.root === undefined) return c;
      const set = present.get(c.root);
      let q = c.quality || '';
      if (set.has('') && ['7', 'maj7', '6'].includes(q)) q = '';
      else if (set.has('m') && ['m7', 'm6', 'minmaj7'].includes(q)) q = 'm';
      return { ...c, quality: q };
    });
  }

  function qualityFamily(q) {
    const s = q || '';
    if (s === 'm' || s === 'm7' || s === 'm6' || s === 'minmaj7') return 'min';
    if (s === '7') return 'dom7';
    if (s === 'sus4' || s === 'sus2') return s;
    if (s === 'dim' || s === 'dim7' || s === 'hdim7') return 'dim';
    if (s === 'aug') return 'aug';
    return 'maj';
  }

  function mergeSameRoot(chords, minKeep = 0.35) {
    if (!chords || !chords.length) return [];
    const groups = [];
    for (const c of chords) {
      if (c.root === null || c.root === undefined) continue;
      const prev = groups[groups.length - 1];
      const sameExact = prev && prev.root === c.root && (prev.quality || '') === (c.quality || '');
      const sameFamily = prev && prev.root === c.root && qualityFamily(prev.quality) === qualityFamily(c.quality);
      if (sameExact || (sameFamily && ((c.end - c.start) < 0.75 || (prev.end - prev.start) < 0.75))) {
        prev.end = c.end;
        const d = c.end - c.start;
        prev._best = prev._best || { q: prev.quality, d: prev.end - prev.start };
        if (d > prev._best.d) prev._best = { q: c.quality, d };
      } else {
        groups.push({ ...c, _best: { q: c.quality, d: c.end - c.start } });
      }
    }
    const out = groups.map((g) => {
      const { _best, ...rest } = g;
      return { ...rest, quality: _best.q };
    }).filter((c) => c.end - c.start >= minKeep);
    for (let i = 0; i < out.length; i++) {
      if (i === 0) out[i].start = 0;
      else out[i].start = out[i - 1].end;
    }
    return out;
  }

  // ---------- Guitar Capo Optimizer ----------

  const MAJOR_COST = { 0: 0, 2: 0, 4: 0, 7: 0, 9: 0, 5: 0.55, 10: 2.4, 11: 2.5, 3: 2.5, 8: 2.7, 1: 2.8, 6: 3.0 };
  const MINOR_COST = { 9: 0, 4: 0, 2: 0, 11: 1.6, 6: 2.2, 5: 2.3, 0: 2.4, 7: 2.4, 10: 2.5, 3: 2.8, 8: 2.8, 1: 2.8 };
  const OPEN_SEVENTH = new Set([0, 2, 4, 7, 9]);

  function shapeDifficulty(root, quality = '') {
    const q = normalizeQuality(quality);
    const isMinor = q === 'm' || q === 'm7' || q === 'm6' || q === 'minmaj7';
    let base = isMinor ? (MINOR_COST[root] ?? 2.6) : (MAJOR_COST[root] ?? 2.8);
    if (q === '7') base += OPEN_SEVENTH.has(root) ? 0.25 : 0.35;
    else if (q === 'm7') base += OPEN_SEVENTH.has(root) ? 0.3 : 0.4;
    else if (q === 'maj7') base += 0.45;
    else if (q === '6' || q === 'm6') base += 0.55;
    else if (q === 'sus4' || q === 'sus2') base += 0.3;
    else if (q === 'dim' || q === 'aug' || q === 'dim7' || q === 'hdim7' || q === 'minmaj7') base += 1.2;
    return base;
  }

  function recommendCapo(chords, maxCapo = 9) {
    const weights = new Map();
    for (const raw of chords) {
      const c = typeof raw === 'string' ? parseChordLabel(raw) : raw;
      if (!c || c.root === null || c.root === undefined) continue;
      const dur = (typeof c.end === 'number' && typeof c.start === 'number') ? Math.max(0.05, c.end - c.start) : 1;
      const key = `${c.root}:${normalizeQuality(c.quality || '')}`;
      weights.set(key, (weights.get(key) || 0) + dur);
    }
    if (!weights.size) return { capo: 0, alternatives: [], shapes: [], score: 0 };
    const totalWeight = [...weights.values()].reduce((a, b) => a + b, 0);
    const results = [];
    for (let capo = 0; capo <= maxCapo; capo++) {
      let cost = 0;
      const shapes = [];
      for (const [key, w] of weights) {
        const [rootStr, q] = key.split(':');
        const root = parseInt(rootStr, 10);
        const shapeRoot = transposeRoot(root, -capo);
        const diff = shapeDifficulty(shapeRoot, q);
        cost += diff * (w / totalWeight);
        shapes.push({
          sounding: spellShapePc(root) + formatQuality(q),
          shape: spellShapePc(shapeRoot) + formatQuality(q),
          root: shapeRoot,
          quality: q,
          difficulty: +diff.toFixed(2),
        });
      }
      const capoPenalty = capo * 0.10 + (capo > 5 ? (capo - 5) * 0.06 : 0);
      results.push({ capo, cost: +cost.toFixed(3), score: +(cost + capoPenalty).toFixed(3), shapes });
    }
    results.sort((a, b) => a.score - b.score || a.capo - b.capo);
    const best = results[0];
    return {
      capo: best.capo,
      score: best.score,
      shapes: best.shapes,
      alternatives: results.slice(0, 4).map((r) => ({ capo: r.capo, score: r.score, cost: r.cost })),
    };
  }

  // ---------- Standard-Tuning (EADGBE) Guitar Voicings ----------

  const OPEN_VOICINGS = {
    '0:': [-1, 3, 2, 0, 1, 0], '0:maj7': [-1, 3, 2, 0, 0, 0], '0:7': [-1, 3, 2, 3, 1, 0],
    '0:m': [-1, 3, 5, 5, 4, 3], '0:m7': [-1, 3, 5, 3, 4, 3], '0:sus4': [-1, 3, 3, 0, 1, 1],
    '0:sus2': [-1, 3, 0, 0, 1, 3], '0:6': [-1, 3, 2, 2, 1, 0], '0:hdim7': [-1, 3, 4, 3, 4, -1],
    '1:': [-1, 4, 6, 6, 6, 4], '1:m': [-1, 4, 6, 6, 5, 4], '1:7': [-1, 4, 6, 4, 6, 4],
    '1:m7': [-1, 4, 6, 4, 5, 4], '1:maj7': [-1, 4, 6, 5, 6, 4], '1:hdim7': [-1, 4, 5, 4, 5, -1],
    '2:': [-1, -1, 0, 2, 3, 2], '2:m': [-1, -1, 0, 2, 3, 1], '2:7': [-1, -1, 0, 2, 1, 2],
    '2:m7': [-1, -1, 0, 2, 1, 1], '2:maj7': [-1, -1, 0, 2, 2, 2], '2:sus4': [-1, -1, 0, 2, 3, 3],
    '2:sus2': [-1, -1, 0, 2, 3, 0], '2:6': [-1, -1, 0, 2, 0, 2], '2:m6': [-1, -1, 0, 2, 0, 1],
    '2:hdim7': [-1, -1, 0, 1, 1, 1], '2:dim7': [-1, -1, 0, 1, 0, 1],
    '3:': [-1, 6, 8, 8, 8, 6], '3:m': [-1, 6, 8, 8, 7, 6], '3:7': [-1, 6, 8, 6, 8, 6],
    '3:m7': [-1, 6, 8, 6, 7, 6], '3:maj7': [-1, 6, 8, 7, 8, 6], '3:sus4': [-1, 6, 8, 8, 9, 6],
    '3:hdim7': [-1, 6, 7, 6, 7, -1],
    '4:': [0, 2, 2, 1, 0, 0], '4:m': [0, 2, 2, 0, 0, 0], '4:7': [0, 2, 0, 1, 0, 0],
    '4:m7': [0, 2, 0, 0, 0, 0], '4:maj7': [0, 2, 1, 1, 0, 0], '4:sus4': [0, 2, 2, 2, 0, 0],
    '4:sus2': [0, 2, 4, 4, 0, 0], '4:6': [0, 2, 2, 1, 2, 0], '4:m6': [0, 2, 2, 0, 2, 0],
    '4:hdim7': [0, 1, 2, 0, 3, 0],
    '5:': [1, 3, 3, 2, 1, 1], '5:m': [1, 3, 3, 1, 1, 1], '5:7': [1, 3, 1, 2, 1, 1],
    '5:m7': [1, 3, 1, 1, 1, 1], '5:maj7': [-1, -1, 3, 2, 1, 0], '5:sus4': [1, 3, 3, 3, 1, 1],
    '5:hdim7': [1, -1, 1, 1, 0, -1],
    '6:': [2, 4, 4, 3, 2, 2], '6:m': [2, 4, 4, 2, 2, 2], '6:7': [2, 4, 2, 3, 2, 2],
    '6:m7': [2, 4, 2, 2, 2, 2], '6:maj7': [2, -1, 3, 3, 2, -1], '6:sus4': [2, 4, 4, 4, 2, 2],
    '6:hdim7': [2, -1, 2, 2, 1, -1],
    '7:': [3, 2, 0, 0, 0, 3], '7:m': [3, 5, 5, 3, 3, 3], '7:7': [3, 2, 0, 0, 0, 1],
    '7:m7': [3, 5, 3, 3, 3, 3], '7:maj7': [3, 2, 0, 0, 0, 2], '7:sus4': [3, 3, 0, 0, 1, 3],
    '7:sus2': [3, 0, 0, 0, 3, 3], '7:6': [3, 2, 0, 0, 0, 0], '7:hdim7': [3, -1, 3, 3, 2, -1],
    '8:': [4, 6, 6, 5, 4, 4], '8:m': [4, 6, 6, 4, 4, 4], '8:7': [4, 6, 4, 5, 4, 4],
    '8:m7': [4, 6, 4, 4, 4, 4], '8:maj7': [4, -1, 5, 5, 4, -1], '8:sus4': [4, 6, 6, 6, 4, 4],
    '8:hdim7': [4, -1, 4, 4, 3, -1],
    '9:': [-1, 0, 2, 2, 2, 0], '9:m': [-1, 0, 2, 2, 1, 0], '9:7': [-1, 0, 2, 0, 2, 0],
    '9:m7': [-1, 0, 2, 0, 1, 0], '9:maj7': [-1, 0, 2, 1, 2, 0], '9:sus4': [-1, 0, 2, 2, 3, 0],
    '9:sus2': [-1, 0, 2, 2, 0, 0], '9:6': [-1, 0, 2, 2, 2, 2], '9:m6': [-1, 0, 2, 2, 1, 2],
    '9:hdim7': [-1, 0, 1, 0, 1, -1],
    '10:': [-1, 1, 3, 3, 3, 1], '10:m': [-1, 1, 3, 3, 2, 1], '10:7': [-1, 1, 3, 1, 3, 1],
    '10:m7': [-1, 1, 3, 1, 2, 1], '10:maj7': [-1, 1, 3, 2, 3, 1], '10:sus4': [-1, 1, 3, 3, 4, 1],
    '10:hdim7': [-1, 1, 2, 1, 2, -1],
    '11:': [-1, 2, 4, 4, 4, 2], '11:m': [-1, 2, 4, 4, 3, 2], '11:7': [-1, 2, 1, 2, 0, 2],
    '11:m7': [-1, 2, 4, 2, 3, 2], '11:maj7': [-1, 2, 4, 3, 4, 2], '11:sus4': [-1, 2, 4, 4, 5, 2],
    '11:hdim7': [-1, 2, 3, 2, 3, -1],
  };

  const MOVABLE_E = {
    '': [0, 2, 2, 1, 0, 0], 'm': [0, 2, 2, 0, 0, 0], '7': [0, 2, 0, 1, 0, 0],
    'm7': [0, 2, 0, 0, 0, 0], 'maj7': [0, -1, 1, 1, 0, -1], '6': [0, -1, -1, 1, 2, 0],
    'm6': [0, -1, -1, 0, 2, 0], 'sus4': [0, 2, 2, 2, 0, 0], 'sus2': [0, 2, 4, 4, 0, 0],
    '5': [0, 2, 2, -1, -1, -1], 'dim': [0, 1, 2, 0, -1, -1], 'aug': [0, 3, 2, 1, 1, -1],
    'dim7': [0, -1, -1, 0, -1, 0], 'hdim7': [0, -1, 0, 0, -1, -1], 'minmaj7': [0, 2, 1, 0, 0, 0],
  };

  const MOVABLE_A = {
    '': [-1, 0, 2, 2, 2, 0], 'm': [-1, 0, 2, 2, 1, 0], '7': [-1, 0, 2, 0, 2, 0],
    'm7': [-1, 0, 2, 0, 1, 0], 'maj7': [-1, 0, 2, 1, 2, 0], '6': [-1, 0, 2, 2, 2, 2],
    'm6': [-1, 0, 2, 2, 1, 2], 'sus4': [-1, 0, 2, 2, 3, 0], 'sus2': [-1, 0, 2, 2, 0, 0],
    '5': [-1, 0, 2, 2, -1, -1], 'dim': [-1, 0, 1, 2, 1, -1], 'aug': [-1, 0, 3, 2, 2, 1],
    'dim7': [-1, 0, 1, 2, 1, 2], 'hdim7': [-1, 0, 1, 0, 1, -1], 'minmaj7': [-1, 0, 2, 1, 1, 0],
  };

  function computeBaseFret(frets) {
    const pos = frets.filter((f) => f > 0);
    if (!pos.length) return 1;
    const minF = Math.min(...pos);
    const maxF = Math.max(...pos);
    if (maxF <= 5 && (frets.includes(0) || minF <= 2)) return 1;
    return minF;
  }

  function shiftTemplate(template, shift) {
    return template.map((f) => (f < 0 ? -1 : f + shift));
  }

  function detectBarre(frets) {
    const pos = frets.map((f, i) => ({ f, i })).filter((x) => x.f > 0);
    if (pos.length < 4) return null;
    const minFret = Math.min(...pos.map((x) => x.f));
    const atMin = pos.filter((x) => x.f === minFret).map((x) => x.i);
    if (atMin.length < 2) return null;
    const from = Math.min(...atMin);
    const to = Math.max(...atMin);
    if (to - from < 3) return null;
    for (let i = from; i <= to; i++) {
      if (frets[i] < minFret) return null;
    }
    return { fret: minFret, from, to };
  }

  function getFingering(rootOrSymbol, quality = '') {
    let root = rootOrSymbol;
    let q = quality;
    if (typeof rootOrSymbol === 'string') {
      const parsed = parseChordLabel(rootOrSymbol);
      if (!parsed || parsed.root === null) return null;
      root = parsed.root;
      q = parsed.quality;
    }
    const r = ((Number(root) || 0) % 12 + 12) % 12;
    const normQ = normalizeQuality(q);
    const key = `${r}:${normQ}`;

    if (OPEN_VOICINGS[key]) {
      const frets = OPEN_VOICINGS[key];
      return { frets, baseFret: computeBaseFret(frets), barre: detectBarre(frets), source: 'open' };
    }

    const qKey = MOVABLE_A[normQ] ? normQ : (normQ.startsWith('m') && normQ !== 'maj7' ? 'm' : '');
    const eShift = ((r - 4) % 12 + 12) % 12 || 12;
    const aShift = ((r - 9) % 12 + 12) % 12 || 12;
    const preferA = qKey === 'dim7' || qKey === 'hdim7' || qKey === 'dim' || qKey === 'aug' ||
      qKey === '6' || qKey === 'm6' || qKey === 'sus2' || aShift <= eShift;

    let frets;
    if (preferA && MOVABLE_A[qKey]) {
      const s = aShift === 12 ? 0 : aShift;
      frets = shiftTemplate(MOVABLE_A[qKey], s === 0 && (qKey === 'dim7' || qKey === 'dim' || qKey === 'aug') ? 12 : s);
    } else {
      const s = eShift === 12 ? 0 : eShift;
      frets = shiftTemplate(MOVABLE_E[qKey] || MOVABLE_E[''], s);
    }
    return { frets, baseFret: computeBaseFret(frets), barre: detectBarre(frets), source: 'movable' };
  }

  // ---------- End-to-End Pure-JS Audio Pipeline ----------

  function analyzeChroma(pcm, srcRate, opts = {}) {
    const pcm22 = resampleLinear(pcm, srcRate, 22050);
    const feat = extractChromaFrames(pcm22, opts);
    const rawChords = recognizeChordsFromChroma(feat, opts);
    const beatInfo = detectBeatsFromOnset(feat, opts);
    const mergedChords = normalizeQualities(mergeSameRoot(rawChords, 0.3));
    const chords = snapChordsToBeats(mergedChords, beatInfo.beats, opts.snapTolerance ?? 0.18);
    const chromaAvg = new Float32Array(12);
    for (let t = 0; t < feat.nFrames; t++) {
      for (let p = 0; p < 12; p++) chromaAvg[p] += feat.chroma[t * 12 + p];
    }
    for (let p = 0; p < 12; p++) chromaAvg[p] /= feat.nFrames || 1;
    const keyInfo = detectKeyFromChords(chords, chromaAvg);
    const capoInfo = recommendCapo(chords);
    const duration = pcm.length / srcRate;
    return {
      engine: 'chroma',
      duration: +duration.toFixed(3),
      key: keyInfo,
      bpm: beatInfo.bpm,
      beats: beatInfo.beats,
      downbeats: beatInfo.downbeats,
      chords: chords.map((c) => ({
        start: +c.start.toFixed(3),
        end: Math.min(+duration.toFixed(3), +c.end.toFixed(3)),
        root: c.root,
        quality: c.quality,
        symbol: chordSymbol(c.root, c.quality, keyInfo.preferFlats),
      })),
      capo: capoInfo,
    };
  }

  return {
    PITCH_NAMES_SHARP,
    PITCH_NAMES_FLAT,
    QUALITY_INTERVALS,
    OPEN_VOICINGS,
    pcOf,
    normalizeQuality,
    parseChordLabel,
    isFlatKeyName,
    spellPc,
    spellShapePc,
    spellPcForKey,
    formatQuality,
    chordSymbol,
    transposeRoot,
    getChordNotes,
    toMono,
    resampleLinear,
    fft,
    extractChromaFrames,
    recognizeChordsFromChroma,
    detectKeyFromChords,
    detectBeatsFromOnset,
    snapChordsToBeats,
    normalizeQualities,
    mergeSameRoot,
    shapeDifficulty,
    recommendCapo,
    getFingering,
    detectBarre,
    analyzeChroma,
  };
});
