/**
 * Authentic Medieval Audio & Soundtrack Engine
 * Uses synthesized stone-cathedral convolution reverb, warm master compression,
 * a looping Dorian-mode medieval music sequencer (campaign lute/recorder/hurdy-gurdy
 * vs tense battle war-drums/brass), and multi-layered foley SFX (zero raw square beeps).
 */

export type MusicMode = 'campaign' | 'battle';

// D Dorian scale frequencies (classic medieval hymn & troubadour mode)
const D_DORIAN = {
  D2: 73.42,
  A2: 110.0,
  D3: 146.83,
  E3: 164.81,
  F3: 174.61,
  G3: 196.0,
  A3: 220.0,
  B3: 246.94,
  C4: 261.63,
  D4: 293.66,
  E4: 329.63,
  F4: 349.23,
  G4: 392.0,
  A4: 440.0,
  B4: 493.88,
  C5: 523.25,
  D5: 587.33,
};

// Lyrical 16-beat medieval recorder/pipe motifs in D Dorian
const CAMPAIGN_MELODY_A: Array<number | null> = [
  D_DORIAN.A4, null, D_DORIAN.G4, D_DORIAN.F4,
  D_DORIAN.E4, null, D_DORIAN.D4, null,
  D_DORIAN.F4, null, D_DORIAN.G4, D_DORIAN.A4,
  D_DORIAN.C5, D_DORIAN.B4, D_DORIAN.A4, null,
];
const CAMPAIGN_MELODY_B: Array<number | null> = [
  D_DORIAN.D5, null, D_DORIAN.C5, D_DORIAN.B4,
  D_DORIAN.A4, D_DORIAN.G4, D_DORIAN.F4, null,
  D_DORIAN.E4, D_DORIAN.F4, D_DORIAN.G4, D_DORIAN.E4,
  D_DORIAN.D4, null, null, null,
];
const CAMPAIGN_LUTE: Array<number[]> = [
  [D_DORIAN.D3, D_DORIAN.A3], [D_DORIAN.F3], [D_DORIAN.A3], [D_DORIAN.D4],
  [D_DORIAN.C4, D_DORIAN.G3], [D_DORIAN.E3], [D_DORIAN.G3], [D_DORIAN.C4],
  [D_DORIAN.F3, D_DORIAN.C4], [D_DORIAN.A3], [D_DORIAN.C4], [D_DORIAN.F4],
  [D_DORIAN.G3, D_DORIAN.D3], [D_DORIAN.A3], [D_DORIAN.D3], [],
];

class MedievalAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbSend: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private muted = false;
  private musicMuted = false;
  private musicMode: MusicMode = 'campaign';
  private musicTimer: number | null = null;
  private musicStep = 0;
  private lastSwordTime = 0;
  private lastArrowTime = 0;
  private lastBoulderTime = 0;
  private droneOsc1: OscillatorNode | null = null;
  private droneOsc2: OscillatorNode | null = null;
  private droneGain: GainNode | null = null;
  private initialized = false;

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.buildGraph(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.initialized && this.ctx) {
      this.initialized = true;
      this.startMusicLoop();
    }
    return this.ctx;
  }

  private buildGraph(ctx: AudioContext) {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 18;
    comp.ratio.value = 4;
    comp.attack.value = 0.008;
    comp.release.value = 0.22;

    const warmLP = ctx.createBiquadFilter();
    warmLP.type = 'lowpass';
    warmLP.frequency.value = 7200;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.85;

    this.sfxGain = ctx.createGain();
    this.sfxGain.gain.value = 0.72;

    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = this.musicMuted ? 0 : 0.34;

    // Synthesize warm medieval stone-hall convolution impulse response (1.9s decay)
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * 1.9);
    const impulse = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const decay = Math.pow(1 - i / len, 2.8);
        data[i] = (Math.random() * 2 - 1) * decay * (i < 400 ? i / 400 : 1);
      }
    }
    this.reverbNode = ctx.createConvolver();
    this.reverbNode.buffer = impulse;

    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0.36;

    // Shared filtered noise buffer for realistic percussion/steel/arrows/boulders
    const nLen = rate * 2;
    this.noiseBuffer = ctx.createBuffer(1, nLen, rate);
    const nd = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < nLen; i++) nd[i] = Math.random() * 2 - 1;

    this.sfxGain.connect(warmLP);
    this.musicGain.connect(warmLP);
    this.sfxGain.connect(this.reverbSend);
    this.musicGain.connect(this.reverbSend);
    this.reverbSend.connect(this.reverbNode);
    this.reverbNode.connect(warmLP);

    warmLP.connect(comp);
    comp.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);

    // Subtle bowed hurdy-gurdy / bagpipe fifth drone in D2 + A2
    const droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    droneFilter.frequency.value = 280;
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0.045;

    this.droneOsc1 = ctx.createOscillator();
    this.droneOsc1.type = 'sawtooth';
    this.droneOsc1.frequency.value = D_DORIAN.D2;
    this.droneOsc2 = ctx.createOscillator();
    this.droneOsc2.type = 'triangle';
    this.droneOsc2.frequency.value = D_DORIAN.A2;

    this.droneOsc1.connect(droneFilter);
    this.droneOsc2.connect(droneFilter);
    droneFilter.connect(this.droneGain);
    this.droneGain.connect(this.musicGain);
    this.droneOsc1.start();
    this.droneOsc2.start();
  }

  private startMusicLoop() {
    if (this.musicTimer !== null) return;
    const tick = () => {
      this.scheduleMusicStep();
      const tempoMs = this.musicMode === 'battle' ? 275 : 520;
      this.musicTimer = window.setTimeout(tick, tempoMs);
    };
    tick();
  }

  private scheduleMusicStep() {
    if (!this.ctx || !this.musicGain || this.muted || this.musicMuted || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const step = this.musicStep % 16;
    const bar = Math.floor(this.musicStep / 16) % 4;
    this.musicStep++;

    if (this.droneGain) {
      const target = this.musicMode === 'battle' ? 0.068 : 0.036;
      this.droneGain.gain.setTargetAtTime(target, t, 0.4);
    }

    if (this.musicMode === 'campaign') {
      // Plucked medieval lute arpeggio
      const chord = CAMPAIGN_LUTE[step] || [];
      for (const freq of chord) {
        this.playLuteNote(freq, t, 0.085, 1.15);
      }

      // Soft bodhran frame drum heartbeat
      if (step % 4 === 0) {
        this.playFrameDrum(t, step === 0 ? 0.14 : 0.08, step === 0 ? 78 : 104);
      } else if (step === 10 || step === 14) {
        this.playFrameDrum(t, 0.055, 132);
      }

      // Lyrical wooden recorder / flute melody every other phrase
      if (bar === 0 || bar === 2 || bar === 3) {
        const line = bar === 2 ? CAMPAIGN_MELODY_B : CAMPAIGN_MELODY_A;
        const note = line[step];
        if (note) {
          this.playRecorderNote(note, t, 0.075, step % 4 === 0 ? 0.85 : 0.48);
        }
      }

      // Distant abbey bronze bell on phrase openings
      if (step === 0 && (bar === 0 || bar === 2)) {
        this.playAbbeyBell(bar === 0 ? D_DORIAN.D3 : D_DORIAN.A3, t, 0.055);
      }
    } else {
      // BATTLE SCORE: Driving medieval war drums + low brass fifths + urgent minor ostinato
      const strong = step % 4 === 0;
      const sync = step === 3 || step === 6 || step === 11 || step === 14 || step === 15;
      if (strong) {
        this.playFrameDrum(t, step === 0 || step === 8 ? 0.28 : 0.20, step === 0 ? 58 : 70);
      }
      if (sync) {
        this.playFrameDrum(t, 0.14, 112);
      }

      // Bowed low minor ostinato (D3 - F3 - E3 - D3 - A2)
      const ostinato = [
        D_DORIAN.D3, D_DORIAN.D3, D_DORIAN.F3, D_DORIAN.D3,
        D_DORIAN.G3, D_DORIAN.D3, D_DORIAN.F3, D_DORIAN.E3,
        D_DORIAN.D3, D_DORIAN.D3, D_DORIAN.A2, D_DORIAN.D3,
        D_DORIAN.C4, D_DORIAN.B3, D_DORIAN.A3, D_DORIAN.E3,
      ];
      if (step % 2 === 0 || bar % 2 === 1) {
        this.playLuteNote(ostinato[step], t, 0.095, 0.38);
      }

      // Brazen war horn swells on dramatic beats
      if (step === 0 && bar % 2 === 0) {
        this.playBrassNote(bar === 0 ? D_DORIAN.D3 : D_DORIAN.F3, t, 1.4, 0.085);
        this.playBrassNote(bar === 0 ? D_DORIAN.A3 : D_DORIAN.C4, t + 0.04, 1.35, 0.06);
      }
    }
  }

  private playLuteNote(freq: number, start: number, vol: number, dur: number) {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, start);

    const harm = this.ctx.createOscillator();
    harm.type = 'sine';
    harm.frequency.setValueAtTime(freq * 2, start);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(freq * 6, start);
    filter.frequency.exponentialRampToValueAtTime(Math.max(320, freq * 1.4), start + dur * 0.7);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(vol, start + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    const hg = this.ctx.createGain();
    hg.gain.setValueAtTime(0.28, start);
    hg.gain.exponentialRampToValueAtTime(0.01, start + dur * 0.4);

    osc.connect(filter);
    harm.connect(hg);
    hg.connect(filter);
    filter.connect(g);
    g.connect(this.musicGain);

    osc.start(start);
    harm.start(start);
    osc.stop(start + dur + 0.03);
    harm.stop(start + dur + 0.03);
  }

  private playRecorderNote(freq: number, start: number, vol: number, dur: number) {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * 0.992, start);
    osc.frequency.exponentialRampToValueAtTime(freq, start + 0.04);

    const vib = this.ctx.createOscillator();
    const vibG = this.ctx.createGain();
    vib.frequency.value = 5.2;
    vibG.gain.value = 2.4;
    vib.connect(vibG);
    vibG.connect(osc.frequency);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(vol, start + 0.065);
    g.gain.setValueAtTime(vol * 0.85, start + dur * 0.65);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    osc.connect(g);
    g.connect(this.musicGain);
    osc.start(start);
    vib.start(start);
    osc.stop(start + dur + 0.05);
    vib.stop(start + dur + 0.05);
  }

  private playFrameDrum(start: number, vol: number, pitch = 82) {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(pitch * 1.45, start);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.55, start + 0.2);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(vol, start + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, start + 0.34);

    osc.connect(g);
    g.connect(this.musicGain);
    osc.start(start);
    osc.stop(start + 0.36);

    if (this.noiseBuffer) {
      const ns = this.ctx.createBufferSource();
      ns.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 260;
      bp.Q.value = 1.4;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(vol * 0.22, start);
      ng.gain.exponentialRampToValueAtTime(0.0001, start + 0.07);
      ns.connect(bp);
      bp.connect(ng);
      ng.connect(this.musicGain);
      ns.start(start);
      ns.stop(start + 0.09);
    }
  }

  private playAbbeyBell(freq: number, start: number, vol: number) {
    if (!this.ctx || !this.musicGain) return;
    const ratios = [1, 2.0, 2.4, 3.0];
    ratios.forEach((r, idx) => {
      if (!this.ctx || !this.musicGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq * r, start);
      const g = this.ctx.createGain();
      const dur = idx === 0 ? 3.2 : 1.6 / idx;
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(vol / (idx + 1), start + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(g);
      g.connect(this.musicGain);
      osc.start(start);
      osc.stop(start + dur + 0.05);
    });
  }

  private playBrassNote(freq: number, start: number, dur: number, vol: number, dest?: AudioNode) {
    if (!this.ctx) return;
    const target = dest ?? this.musicGain;
    if (!target) return;

    const osc1 = this.ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(freq * 0.996, start);
    osc1.frequency.linearRampToValueAtTime(freq, start + 0.08);

    const osc2 = this.ctx.createOscillator();
    osc2.type = 'sawtooth';
    osc2.frequency.setValueAtTime(freq * 1.004, start);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(freq * 2.2, start);
    lp.frequency.linearRampToValueAtTime(freq * 4.5, start + Math.min(0.28, dur * 0.35));
    lp.frequency.exponentialRampToValueAtTime(freq * 1.8, start + dur);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(vol, start + Math.min(0.16, dur * 0.2));
    g.gain.setValueAtTime(vol * 0.88, start + dur * 0.65);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    osc1.connect(lp);
    osc2.connect(lp);
    lp.connect(g);
    g.connect(target);

    osc1.start(start);
    osc2.start(start);
    osc1.stop(start + dur + 0.05);
    osc2.stop(start + dur + 0.05);
  }

  public isMuted() {
    return this.muted;
  }

  public isMusicMuted() {
    return this.musicMuted;
  }

  public setMusicMode(mode: MusicMode) {
    this.musicMode = mode;
    this.musicStep = 0;
  }

  public toggleMute() {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime, 0.05);
    }
    return this.muted;
  }

  public toggleMusic() {
    this.musicMuted = !this.musicMuted;
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(this.musicMuted ? 0 : 0.34, this.ctx.currentTime, 0.12);
    }
    return this.musicMuted;
  }

  /** Warm carved-wood click for medieval UI buttons. */
  public playClick() {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(480, t);
    osc.frequency.exponentialRampToValueAtTime(195, t + 0.045);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.11, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.065);
  }

  /** Heavy wax-seal parchment thump & warm lute chord when signing treaties. */
  public playSeal() {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime;
    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(145, t);
    thump.frequency.exponentialRampToValueAtTime(52, t + 0.14);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.32, t);
    tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.19);
    thump.connect(tg);
    tg.connect(this.sfxGain);
    thump.start(t);
    thump.stop(t + 0.21);

    // Warm D-major resolution chord on lute
    [D_DORIAN.D4, D_DORIAN.A4, 370].forEach((f, idx) => {
      this.playLuteNote(f, t + 0.03 + idx * 0.03, 0.1, 1.0);
    });
  }

  /** Metallic gold florin clink harmonics. */
  public playCoin() {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime;
    [1318, 1760, 2637].forEach((f, i) => {
      const start = t + i * 0.042;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, start);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.085, start);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(start);
      osc.stop(start + 0.3);
    });
  }

  /** Deep resonant brass medieval war horn with natural fifth swell. */
  public playWarHorn() {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime;
    this.playBrassNote(D_DORIAN.D3, t, 1.35, 0.22, this.sfxGain);
    this.playBrassNote(D_DORIAN.A3, t + 0.08, 1.25, 0.15, this.sfxGain);
  }

  /** Noble victory trumpet fanfare in D major. */
  public playFanfare() {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime;
    const notes = [
      { f: D_DORIAN.D4, s: 0, d: 0.22 },
      { f: D_DORIAN.D4, s: 0.2, d: 0.18 },
      { f: D_DORIAN.A4, s: 0.36, d: 0.32 },
      { f: D_DORIAN.D5, s: 0.64, d: 0.95 },
    ];
    notes.forEach((n) => this.playBrassNote(n.f, t + n.s, n.d, 0.14, this.sfxGain!));
    this.playBrassNote(D_DORIAN.F4 * 1.06, t + 0.64, 0.95, 0.09, this.sfxGain);
    this.playBrassNote(D_DORIAN.A4, t + 0.64, 0.95, 0.09, this.sfxGain);
  }

  /** Marching armored boots & subtle tack leather cadence. */
  public playMarch() {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime;
    [0, 0.14].forEach((offset, idx) => {
      const s = t + offset;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(idx === 0 ? 110 : 96, s);
      osc.frequency.exponentialRampToValueAtTime(48, s + 0.08);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.18, s);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.11);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(s);
      osc.stop(s + 0.13);
    });
  }

  /** Realistic filtered metallic steel ring & blade impact (throttled so clashes sound crisp, never clipped). */
  public playSwordClash() {
    const now = performance.now();
    if (now - this.lastSwordTime < 145) return;
    this.lastSwordTime = now;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain || !this.noiseBuffer) return;
    const t = ctx.currentTime;

    const ns = ctx.createBufferSource();
    ns.buffer = this.noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(2200 + Math.random() * 1400, t);
    hp.Q.value = 3.2;

    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.13, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    ns.connect(hp);
    hp.connect(ng);
    ng.connect(this.sfxGain);
    ns.start(t);
    ns.stop(t + 0.14);

    // Metallic harmonic shimmer
    const ring = ctx.createOscillator();
    ring.type = 'triangle';
    const base = 980 + Math.random() * 520;
    ring.frequency.setValueAtTime(base, t);
    ring.frequency.exponentialRampToValueAtTime(base * 0.88, t + 0.18);
    const rg = ctx.createGain();
    rg.gain.setValueAtTime(0.038, t);
    rg.gain.exponentialRampToValueAtTime(0.0001, t + 0.19);
    ring.connect(rg);
    rg.connect(this.sfxGain);
    ring.start(t);
    ring.stop(t + 0.21);
  }

  /** Stretched-gut bowstring twang + feathered arrow flight hiss. */
  public playArrowVolley() {
    const now = performance.now();
    if (now - this.lastArrowTime < 190) return;
    this.lastArrowTime = now;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain || !this.noiseBuffer) return;
    const t = ctx.currentTime;

    const ns = ctx.createBufferSource();
    ns.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1400, t);
    bp.frequency.exponentialRampToValueAtTime(4200, t + 0.08);
    bp.frequency.exponentialRampToValueAtTime(900, t + 0.24);
    bp.Q.value = 1.6;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.linearRampToValueAtTime(0.16, t + 0.03);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    ns.connect(bp);
    bp.connect(ng);
    ng.connect(this.sfxGain);
    ns.start(t);
    ns.stop(t + 0.28);

    const twang = ctx.createOscillator();
    twang.type = 'triangle';
    twang.frequency.setValueAtTime(190, t);
    twang.frequency.exponentialRampToValueAtTime(92, t + 0.09);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.12, t);
    tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
    twang.connect(tg);
    tg.connect(this.sfxGain);
    twang.start(t);
    twang.stop(t + 0.12);
  }

  /** Thundering trebuchet boulder impact & stone crumble. */
  public playBoulderHit() {
    const now = performance.now();
    if (now - this.lastBoulderTime < 160) return;
    this.lastBoulderTime = now;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain || !this.noiseBuffer) return;
    const t = ctx.currentTime;

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(96, t);
    sub.frequency.exponentialRampToValueAtTime(28, t + 0.42);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.45, t);
    sg.gain.exponentialRampToValueAtTime(0.0001, t + 0.48);
    sub.connect(sg);
    sg.connect(this.sfxGain);
    sub.start(t);
    sub.stop(t + 0.5);

    const ns = ctx.createBufferSource();
    ns.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(880, t);
    lp.frequency.exponentialRampToValueAtTime(160, t + 0.42);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.32, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.46);
    ns.connect(lp);
    lp.connect(ng);
    ng.connect(this.sfxGain);
    ns.start(t);
    ns.stop(t + 0.48);
  }

  /** Low solemn rejection chime. */
  public playReject() {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime;
    this.playBrassNote(D_DORIAN.E3, t, 0.16, 0.12, this.sfxGain);
    this.playBrassNote(D_DORIAN.D3 * 0.94, t + 0.12, 0.24, 0.12, this.sfxGain);
  }

  /** Stone-mason mallet & timber thud for building upgrades. */
  public playBuild() {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime;
    [0, 0.11].forEach((offset, idx) => {
      const s = t + offset;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(idx === 0 ? 220 : 285, s);
      osc.frequency.exponentialRampToValueAtTime(95, s + 0.08);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.18, s);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.12);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(s);
      osc.stop(s + 0.13);
    });
  }

  /** Wall/gate breach dramatic stone collapse. */
  public playBreach() {
    this.playBoulderHit();
    setTimeout(() => this.playBoulderHit(), 140);
  }

  /** Cavalry charge hoof thunder & brass stab. */
  public playCharge() {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    this.playWarHorn();
    const t = ctx.currentTime;
    for (let i = 0; i < 4; i++) {
      this.playFrameDrum(t + i * 0.08, 0.2, 68 + (i % 2) * 14);
    }
  }

  private lastMusketTime = 0;
  private lastCannonTime = 0;

  /** Staggered black-powder musket/arquebus volley crackle with smoke hiss. */
  public playMusketVolley() {
    const now = performance.now();
    if (now - this.lastMusketTime < 190) return;
    this.lastMusketTime = now;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain || !this.noiseBuffer) return;
    const t = ctx.currentTime;
    // 3 staggered cracks for authentic rolling platoon fire
    for (let i = 0; i < 3; i++) {
      const s = t + i * (0.04 + Math.random() * 0.05);
      const ns = ctx.createBufferSource();
      ns.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1650 + Math.random() * 650, s);
      bp.frequency.exponentialRampToValueAtTime(420, s + 0.14);
      bp.Q.value = 0.9;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, s);
      ng.gain.linearRampToValueAtTime(0.32, s + 0.006);
      ng.gain.exponentialRampToValueAtTime(0.0001, s + 0.22);
      ns.connect(bp);
      bp.connect(ng);
      ng.connect(this.sfxGain);
      ns.start(s);
      ns.stop(s + 0.24);

      const punch = ctx.createOscillator();
      punch.type = 'sine';
      punch.frequency.setValueAtTime(185, s);
      punch.frequency.exponentialRampToValueAtTime(48, s + 0.09);
      const pg = ctx.createGain();
      pg.gain.setValueAtTime(0.24, s);
      pg.gain.exponentialRampToValueAtTime(0.0001, s + 0.11);
      punch.connect(pg);
      pg.connect(this.sfxGain);
      punch.start(s);
      punch.stop(s + 0.12);
    }
  }

  /** Deep roaring bronze cannon / bombard / basilisk detonation. */
  public playCannonBoom() {
    const now = performance.now();
    if (now - this.lastCannonTime < 180) return;
    this.lastCannonTime = now;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain || !this.noiseBuffer) return;
    const t = ctx.currentTime;

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(135, t);
    sub.frequency.exponentialRampToValueAtTime(24, t + 0.65);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.62, t);
    sg.gain.exponentialRampToValueAtTime(0.0001, t + 0.72);
    sub.connect(sg);
    sg.connect(this.sfxGain);
    sub.start(t);
    sub.stop(t + 0.75);

    const ns = ctx.createBufferSource();
    ns.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2400, t);
    lp.frequency.exponentialRampToValueAtTime(180, t + 0.68);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.54, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.72);
    ns.connect(lp);
    lp.connect(ng);
    ng.connect(this.sfxGain);
    ns.start(t);
    ns.stop(t + 0.75);
  }
}

export const sound = new MedievalAudioEngine();
