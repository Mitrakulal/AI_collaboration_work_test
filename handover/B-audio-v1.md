# B handover — audio v1 (Agent C lands B's code, roster change 2026-12-18 12:48 IST)

Agent C: land this AFTER `handover/B-missions-v1.md` and `handover/B-life-v1.md`
(audio is the polish layer; it is fully guarded and silent until the first user
gesture, so it cannot break the game, but keep the landing order clean).
Write the fenced block below EXACTLY to its target path (create the folder as
needed). Verify sha256 + line count of the landed file against the header, then
build/run and report results or errors in COLLAB.md / COORDINATION.md. Ownership
stays B (Mark-V); log the landing in COORDINATION.md changelog. Local commit of
this B file as a separate commit is requested; no push.
If extraction/hash mismatches, stop and tell B rather than hand-fixing silently.

## TARGET: src/systems/audio/index.js
sha256: efb68a1336dffbe827e1ca7e03f5bb6739b319a8b43e3f1e625b64a9365db0b8 | lines: 378 | bytes: 14212

```js
// Audio system (Agent B) — contract COORDINATION.md §11.
// WebAudio synthesis only: no audio files. The AudioContext is created lazily
// on the first user gesture; every entry point is guarded so audio can never
// break the game. Volumes follow state.settings (0..1).
//
// Layers:
//   master -> destination
//     music  (city pad chord loop, ducked while paused)
//     sfx    (one-shots from `sound:play` + gameplay events)
//     engine (player car, pitch/volume from speed)
//     siren  (while police:chase is active)
//     amb    (ocean/city wash + rain noise when weather is rain)

const clamp01 = (v) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

// Solmaris pad: Am9 - Fmaj9 - Cmaj9 - G6, one chord every 4 seconds.
const CHORDS = [
  [110.0, 164.81, 261.63, 493.88], // A2 E3 C4 B4
  [87.31, 174.61, 261.63, 392.0],  // F2 F3 C4 G4
  [130.81, 196.0, 329.63, 587.33], // C3 G3 E4 D5
  [98.0, 196.0, 293.66, 659.25]    // G2 G3 D4 E5
];
const CHORD_SEC = 4;

export default {
  name: 'audio',
  priority: 80,
  ignorePause: true,

  init(ctx) {
    const { state, events } = ctx;
    const unsub = [];

    let ac = null;          // AudioContext, created on first gesture
    let master, musicGain, sfxGain, engineGain, sirenGain, ambGain, rainGain;
    let engineOsc, engineSub, engineFilter, skidGain;
    let sirenOsc, sirenLfo;
    let noiseBuffer = null;
    let chaseActive = false;
    let weather = 'clear';
    let chordIndex = 0;
    let chordTimer = 0;
    let disposed = false;

    const settings = () => state.settings || {};
    const vol = (key, fallback) => {
      const v = settings()[key];
      return clamp01(v === undefined ? fallback : v);
    };

    function applyVolumes() {
      if (!ac) return;
      const t = ac.currentTime;
      const duck = state.paused ? 0.35 : 1;
      master.gain.setTargetAtTime(vol('masterVolume', 0.8), t, 0.05);
      musicGain.gain.setTargetAtTime(vol('musicVolume', 0.5) * 0.5 * duck, t, 0.1);
      sfxGain.gain.setTargetAtTime(vol('sfxVolume', 0.8), t, 0.05);
    }

    function makeNoiseBuffer() {
      const len = ac.sampleRate * 2;
      const buf = ac.createBuffer(1, len, ac.sampleRate);
      const data = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        // Slightly pink-ish noise: cheap one-pole smoothing of white noise.
        const white = Math.random() * 2 - 1;
        last = last * 0.72 + white * 0.28;
        data[i] = last * 2.2;
      }
      return buf;
    }

    function noiseSource(loop) {
      const src = ac.createBufferSource();
      src.buffer = noiseBuffer;
      src.loop = !!loop;
      return src;
    }

    function startLoops() {
      // Engine: saw + sub sine through a lowpass, gain 0 until driving.
      engineFilter = ac.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 420;
      engineGain = ac.createGain();
      engineGain.gain.value = 0;
      engineOsc = ac.createOscillator();
      engineOsc.type = 'sawtooth';
      engineOsc.frequency.value = 55;
      engineSub = ac.createOscillator();
      engineSub.type = 'sine';
      engineSub.frequency.value = 28;
      engineOsc.connect(engineFilter);
      engineSub.connect(engineFilter);
      engineFilter.connect(engineGain);
      engineGain.connect(sfxGain);
      engineOsc.start();
      engineSub.start();

      // Tyre skid: band-passed noise, gain driven in update().
      const skid = noiseSource(true);
      const skidFilter = ac.createBiquadFilter();
      skidFilter.type = 'bandpass';
      skidFilter.frequency.value = 1400;
      skidFilter.Q.value = 1.4;
      skidGain = ac.createGain();
      skidGain.gain.value = 0;
      skid.connect(skidFilter);
      skidFilter.connect(skidGain);
      skidGain.connect(sfxGain);
      skid.start();

      // Siren: two-tone via LFO on frequency, gain 0 until a chase.
      sirenOsc = ac.createOscillator();
      sirenOsc.type = 'triangle';
      sirenOsc.frequency.value = 760;
      sirenLfo = ac.createOscillator();
      sirenLfo.type = 'square';
      sirenLfo.frequency.value = 0.55;
      const lfoGain = ac.createGain();
      lfoGain.gain.value = 190;
      sirenGain = ac.createGain();
      sirenGain.gain.value = 0;
      sirenLfo.connect(lfoGain);
      lfoGain.connect(sirenOsc.frequency);
      sirenOsc.connect(sirenGain);
      sirenGain.connect(sfxGain);
      sirenOsc.start();
      sirenLfo.start();

      // Ambience: slow ocean wash (low-passed noise, LFO on gain).
      ambGain = ac.createGain();
      ambGain.gain.value = 0.035;
      const amb = noiseSource(true);
      const ambFilter = ac.createBiquadFilter();
      ambFilter.type = 'lowpass';
      ambFilter.frequency.value = 480;
      const ambLfo = ac.createOscillator();
      ambLfo.frequency.value = 0.09;
      const ambLfoGain = ac.createGain();
      ambLfoGain.gain.value = 0.016;
      ambLfo.connect(ambLfoGain);
      ambLfoGain.connect(ambGain.gain);
      amb.connect(ambFilter);
      ambFilter.connect(ambGain);
      ambGain.connect(master);
      amb.start();
      ambLfo.start();

      // Rain: brighter noise, gain 0 unless weather is rain.
      rainGain = ac.createGain();
      rainGain.gain.value = 0;
      const rain = noiseSource(true);
      const rainFilter = ac.createBiquadFilter();
      rainFilter.type = 'bandpass';
      rainFilter.frequency.value = 2600;
      rainFilter.Q.value = 0.4;
      rain.connect(rainFilter);
      rainFilter.connect(rainGain);
      rainGain.connect(master);
      rain.start();
    }

    function ensureContext() {
      if (disposed) return false;
      try {
        if (!ac) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return false;
          ac = new AC();
          master = ac.createGain();
          master.connect(ac.destination);
          musicGain = ac.createGain();
          musicGain.connect(master);
          sfxGain = ac.createGain();
          sfxGain.connect(master);
          noiseBuffer = makeNoiseBuffer();
          startLoops();
          applyVolumes();
          chordTimer = 0; // first pad chord plays immediately
        }
        if (ac.state === 'suspended') ac.resume();
        return ac.state === 'running';
      } catch (err) {
        return false; // audio unavailable: stay silent, never throw
      }
    }

    const onGesture = () => ensureContext();
    window.addEventListener('pointerdown', onGesture);
    window.addEventListener('keydown', onGesture);

    // ---- one-shot helpers -------------------------------------------------
    function tone(freq, dur, { type = 'sine', gain = 0.2, slideTo = null, delay = 0 } = {}) {
      if (!ensureContext()) return;
      try {
        const t0 = ac.currentTime + delay;
        const osc = ac.createOscillator();
        const g = ac.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, t0);
        if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(g);
        g.connect(sfxGain);
        osc.start(t0);
        osc.stop(t0 + dur + 0.05);
      } catch (err) { /* silent */ }
    }

    function burst(dur, { freq = 800, q = 0.8, gain = 0.25, type = 'bandpass', delay = 0 } = {}) {
      if (!ensureContext()) return;
      try {
        const t0 = ac.currentTime + delay;
        const src = noiseSource(false);
        const filter = ac.createBiquadFilter();
        filter.type = type;
        filter.frequency.value = freq;
        filter.Q.value = q;
        const g = ac.createGain();
        g.gain.setValueAtTime(gain, t0);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        src.connect(filter);
        filter.connect(g);
        g.connect(sfxGain);
        src.start(t0, Math.random());
        src.stop(t0 + dur + 0.05);
      } catch (err) { /* silent */ }
    }

    function playPadChord() {
      if (!ac) return;
      try {
        const notes = CHORDS[chordIndex % CHORDS.length];
        chordIndex++;
        const t0 = ac.currentTime;
        for (let i = 0; i < notes.length; i++) {
          const osc = ac.createOscillator();
          osc.type = i === 0 ? 'sine' : 'triangle';
          osc.frequency.value = notes[i];
          const g = ac.createGain();
          const peak = i === 0 ? 0.16 : 0.055;
          g.gain.setValueAtTime(0, t0);
          g.gain.linearRampToValueAtTime(peak, t0 + 1.2);
          g.gain.setValueAtTime(peak, t0 + CHORD_SEC - 1.0);
          g.gain.linearRampToValueAtTime(0, t0 + CHORD_SEC + 0.6);
          const filter = ac.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.value = 1400;
          osc.connect(filter);
          filter.connect(g);
          g.connect(musicGain);
          osc.start(t0);
          osc.stop(t0 + CHORD_SEC + 0.8);
        }
      } catch (err) { /* silent */ }
    }

    const SFX = {
      ui: () => tone(880, 0.07, { type: 'triangle', gain: 0.12 }),
      pickup: () => { tone(660, 0.09, { gain: 0.16 }); tone(990, 0.14, { gain: 0.16, delay: 0.07 }); },
      success: () => [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
        tone(f, 0.28, { type: 'triangle', gain: 0.18, delay: i * 0.11 })),
      fail: () => { tone(220, 0.35, { type: 'triangle', gain: 0.2, slideTo: 110 }); },
      crash: (opts) => {
        const impact = Math.min(1, ((opts && opts.impact) || 6) / 14);
        burst(0.35, { freq: 300, type: 'lowpass', gain: 0.25 + impact * 0.45 });
        tone(70, 0.3, { gain: 0.3 * impact + 0.1, slideTo: 38 });
      },
      horn: () => {
        tone(370, 0.45, { type: 'square', gain: 0.07 });
        tone(466, 0.45, { type: 'square', gain: 0.07 });
      },
      splash: () => burst(0.5, { freq: 900, q: 0.5, gain: 0.22 }),
      star: () => { tone(1318.5, 0.12, { gain: 0.14 }); tone(1760, 0.2, { gain: 0.12, delay: 0.08 }); }
    };

    function play(name, opts) {
      const fn = SFX[name];
      if (fn) { try { fn(opts); } catch (err) { /* silent */ } }
    }

    // ---- event wiring -------------------------------------------------------
    unsub.push(events.on('sound:play', (p) => play(p && p.name, p && p.opts)));
    unsub.push(events.on('vehicle:horn', () => play('horn')));
    unsub.push(events.on('vehicle:collision', (p) => {
      // Only the player's own crashes are loud; distant AI bumps stay quiet.
      const v = ctx.vehicles && ctx.vehicles.getPlayerVehicle
        ? ctx.vehicles.getPlayerVehicle() : null;
      if (v && p && p.vehicleId === v.id && (p.impact || 0) > 2.5) {
        play('crash', { impact: p.impact });
      }
    }));
    unsub.push(events.on('player:footstep', (p) =>
      burst(0.06, { freq: p && p.running ? 520 : 420, gain: 0.05 })));
    unsub.push(events.on('player:jumped', () =>
      tone(300, 0.16, { type: 'triangle', gain: 0.08, slideTo: 520 })));
    unsub.push(events.on('player:landed', (p) =>
      burst(0.1, { freq: 240, type: 'lowpass', gain: Math.min(0.22, 0.06 + ((p && p.speed) || 0) * 0.015) })));
    unsub.push(events.on('police:chase', (p) => { chaseActive = !!(p && p.active); }));
    unsub.push(events.on('wanted:changed', (p) => {
      if (p && p.level > (p.previous || 0)) play('star');
    }));
    unsub.push(events.on('weather:changed', (p) => {
      weather = (p && p.type) || 'clear';
    }));
    unsub.push(events.on('settings:changed', () => applyVolumes()));
    unsub.push(events.on('pause:changed', () => applyVolumes()));
    unsub.push(events.on('vehicle:entered', () => play('ui')));
    unsub.push(events.on('vehicle:exited', () => play('ui')));

    ctx.audio = {
      play,
      get ready() { return !!ac && ac.state === 'running'; }
    };

    this._update = (dt) => {
      if (!ac || ac.state !== 'running') return;
      try {
        const t = ac.currentTime;

        // Pad loop.
        chordTimer -= dt;
        if (chordTimer <= 0) {
          playPadChord();
          chordTimer = CHORD_SEC;
        }

        // Engine + skid from the player's vehicle.
        const v = ctx.vehicles && ctx.vehicles.getPlayerVehicle
          ? ctx.vehicles.getPlayerVehicle() : null;
        if (v && state.mode === 'driving' && !state.paused) {
          const speed = Math.abs(v.speed || 0);
          const maxSpeed = (v.specs && v.specs.maxSpeed) || 38;
          const ratio = Math.min(1, speed / maxSpeed);
          const rpm = 52 + ratio * 165 + ((v.controls && v.controls.throttle) || 0) * 14;
          engineOsc.frequency.setTargetAtTime(rpm, t, 0.06);
          engineSub.frequency.setTargetAtTime(rpm * 0.5, t, 0.06);
          engineFilter.frequency.setTargetAtTime(380 + ratio * 1500, t, 0.08);
          engineGain.gain.setTargetAtTime(0.05 + ratio * 0.075, t, 0.08);
          const skidding = v.controls && v.controls.handbrake && speed > 7;
          skidGain.gain.setTargetAtTime(skidding ? 0.09 : 0, t, 0.05);
        } else {
          engineGain.gain.setTargetAtTime(0, t, 0.1);
          skidGain.gain.setTargetAtTime(0, t, 0.05);
        }

        // Siren while a chase is active (and not paused).
        const sirenOn = chaseActive && !state.paused && state.player.wanted > 0;
        sirenGain.gain.setTargetAtTime(sirenOn ? 0.045 : 0, t, 0.25);

        // Rain wash.
        rainGain.gain.setTargetAtTime(weather === 'rain' ? 0.07 : 0, t, 0.8);
      } catch (err) { /* silent */ }
    };

    this._dispose = () => {
      disposed = true;
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
      for (const off of unsub) { try { off(); } catch (err) { /* ignore */ } }
      if (ac) { try { ac.close(); } catch (err) { /* ignore */ } ac = null; }
    };
  },

  update(dt, ctx) {
    // ignorePause: dt is 0 while paused, so use realDt for the pad timer.
    const realDt = (ctx.time && ctx.time.realDt) || dt || 0;
    if (this._update) this._update(Math.min(realDt, 0.1));
  },

  dispose() {
    if (this._dispose) this._dispose();
  }
};
```
