"use strict";
/* =====================================================================
   FOUR ZERO FOUR — The Last Visitor
   One page, one world, one interaction: the walk.
   TITLE (the miss, explained, with the way home) -> EXPLORE (walk the
   street: tree, mailbox, gate) -> the void, where 404 becomes FOUND.
   Original character, town, palette and story. Style grammar only —
   toon ramp + ink outline + painted sky + one warm sun + satsuei grade.
   ===================================================================== */
const $ = id => document.getElementById(id);
const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
const lerp = (a,b,t)=>a+(b-a)*t;
const smooth = t => t*t*(3-2*t);
const easeIO = t => t<.5 ? 4*t*t*t : 1-Math.pow(-2*t+2,3)/2;
const REDUCED = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- SPRING — the one motion model for the whole page ----------
   framer-motion's useSpring, replicated in vanilla JS: stiffness 300,
   damping 30, mass 1. Semi-implicit Euler at 240Hz substeps, so the
   spring stays stable at any frame rate and every chase settles with a
   soft overshoot — nothing here tweens linearly, snaps, or steps. */
const SPRING_K = 300, SPRING_C = 30;
function makeSpring(x0, stiffness, damping){
  return {
    x: x0 || 0, v: 0, target: x0 || 0,
    k: stiffness || SPRING_K, c: damping || SPRING_C,
    set(t){ this.target = t; },
    snap(x){ this.x = x; this.target = x; this.v = 0; },
    update(dt){
      let rem = Math.min(Math.max(dt, 0), 0.05);
      const h = 1/240;
      while (rem > 0){
        const step = Math.min(h, rem);
        const a = -this.k * (this.x - this.target) - this.c * this.v;
        this.v += a * step;
        this.x += this.v * step;
        rem -= step;
      }
      return this.x;
    }
  };
}

/* ---------- the broken path (plain text only, capped at 40 chars) ----------
   The path the visitor typed is location.pathname — but for testing
   (and for hosts that rewrite the URL), ?path=/something in the
   query string wins when present, so ?path=/aboutt and
   ?path=/blog-post-2 grow their two different towns anywhere. */
const BROKEN_PATH = (()=>{
  try {
    const q = new URLSearchParams(location.search).get("path");
    if (q && q.charAt(0) === "/") return q.slice(0, 40);
  } catch(e){}
  return (location.pathname || "/").slice(0, 40);
})();
$("typedPathTitle").textContent = BROKEN_PATH;
{ const hp = $("typedPathHome"); if (hp) hp.textContent = BROKEN_PATH; }

/* ---------- toast / live region ---------- */
let toastTimer = 0;
function toast(msg, ms){
  const t = $("toast"); t.textContent = msg; t.style.display = "block";
  $("liveRegion").textContent = msg;
  clearTimeout(toastTimer); toastTimer = setTimeout(()=>{ t.style.display="none"; }, ms||3400);
}
function caption(text){ $("caption").textContent = text || ""; }
function goal(html){ $("goalLine").innerHTML = html || ""; }

/* =====================================================================
   AUDIO — layers, not a track. Starts muted; the Begin button is the
   user gesture that resumes the context. One shared generated reverb,
   buses with a master limiter, every change via AudioParam ramps.
   ===================================================================== */
const AudioSys = {
  ctx:null, master:null, musicBus:null, ambBus:null, sfxBus:null, verb:null, verbGain:null,
  started:false, muted:true, volume:0.8, rainGain:null, windGain:null, windFilter:null,
  motifTimer:0, dropTimer:0, thunderTimer:0, musicLevel:0, raining:true, sunny:false,
  scoreMood:"lost", scoreStep:0, scoreNext:0, droneGain:null, droneFilter:null, droneTarget:0.038, cheerful:false, birdTimer:3, menace:0, heartTimer:0,
  whisperTimer:5, creakTimer:8, bellTimer:16, crowSndTimer:9, moanTimer:22, howlTimer:44, lastStinger:0,
  init(){
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    // master: gain -> limiter (compressor) -> out
    this.master = ctx.createGain(); this.master.gain.value = 0;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3; limiter.knee.value = 2; limiter.ratio.value = 20;
    limiter.attack.value = 0.002; limiter.release.value = 0.18;
    this.master.connect(limiter); limiter.connect(ctx.destination);
    // buses (report levels: music -18dB, ambience -24dB, sfx -12dB, relative)
    const mk = v => { const g = ctx.createGain(); g.gain.value = v; g.connect(this.master); return g; };
    this.musicBus = mk(0.25); this.ambBus = mk(0.16); this.sfxBus = mk(0.48);
    // shared convolution reverb — generated impulse, no file
    this.verb = ctx.createConvolver(); this.verb.buffer = this.makeIR(2.4, 2.6);
    this.verbGain = ctx.createGain(); this.verbGain.gain.value = 1;
    this.verb.connect(this.verbGain); this.verbGain.connect(this.master);
    // no reverb sends any more: the recorded tracks play clean and dry —
    // a generated noise reverb smeared over them was part of the muddy noise
    this.buildAmbience();
  },
  makeIR(dur, decay){
    const ctx = this.ctx, rate = ctx.sampleRate, len = Math.floor(rate*dur);
    const buf = ctx.createBuffer(2, len, rate), d0 = buf.getChannelData(0), d1 = buf.getChannelData(1);
    for (let i=0;i<len;i++){ const t = i/len, v = (Math.random()*2-1)*Math.pow(1-t, decay); d0[i]=v; d1[i]=(Math.random()*2-1)*Math.pow(1-t, decay); }
    return buf;
  },
  noiseBuffer(seconds){
    // cached: footsteps, whispers, thunder and the hunter's drag all
    // asked for a fresh buffer on every call — a steady drip of
    // allocations for the GC to pause on. Buffers are read-only once
    // made, so one per length is shared by every caller.
    if (!this._nbCache) this._nbCache = {};
    const key = Math.round(seconds * 10);
    if (this._nbCache[key]) return this._nbCache[key];
    const ctx = this.ctx, rate = ctx.sampleRate, len = Math.floor(rate*seconds);
    const buf = ctx.createBuffer(1, len, rate), d = buf.getChannelData(0);
    let last = 0; // pinkish: leaky-integrated white noise, no harsh top
    for (let i=0;i<len;i++){ const w = Math.random()*2-1; last = last*0.94 + w*0.06; d[i] = last*2.4; }
    this._nbCache[key] = buf;
    return buf;
  },
  buildAmbience(){
    /* ONE SOUND AT A TIME — the player's rule, and the fix for the
       beating noise. This used to build a whole stack that played
       UNDER the music all at once: a rain bed, a wind bed, a drone of
       four detuned oscillators (its 49Hz + 51.9Hz pair beat against
       each other ~3 times a second — that pulsing was the
       "to to to"), a constant high bowed-metal ring at 1187Hz, and a
       band of static hiss. Together with the raindrop plips, the
       whispers, bells, footsteps and heartbeat layered on top, that
       stack WAS the annoying sound. All of it is gone. The only thing
       that ever sounds now is the one recorded track MusicSys is
       playing (plus the single soft letter tone). The two nodes
       below exist only so older callers that still poke droneGain /
       droneFilter / rainGain find silent, source-less nodes. */
    const ctx = this.ctx;
    this.droneGain = ctx.createGain(); this.droneGain.gain.value = 0;
    this.droneFilter = ctx.createBiquadFilter(); this.droneFilter.type = "lowpass"; this.droneFilter.frequency.value = 170;
    this.rainGain = ctx.createGain(); this.rainGain.gain.value = 0;
  },
  async begin(withSound){
    this.init();
    if (!this.ctx) { this.started = true; return; }
    if (this.ctx.state === "suspended") { try { await this.ctx.resume(); } catch(e){} }
    this.started = true;
    this.setMuted(!withSound, true);
    if (typeof MusicSys !== "undefined") MusicSys.refresh();
  },
  setMuted(m, instant){
    this.muted = m;
    const btn = $("muteBtn");
    btn.textContent = m ? "Sound: off" : "Sound: on";
    btn.setAttribute("aria-label", m ? "Sound is off. Turn sound on" : "Sound is on. Mute sound");
    btn.setAttribute("aria-checked", String(!m));
    if (!this.ctx) return;
    const t = this.ctx.currentTime, target = m ? 0 : this.volume * 0.8;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setValueAtTime(this.master.gain.value, t);
    this.master.gain.linearRampToValueAtTime(target, t + (instant ? 1.6 : 0.35)); // every volume change ramps over at least 0.3s
    if (typeof MusicSys !== "undefined") MusicSys.onMuteChange();
  },
  setVolume(v){
    this.volume = v;
    if (this.ctx && !this.muted){
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setValueAtTime(this.master.gain.value, t);
      this.master.gain.linearRampToValueAtTime(v*0.8, t+0.3);
    }
  },
  duck(amount, dur){
    if (!this.ctx) return;
    const t = this.ctx.currentTime, g = this.musicBus.gain;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0.25*(1-amount), t+0.05);
    g.linearRampToValueAtTime(0.25, t+dur);
  },
  /* --- there are NO generated note voices left in this page. The
         music box, the plucked strings, the pentatonic chimes and
         the C-major tune were deleted: all music is the recorded
         tracks in MusicSys now. What remains below is sound, not
         music — rain, wind, footsteps, the bell, dread layers. --- */
  setScoreMood(m){
    this.scoreMood = m;
    this.cheerful = (m === "home");
    this.droneTarget = this.cheerful ? 0 : 0.038;
    if (this.ctx && this.droneGain){
      const t = this.ctx.currentTime;
      this.droneGain.gain.cancelScheduledValues(t);
      this.droneGain.gain.setValueAtTime(this.droneGain.gain.value, t);
      this.droneGain.gain.linearRampToValueAtTime(this.droneTarget, t + 1.4);
    }
  },
  setCheerful(on){
    // THE SOUND SWITCH, unmistakable: the haunted drone/static ramps
    // out, the rain stops, and the score becomes the bright home music
    // Fired the moment the town turns.
    this.setScoreMood(on ? "home" : "search");
    if (on) this.setRain(false);
    this.birdTimer = 0.8;
  },
  birdChirp(){
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime;
    for (let i = 0; i < 2; i++){
      const o = ctx.createOscillator(); o.type = "sine";
      const tt = t + i * 0.16, f0 = 2300 + Math.random() * 700;
      o.frequency.setValueAtTime(f0, tt);
      o.frequency.exponentialRampToValueAtTime(f0 * 1.35, tt + 0.07);
      o.frequency.exponentialRampToValueAtTime(f0 * 0.9, tt + 0.13);
      const g = ctx.createGain(); g.gain.setValueAtTime(0, tt);
      g.gain.linearRampToValueAtTime(0.045, tt + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0008, tt + 0.14);
      o.connect(g); g.connect(this.ambBus); o.start(tt); o.stop(tt + 0.16);
    }
  },
  setMenace(m){
    // Menace now does exactly one thing: it tells MusicSys, which
    // crossfades the haunted track OUT and the lurking track IN as he
    // nears (a replacement, never a layer). The old drone-darkening,
    // heartbeat trigger and stinger that used to stack on top are gone.
    this.menace = this.cheerful ? 0 : m;
    if (typeof MusicSys !== "undefined") MusicSys.setMenace(this.menace);
  },
  heartbeat(){
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    // A heartbeat that is FELT more than heard: two very soft, slow
    // swells low under the drone — long soft attacks, no click, no
    // thump on the head. It only exists at high menace (see update)
    // and it is the dread, not a rhythm: slow, quiet, irregular.
    if (!this.ctx || this.muted || this.cheerful) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 120; f.connect(this.ambBus);
    [[0, 0.075], [0.34, 0.05]].forEach(([off, gv0])=>{
      const o = ctx.createOscillator(); o.type = "sine";
      o.frequency.setValueAtTime(52, t + off); o.frequency.exponentialRampToValueAtTime(40, t + off + 0.3);
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t + off);
      const gv = gv0 * (0.35 + this.menace * 0.65);
      g.gain.linearRampToValueAtTime(gv, t + off + 0.07); // soft swell in — never a hit
      g.gain.exponentialRampToValueAtTime(0.001, t + off + 0.42);
      o.connect(g); g.connect(f); o.start(t + off); o.stop(t + off + 0.46);
    });
  },
  hunterStep(near01){
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    // HIS presence, audible — NOT footsteps thumping: a long soft
    // DRAG, cloth and gravel shifting somewhere in the fog behind
    // her, swelling slowly and dying away. No impact, no beat —
    // just the sense that something moved, closer than last time.
    if (!this.ctx || this.muted || this.cheerful) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuffer(0.9);
    src.playbackRate.value = 0.32 + Math.random() * 0.12;
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 260 + near01 * 160;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.02 + 0.055 * near01, t + 0.16); // slow swell, no attack transient
    g.gain.linearRampToValueAtTime(0, t + 0.8);
    src.connect(f); f.connect(g); g.connect(this.ambBus); src.start(t); src.stop(t + 0.85);
  },
  whisper(){
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    // HAUNTED WHISPERS — the "whispering void": breathy noise shaped
    // into almost-syllables by a wandering formant filter, panned to
    // one side, never loud enough to make out. The fear is that it
    // might be saying her name. It isn't. Probably.
    if (!this.ctx || this.muted || this.cheerful) return;
    const ctx = this.ctx, t0 = ctx.currentTime;
    const pan = (ctx.createStereoPanner) ? ctx.createStereoPanner() : null;
    const out = ctx.createGain(); out.gain.value = 0.9;
    if (pan){ pan.pan.value = Math.random() < 0.5 ? -0.6 : 0.6; out.connect(pan); pan.connect(this.ambBus); }
    else out.connect(this.ambBus);
    let tt = t0 + 0.05;
    const n = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++){
      const dur = 0.16 + Math.random() * 0.3;
      const src = ctx.createBufferSource(); src.buffer = this.noiseBuffer(0.5); src.playbackRate.value = 0.9 + Math.random() * 0.4;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = 2.6;
      bp.frequency.setValueAtTime(900 + Math.random() * 700, tt);
      bp.frequency.exponentialRampToValueAtTime(500 + Math.random() * 900, tt + dur);
      const g = ctx.createGain(); g.gain.setValueAtTime(0, tt);
      g.gain.linearRampToValueAtTime(0.035 + Math.random() * 0.03, tt + dur * 0.4);
      g.gain.linearRampToValueAtTime(0, tt + dur);
      src.connect(bp); bp.connect(g); g.connect(out); src.start(tt); src.stop(tt + dur + 0.05);
      tt += dur * (0.55 + Math.random() * 0.5);
    }
  },
  creak(){
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    // A CREAK — the town gate, a shutter, a branch: wood under slow
    // strain. A low sawtooth dragged through a narrow band, pitch
    // sagging and catching, quiet and far away.
    if (!this.ctx || this.muted || this.cheerful) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = "sawtooth";
    const f0 = 68 + Math.random() * 50;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.linearRampToValueAtTime(f0 * (0.7 + Math.random() * 0.2), t + 0.5);
    o.frequency.linearRampToValueAtTime(f0 * 1.12, t + 0.85);
    const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 420 + Math.random() * 260; bp.Q.value = 5;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.028, t + 0.2); g.gain.linearRampToValueAtTime(0.02, t + 0.6);
    g.gain.linearRampToValueAtTime(0, t + 1.0);
    o.connect(bp); bp.connect(g); g.connect(this.ambBus); o.start(t); o.stop(t + 1.05);
  },
  bellToll(){
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    // THE MIDNIGHT BELL — one distant toll from the clock tower:
    // inharmonic partials, a long slow decay, lowpassed like it came
    // through fog. One. Then nothing. That is what makes it scary.
    if (!this.ctx || this.muted || this.cheerful) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 900; f.connect(this.ambBus);
    [[98, 0.088], [196.4, 0.048], [261.2, 0.03], [359.7, 0.016]].forEach(([fq, gv])=>{
      const o = ctx.createOscillator(); o.type = "sine"; o.frequency.value = fq;
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(gv, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0006, t + 3.6);
      o.connect(g); g.connect(f); o.start(t); o.stop(t + 3.7);
    });
  },
  crowCaw(vol){
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    // A CROW — two or three harsh, ragged caws, distant, in the
    // style of the free CC0 packs. Called by the crows themselves
    // (takeoff, landing, scattering) and now and then from the dark.
    if (!this.ctx || this.muted || this.cheerful) return;
    const ctx = this.ctx, t0 = ctx.currentTime, v = vol == null ? 0.05 : vol;
    const n = 2 + Math.floor(Math.random() * 2);
    for (let i = 0; i < n; i++){
      const t = t0 + i * (0.24 + Math.random() * 0.1);
      const o = ctx.createOscillator(); o.type = "sawtooth";
      o.frequency.setValueAtTime(840 + Math.random() * 160, t);
      o.frequency.exponentialRampToValueAtTime(430, t + 0.16);
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 1150; bp.Q.value = 1.1;
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(v, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
      o.connect(bp); bp.connect(g); g.connect(this.sfxBus); o.start(t); o.stop(t + 0.22);
    }
  },
  ghostMoan(){
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    // A GHOST MOAN, far off — a voice-like sine sliding down through
    // a breath of noise, with slow vibrato. Barely a sound at all.
    if (!this.ctx || this.muted || this.cheerful) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = "sine";
    o.frequency.setValueAtTime(310 + Math.random() * 60, t);
    o.frequency.exponentialRampToValueAtTime(165, t + 2.4);
    const vib = ctx.createOscillator(); vib.frequency.value = 4.6;
    const vibG = ctx.createGain(); vibG.gain.value = 7; vib.connect(vibG); vibG.connect(o.frequency);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.026, t + 0.7); g.gain.linearRampToValueAtTime(0, t + 2.6);
    o.connect(g); g.connect(this.ambBus); o.start(t); o.stop(t + 2.7); vib.start(t); vib.stop(t + 2.7);
  },
  wolfHowl(){
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    // Very rare, very far: a wolf, somewhere past the exit road.
    if (!this.ctx || this.muted || this.cheerful) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = "sine";
    o.frequency.setValueAtTime(390, t);
    o.frequency.exponentialRampToValueAtTime(620, t + 0.9);
    o.frequency.setValueAtTime(620, t + 1.6);
    o.frequency.exponentialRampToValueAtTime(430, t + 3.0);
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 750;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.02, t + 0.8); g.gain.linearRampToValueAtTime(0, t + 3.1);
    o.connect(f); f.connect(g); g.connect(this.ambBus); o.start(t); o.stop(t + 3.2);
  },
  stinger(){
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    // THE STINGER — only when the Eraser is truly close: a dissonant
    // bowed cluster that swells and is CUT, once. Not a beat, not a
    // jumpscare blast — a held breath of wrong notes, then silence.
    if (!this.ctx || this.muted || this.cheerful) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.055, t + 0.55);
    g.gain.setValueAtTime(0.055, t + 0.8); g.gain.linearRampToValueAtTime(0, t + 0.86);
    g.connect(this.sfxBus);
    [587.33, 622.25, 1174.66].forEach(fq => {
      [-6, 5].forEach(cents => {
        const o = ctx.createOscillator(); o.type = "triangle"; o.frequency.value = fq; o.detune.value = cents;
        o.connect(g); o.start(t); o.stop(t + 0.9);
      });
    });
  },
  plip(){ // one countable raindrop
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    if (!this.ctx || this.muted || !this.raining) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = "sine";
    const f0 = 1400 + Math.random()*1400;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f0*0.55, t+0.05);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0, t);
    g.gain.linearRampToValueAtTime(0.028 + Math.random()*0.03, t+0.006);
    g.gain.exponentialRampToValueAtTime(0.0006, t+0.09);
    o.connect(g); g.connect(this.ambBus); o.start(t); o.stop(t+0.12);
  },
  thunder(){
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuffer(3); src.playbackRate.value = 0.4;
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 220;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.11, t+0.4); g.gain.exponentialRampToValueAtTime(0.001, t+2.8);
    src.connect(f); f.connect(g); g.connect(this.sfxBus); src.start(t); src.stop(t+2.8);
  },
  boom(){ // the 404 slam: a deep impact — sub drop + noise thud, music ducks
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = "sine";
    o.frequency.setValueAtTime(165, t); o.frequency.exponentialRampToValueAtTime(33, t+0.55);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.55, t+0.015); g.gain.exponentialRampToValueAtTime(0.001, t+0.95);
    o.connect(g); g.connect(this.sfxBus); o.start(t); o.stop(t+1);
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuffer(0.5); src.playbackRate.value = 0.5;
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 320;
    const ng = ctx.createGain(); ng.gain.setValueAtTime(0.3, t); ng.gain.exponentialRampToValueAtTime(0.001, t+0.45);
    src.connect(f); f.connect(ng); ng.connect(this.sfxBus); src.start(t); src.stop(t+0.5);
    const o2 = ctx.createOscillator(); o2.type = "sine";
    o2.frequency.setValueAtTime(98, t+0.16); o2.frequency.exponentialRampToValueAtTime(40, t+0.5);
    const g2 = ctx.createGain(); g2.gain.setValueAtTime(0, t+0.16);
    g2.gain.linearRampToValueAtTime(0.28, t+0.19); g2.gain.exponentialRampToValueAtTime(0.001, t+0.7);
    o2.connect(g2); g2.connect(this.sfxBus); o2.start(t+0.16); o2.stop(t+0.75);
    this.duck(0.75, 1.5);
  },
  footstep(run){
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuffer(0.2);
    src.playbackRate.value = 0.8 + Math.random()*0.45; // variants: pitch ±, never the same twice
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 380 + Math.random()*200;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(run?0.075:0.05, t+0.016); g.gain.exponentialRampToValueAtTime(0.001, t+0.12);
    src.connect(f); f.connect(g); g.connect(this.sfxBus); src.start(t); src.stop(t+0.16);
    const th = ctx.createOscillator(); th.type = "sine";
    th.frequency.setValueAtTime(88, t); th.frequency.exponentialRampToValueAtTime(50, t+0.09);
    const tg = ctx.createGain(); tg.gain.setValueAtTime(run?0.026:0.016, t);
    tg.gain.exponentialRampToValueAtTime(0.001, t+0.1);
    th.connect(tg); tg.connect(this.sfxBus); th.start(t); th.stop(t+0.12);
  },
  whoosh(){
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuffer(0.7); src.playbackRate.value = 1.4;
    const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.Q.value = 1.1;
    f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(2100, t+0.32);
    f.frequency.exponentialRampToValueAtTime(420, t+0.6);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.22, t+0.14); g.gain.linearRampToValueAtTime(0, t+0.6);
    src.connect(f); f.connect(g); g.connect(this.sfxBus); src.start(t); src.stop(t+0.65);
    this.duck(0.5, 0.7);
  },
  paperCatch(){
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime;
    for (let i=0;i<3;i++){
      const src = ctx.createBufferSource(); src.buffer = this.noiseBuffer(0.15);
      src.playbackRate.value = 1.6 + Math.random()*0.8;
      const f = ctx.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 2400;
      const g = ctx.createGain(); const tt = t + i*0.07;
      g.gain.setValueAtTime(0, tt); g.gain.linearRampToValueAtTime(0.10, tt+0.015);
      g.gain.exponentialRampToValueAtTime(0.001, tt+0.11);
      src.connect(f); f.connect(g); g.connect(this.sfxBus); src.start(tt); src.stop(tt+0.13);
    }
    const th = ctx.createOscillator(); th.type = "sine";
    th.frequency.setValueAtTime(120, t+0.14); th.frequency.exponentialRampToValueAtTime(42, t+0.5);
    const tg = ctx.createGain(); tg.gain.setValueAtTime(0, t+0.14);
    tg.gain.linearRampToValueAtTime(0.22, t+0.17); tg.gain.exponentialRampToValueAtTime(0.001, t+0.55);
    th.connect(tg); tg.connect(this.sfxBus); th.start(t+0.14); th.stop(t+0.6);
  },
  chime(near01){
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    // the goal-proximity cue is NO LONGER a music-box twinkle (that
    // twinkle was part of the anime sound). Near a letter she now
    // hears one soft, low BELL hum — the clock tower's pitch, far
    // away — swelling slightly as she closes in. It is in the
    // haunted palette: a bell, nothing else.
    if (!this.ctx || this.muted || this.cheerful) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 700; f.connect(this.ambBus);
    [[98, 0.05], [196.4, 0.028]].forEach(([fq, gv0])=>{
      const o = ctx.createOscillator(); o.type = "sine"; o.frequency.value = fq;
      const g = ctx.createGain(); const gv = gv0 * (0.3 + near01 * 0.9);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gv, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0006, t + 1.6);
      o.connect(g); g.connect(f); o.start(t); o.stop(t + 1.7);
    });
  },
  letterChime(n){
    // LETTER PICKUP — the one allowed effect: a single soft, quiet
    // tone, and for its moment it is the ONLY sound — the music dips
    // away under it (MusicSys.dip) and comes back after it fades.
    // No jingle, no rising scale, the same tone for every letter.
    if (!this.ctx || this.muted) return;
    if (typeof MusicSys !== "undefined") MusicSys.dip(1.5);
    const ctx = this.ctx, t = ctx.currentTime + 0.02;
    const o = ctx.createOscillator(); o.type = "sine"; o.frequency.value = 392;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.05, t + 0.09);
    g.gain.exponentialRampToValueAtTime(0.0006, t + 1.3);
    o.connect(g); g.connect(this.sfxBus); o.start(t); o.stop(t + 1.4);
  },
  woof(){
    return; // REMOVED — one sound at a time: this layered on top of the music (see buildAmbience)
    // THE DOG, on the ending: two soft, low woofs — a short
    // lowpassed saw burst that drops in pitch, never loud.
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t0 = ctx.currentTime;
    [0, 0.3].forEach(off => {
      const t = t0 + off;
      const o = ctx.createOscillator(); o.type = "sawtooth";
      o.frequency.setValueAtTime(175, t); o.frequency.exponentialRampToValueAtTime(95, t + 0.16);
      const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 520;
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.11, t + 0.03); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      o.connect(f); f.connect(g); g.connect(this.sfxBus); o.start(t); o.stop(t + 0.24);
    });
  },
  setRain(on){
    this.raining = on;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.rainGain.gain.cancelScheduledValues(t);
    this.rainGain.gain.setValueAtTime(this.rainGain.gain.value, t);
    this.rainGain.gain.linearRampToValueAtTime(on?0.085:0.0, t+2.5);
  },
  update(dt){
    if (!this.ctx || this.muted || !this.started) return;
    /* ONE SOUND AT A TIME: there are no timed layers left to fire.
       The old update() ran the drop timer (a high sine "plip" every
       0.06-0.36s — the "ti ti ti"), plus whisper / creak / bell /
       crow / moan / howl / thunder / heartbeat timers, all stacked
       over the music. Every one is deleted. The only job left here
       is keeping the one recorded track in step with the town. */
    if (typeof MusicSys !== "undefined") MusicSys.refresh();
  }
};
document.addEventListener("visibilitychange", ()=>{
  if (!AudioSys.ctx) return;
  const t = AudioSys.ctx.currentTime;
  AudioSys.master.gain.cancelScheduledValues(t);
  AudioSys.master.gain.setValueAtTime(AudioSys.master.gain.value, t);
  AudioSys.master.gain.linearRampToValueAtTime(document.hidden ? 0 : (AudioSys.muted?0:AudioSys.volume*0.8), t+0.5);
});
/* =====================================================================
   MUSIC — real recorded tracks, not synthesis. Streamed with plain
   <audio> elements routed through the music bus, so nothing is
   decoded up front and no file is even requested until the player
   turns Sound on. Four tracks:
     title   — "Hiraeth" by Scott Buckley (CC BY 4.0), title screen
     haunted — "Paranoid Truth" by Tsorthan Grove (CC0), exploring
     lurking — "A lurking evil" by congusbongus (CC0), the layer
               that crossfades in as the Eraser closes in
     ending  — "Hymn to the Dawn" by Scott Buckley (CC BY 4.0),
               once HOME is restored (and in the living town)
   Every change is a setTargetAtTime fade with a ~1s constant, so a
   crossfade lands over 2–3 seconds — never sudden, never loud.
   ===================================================================== */
const MusicSys = {
  els: null, mode: "title", applied: false, menace: 0, pauseTimers: {},
  dipUntil: 0, dipStart: 0, dipSched: false, dipTimer: null, curWant: null,
  /* letter-tone dip shape: the music falls to DIP_FLOOR x its wanted
     gain in DIP_DOWN seconds (haunted 0.8 x 0.04 = 0.032 — near
     silence, well under 0.15), holds there for the whole tone, then
     ramps back to the exact wanted gain over DIP_UP seconds. */
  DIP_DOWN: 0.1, DIP_UP: 0.9, DIP_FLOOR: 0.04,
  /* dipF is COMPUTED from the audio clock on every read, never
     stored: a stored value only changed when a frame happened to
     run refresh(), so on a slow renderer it went stale mid-dip
     (0.892 while the tone played) and stale mid-recovery (0.793
     seconds after the tone ended). As a pure function of
     ctx.currentTime it is exact whenever anything reads it. */
  get dipF(){ return this.dipFactorAt(AudioSys.ctx ? AudioSys.ctx.currentTime : 0); },
  dipFactorAt(now){
    if (!this.dipUntil || now < this.dipStart) return 1;
    if (now < this.dipStart + this.DIP_DOWN) return 1 - (1 - this.DIP_FLOOR) * ((now - this.dipStart) / this.DIP_DOWN);
    if (now < this.dipUntil) return this.DIP_FLOOR;
    if (now < this.dipUntil + this.DIP_UP) return this.DIP_FLOOR + (1 - this.DIP_FLOOR) * ((now - this.dipUntil) / this.DIP_UP);
    return 1;
  },
  BASE: { title: 0.6, haunted: 0.8, lurking: 0.72, ending: 0.85 },
  ensure(){
    if (this.els || !AudioSys.ctx) return;
    const ctx = AudioSys.ctx;
    const mk = src => {
      const el = new Audio();
      // START-LAG FIX: preload "none" — a track's file is fetched only
      // when the game first reaches it (loadTrack). Before, all four
      // files (~5MB) burst-downloaded the moment Sound was turned on.
      el.src = src; el.loop = true; el.preload = "none";
      const sn = ctx.createMediaElementSource(el);
      const g = ctx.createGain(); g.gain.value = 0;
      sn.connect(g); g.connect(AudioSys.musicBus);
      return { el, g, ld: false };
    };
    this.els = {
      title: mk("assets/music-title.mp3"),
      haunted: mk("assets/music-haunted.mp3"),
      lurking: mk("assets/music-lurking.mp3"),
      ending: mk("assets/music-ending.mp3")
    };
  },
  loadTrack(k){
    const tr = this.els && this.els[k];
    if (tr && !tr.ld){ tr.ld = true; try { tr.el.load(); } catch(e){} }
  },
  desired(){
    try {
      if (typeof IS_HOME_PATH !== "undefined" && IS_HOME_PATH) return "ending";
      if (typeof quest !== "undefined" && quest.home) return "ending";
      if (typeof state !== "undefined" && state.mode && state.mode !== "title") return "haunted";
    } catch(e){}
    return "title";
  },
  /* ONE SOUND AT A TIME: as the Eraser closes in, the lurking track
     does not layer OVER the haunted track — it REPLACES it. mix goes
     0 -> 1 with menace, and the two gains always sum from the same
     mix, so there is never a moment with both tracks up together
     (outside the crossfade itself, which is the replacement moving). */
  lurkingMix(){ return clamp((this.menace - 0.25) / 0.6, 0, 1); },
  computeWant(mode){
    const mix = mode === "haunted" ? this.lurkingMix() : 0;
    return {
      title: mode === "title" ? this.BASE.title : 0,
      haunted: mode === "haunted" ? this.BASE.haunted * (1 - mix) : 0,
      lurking: mode === "haunted" ? this.BASE.lurking * mix : 0,
      ending: mode === "ending" ? this.BASE.ending : 0
    };
  },
  applyWants(tc){
    if (!this.els || !this.curWant || !AudioSys.ctx) return;
    const t = AudioSys.ctx.currentTime;
    /* While a dip envelope is scheduled it OWNS the gain params:
       a setTargetAtTime here (setMenace calls in every frame) would
       cancel the envelope's ramps and restart the approach with a
       long time constant — that crawl was why the music barely
       ducked under the letter tone. curWant is already updated by
       the caller; the post-dip resync applies it. */
    if (this.dipSched && t < this.dipUntil + this.DIP_UP) return;
    for (const k in this.els){
      this.els[k].g.gain.setTargetAtTime(this.curWant[k] * this.dipF, t, tc);
    }
  },
  refresh(){
    this.setMode(this.desired(), false);
    /* The letter-tone dip no longer lives here: dip() schedules the
       whole envelope on the audio timeline, so it runs exactly on
       the audio clock even if frames stall for seconds. This is
       only the belt-and-braces resync, in case the dip's own
       setTimeout was throttled past the end of the envelope. */
    if (this.dipSched && AudioSys.ctx && AudioSys.ctx.currentTime >= this.dipUntil + this.DIP_UP + 0.1){
      this.dipSched = false;
      if (this.dipTimer){ clearTimeout(this.dipTimer); this.dipTimer = null; }
      this.applyWants(0.3);
    }
  },
  dip(sec){
    if (!AudioSys.ctx) return;
    const now = AudioSys.ctx.currentTime;
    this.dipStart = now; this.dipUntil = now + sec;
    if (!this.els || !this.curWant) return;
    /* Schedule the ENTIRE dip on the Web Audio timeline, per track:
       anchor at the current value, linear-ramp to FLOOR x want in
       DIP_DOWN, hold at the floor until the tone ends, then
       linear-ramp back to the exact wanted gain, arriving DIP_UP
       after the hold. The audio clock runs this no matter how
       slowly frames render — the tone is the only sound for its
       whole duration, and the music returns to its precise
       baseline (haunted ~0.795) with nothing left degraded. */
    this.dipSched = true;
    for (const k in this.els){
      const p = this.els[k].g.gain, base = this.curWant[k] || 0;
      try {
        p.cancelScheduledValues(now);
        p.setValueAtTime(p.value, now);
        p.linearRampToValueAtTime(base * this.DIP_FLOOR, now + this.DIP_DOWN);
        p.linearRampToValueAtTime(base * this.DIP_FLOOR, this.dipUntil);
        p.linearRampToValueAtTime(base, this.dipUntil + this.DIP_UP);
      } catch(e){}
    }
    if (this.dipTimer) clearTimeout(this.dipTimer);
    this.dipTimer = setTimeout(()=>{
      this.dipTimer = null; this.dipSched = false;
      this.applyWants(0.3); // settle on the current wants if menace moved during the dip
    }, (sec + this.DIP_UP + 0.15) * 1000);
  },
  setMode(mode, force){
    if (mode === this.mode && this.applied && !force) return;
    this.mode = mode;
    if (!AudioSys.ctx || AudioSys.muted){ this.applied = false; return; }
    this.ensure(); if (!this.els) return;
    this.applied = true;
    this.curWant = this.computeWant(mode);
    const want = this.curWant;
    for (const k in this.els){
      const tr = this.els[k];
      if (this.pauseTimers[k]){ clearTimeout(this.pauseTimers[k]); this.pauseTimers[k] = null; }
      if (want[k] > 0 || (k === "lurking" && mode === "haunted")){
        // the lurking track stays loaded and playing (at gain 0 while
        // mix is 0) for the whole hunt, so the replacement crossfade
        // is only ever gain movement — it can never be caught paused
        this.loadTrack(k);
        if (tr.el.paused){ const p = tr.el.play(); if (p && p.catch) p.catch(()=>{}); }
      } else {
        const el = tr.el;
        this.pauseTimers[k] = setTimeout(()=>{ try { el.pause(); } catch(e){} }, 3600);
      }
    }
    this.applyWants(1.0); // ~2-3s crossfade: one track falls as the other rises
  },
  setMenace(m){
    this.menace = m;
    if (!this.els || !AudioSys.ctx || AudioSys.muted || this.mode !== "haunted") return;
    this.curWant = this.computeWant("haunted");
    const tr = this.els.lurking;
    if (this.curWant.lurking > 0.01 && tr.el.paused){ // never let a stale pause timer silence the incoming track
      if (this.pauseTimers.lurking){ clearTimeout(this.pauseTimers.lurking); this.pauseTimers.lurking = null; }
      this.loadTrack("lurking");
      const p = tr.el.play(); if (p && p.catch) p.catch(()=>{});
    }
    this.applyWants(0.9);
  },
  onMuteChange(){
    if (!AudioSys.ctx) return;
    if (AudioSys.muted){
      this.applied = false;
      if (!this.els) return;
      const t = AudioSys.ctx.currentTime;
      for (const k in this.els){
        const tr = this.els[k];
        tr.g.gain.setTargetAtTime(0, t, 0.25);
        if (this.pauseTimers[k]) clearTimeout(this.pauseTimers[k]);
        const el = tr.el;
        this.pauseTimers[k] = setTimeout(()=>{ try { el.pause(); } catch(e){} }, 1200);
      }
    } else this.setMode(this.desired(), true);
  }
};

"use strict";
/* =====================================================================
   FOUR ZERO FOUR — The Last Visitor, THE ANIMATED WORLD.
   No photos, no stills, no video anywhere in this build. The world is
   a real animated town rendered live in 3D: houses with lit windows,
   tiled roofs, a vermilion gate, stone lanterns, one street, a shrine
   stair, one great tree — and Nao herself, a real animated character
   with a walk cycle (legs, arms, bobbing coat, fluttering scarf,
   swinging brass lantern) who walks through it. The one interaction
   is the walk itself, played by moving only — WASD / arrows /
   touch stick: tree, mailbox, gate, then the void, where the giant
   404 slams in and flips to FOUND. One score, warm rain and wind
   (AudioSys, script 1), silent until the visitor starts it.
   ===================================================================== */
const state = { mode: "title", started: false };
/* THE GAME ALWAYS STARTS HAUNTED — ON EVERY ADDRESS. Each visit
   opens on the broken town: maroon fog, dead lamps, silent streets,
   the Eraser watching, and the four letters of HOME still lost.
   The cheerful city is never handed over by the address (an earlier
   build treated / and /home as "already home" and skipped straight
   to it — that shortcut is gone). It is earned in play only: collect
   H, O, M, E and place them at the Town Entrance, and quest.home
   (placeLetters) brings the cheerful city back. IS_HOME_PATH stays
   as the single switch the rest of the game reads for that earned
   state alongside quest.home — and it is always false here, so no
   path, not even / or /home, can skip the collection. */
/* THE TOWN IS GROWN FROM THE WRONG ADDRESS: a hash of the path the
   visitor typed seeds the town — the house colours rotate, the
   weather (rain strength) and fog thickness shift, and the blood
   moon hangs in a slightly different place — so two different wrong
   URLs grow two visibly different towns. The entrance sign, the
   station departure board and the market stalls are all named from
   the path's own letters. */
function pathHash(s){ let h = 2166136261; for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
const PATH_SEED = pathHash(BROKEN_PATH || "/");
const SEED_ROT = PATH_SEED % 7;
const SEED_RAIN = 0.55 + (PATH_SEED % 45) / 100;
const SEED_MOON = ((PATH_SEED >> 3) % 5) - 2;
const SEED_FOG = 0.9 + ((PATH_SEED >> 5) % 26) / 100;
/* SECURITY: the slug comes from the visitor-controlled path, so
   it is reduced to slug characters only (letters, digits, hyphen,
   underscore, space) before it is used anywhere — in canvas sign
   text, in the entrance name, and in the map's SVG title. Nothing
   path-derived can carry markup into the page. */
const TOWN_SLUG = ((brokenSlug() || "hometown").replace(/[^a-zA-Z0-9\-_ ]/g, "").trim() || "hometown").slice(0, 12);
const WELCOME_TEXT = "WELCOME TO /" + TOWN_SLUG;
/* the quest (broken paths only): find H, O, M, E — one by one, each
   in a different quarter of the expanded town. Every letter found
   lights a quarter of the town and turns it a quarter more
   beautiful; all four, and the town — and the Eraser — transform
   fully, and the gate opens onto the void. */
const quest = { found: [], home: false, chimeTimer: 0 };
const LETTER_ORDER = ["h", "o", "m", "e"];
function lettersFound(){ return quest.found.length; }
function allFound(){ return quest.found.length >= 4; }
function currentLetter(){ return LETTER_ORDER[quest.found.length] || null; }

/* ---------- grades laid over the world, with a living flicker:
   lantern flames never sit perfectly still ---------- */
let warmLevel = 0, sunLevel = 0, sunCur = 0, lanternLevel = 0, warmCur = 0, lanternCur = 0;
function setWarm(v){ warmLevel = v; }
function setSun(v){ sunLevel = v; }
function setLanternGlow(v){ lanternLevel = clamp(v, 0, 1); }
function applyGrades(t, dt){
  const d = (dt == null ? 0.016 : dt), k = 1 - Math.exp(-d * 2.4);
  const flick = REDUCED ? 1 : 0.93 + 0.045 * Math.sin(t * 11.3) + 0.025 * Math.sin(t * 23.7 + 1.7);
  warmCur = lerp(warmCur, warmLevel, k);
  lanternCur = lerp(lanternCur, lanternLevel, k);
  $("filmWarm").style.opacity = String(clamp(warmCur * 0.9 * flick, 0, 1));
  sunCur = lerp(sunCur, sunLevel, k);
  $("filmSun").style.opacity = String(clamp(sunCur, 0, 1));
  $("lanternGlow").style.opacity = String(clamp(lanternCur * 0.85 * flick, 0, 1));
}

/* =====================================================================
   THE WORLD — built once, animated every frame.
   Street runs along Z: south end z=+18, the gate at z=-22.
   Progress 0..1 maps z = lerp(18, -21.5, progress).
   ===================================================================== */
const SOUTH_Z = 18, NORTH_Z = -21.5;
const progToZ = p => lerp(SOUTH_Z, NORTH_Z, p);
let renderer = null, scene3 = null, camera = null;
/* camera rig — persistent vectors the title, Explore and void
   cameras all share. These MUST exist before boot() touches them:
   without them boot throws "camPos is not defined", the render
   loop never starts, and the town stays a flat black canvas. */
const camPos = new THREE.Vector3(2.3, 4.8, 17.8);
const camLook = new THREE.Vector3(0, 1.5, -8);
const _va = new THREE.Vector3();
const _vb = new THREE.Vector3();
let sunLight = null, moonLight = null, hemi = null, fogColor = null;
let windowsAll = [], lampGlows = [], lampBulbs = [], leafMats = [];
let eraserHeadMat = null, eraserLight = null, eraserGlowMat = null, eraserPetals = [], lampOnT = 0, lampOnTarget = 0;
/* the four letters in the world: world = the lantern in situ,
   carried = the small copy that floats beside Nao once found */
let letters3D = {}, letterWorlds = [];
const letterState = { h: { got: false, slot: 0 }, o: { got: false, slot: 1 }, m: { got: false, slot: 2 }, e: { got: false, slot: 3 } };
/* the neighbours — people and pets who only exist in the living
   town at /home. Built always, visible only there. */
let npcs = [];
/* the transformation: 0 = the dead town (dark maroon fog, dead lamps,
   the Eraser hunting), 1 = the beautiful town (warm light, lifted
   fog, the Eraser become petals and light). It turns the moment the
   E is found, and it turns slowly — over seconds, in front of you. */
let beauty = 0, beautyTarget = 0;
/* --- collisions, entrances, cheerful repaint (all added for the fix pass) ---
   colliders: solid AABBs for every building. resolveCollisions pushes
   Nao (or the camera) out along the nearest face, so she SLIDES around
   a house and can never walk through one or be followed inside.
   cheerMats: every registered material repaints dead->cheerful purely
   from the locked palette (#12090c / #f1e6d6 / #ff5c61 / #9dff7a) and
   its tints and shades — maroon when haunted, green-and-colour when
   FOUND. The change is driven by `beauty` in tickWorld. */
let colliders = [], entranceMarkers = [], letterBeams = [], doorGlowMats = [];
let cheerMats = [];
function regCheer(mat, cheerHex){ cheerMats.push({ mat, dead: mat.color.clone(), cheer: new THREE.Color(cheerHex) }); return mat; }
function addCollider(cx, cz, hw, hd){ colliders.push({ minX: cx - hw, maxX: cx + hw, minZ: cz - hd, maxZ: cz + hd }); }
function resolveCollisions(p, r, vel, step){
  for (let it = 0; it < 2; it++) for (const c of colliders){
    const nx = clamp(p.x, c.minX, c.maxX), nz = clamp(p.z, c.minZ, c.maxZ);
    const dx = p.x - nx, dz = p.z - nz, d2 = dx * dx + dz * dz;
    if (d2 > r * r) continue;
    if (d2 > 1e-6){
      const d = Math.sqrt(d2);
      p.x = nx + dx / d * r; p.z = nz + dz / d * r;
      if (vel) projectVel(vel, dx / d, dz / d, r - d, step);
    }
    else {
      const l = p.x - c.minX, rt = c.maxX - p.x, tp = p.z - c.minZ, bt = c.maxZ - p.z;
      const m = Math.min(l, rt, tp, bt);
      if (m === l){ if (vel) projectVel(vel, -1, 0, p.x - (c.minX - r), step); p.x = c.minX - r; }
      else if (m === rt){ if (vel) projectVel(vel, 1, 0, (c.maxX + r) - p.x, step); p.x = c.maxX + r; }
      else if (m === tp){ if (vel) projectVel(vel, 0, -1, p.z - (c.minZ - r), step); p.z = c.minZ - r; }
      else { if (vel) projectVel(vel, 0, 1, (c.maxZ + r) - p.z, step); p.z = c.maxZ + r; }
    }
  }
}
/* GAP-SHAKE FIX helper: on a wall contact, remove the velocity
   component pointing INTO that wall, so she slides along it instead
   of re-penetrating and being pushed back out every substep — the
   fight that shook her in the narrow between-house gaps. The
   removal is capped at the velocity the push itself represents
   (amount / step): a real hit (push = the full penetration) removes
   the full into-wall component, a graze removes a graze's worth,
   and it can never add speed — so a deep push-out stays a one-time
   nudge of her position, never a launch. Called per collider, with
   that collider's own exact normal, so two colliders whose pushes
   nearly cancel (the stair edge + a lantern corner in the east gap)
   can't cook up a misleading combined direction. */
function projectVel(vel, nx, nz, amount, step){
  const vn = vel.x * nx + vel.z * nz;
  if (vn < 0){
    const cut = Math.min(-vn, amount / step);
    vel.x += nx * cut; vel.z += nz * cut;
  }
}
/* a CLEAR entrance for a landmark: a warm lit glow at the door, a
   bobbing phosphor arrow above it, a glowing ring on the ground and
   a small light — visible from down the street, in both towns */
function makeEntrance(x, z){
  const g = new THREE.Group();
  const dg = new THREE.MeshStandardMaterial({ color: 0x3a2a20, emissive: 0xffd9a0, emissiveIntensity: 0.7 });
  doorGlowMats.push(dg);
  const glow = glowSprite(3.4, 0.5); glow.position.y = 1.6; g.add(glow);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.62, 4),
    new THREE.MeshStandardMaterial({ color: 0x9dff7a, emissive: 0x9dff7a, emissiveIntensity: 1.6 }));
  cone.rotation.x = Math.PI; cone.position.y = 3.1; g.add(cone);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.78, 24),
    new THREE.MeshBasicMaterial({ color: 0x9dff7a, transparent: true, opacity: 0.65, side: THREE.DoubleSide, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.06; g.add(ring);
  const li = new THREE.PointLight(0xffd9a0, 0.7, 7); li.position.y = 1.8; g.add(li);
  g.position.set(x, 0, z);
  entranceMarkers.push({ g, cone, ring, ph: x * 1.7 + z });
  return g;
}
/* the cheerful town's flowers and grass tufts: hidden while haunted,
   they grow (scale with beauty) as the green floods in */
function buildFlowers(){
  flowerGroup = new THREE.Group();
  const cols = [0x9dff7a, 0xf1e6d6, 0xff5c61, 0xd8f7a8, 0xffc9a8, 0xb8ec7f];
  for (let i = 0; i < 130; i++){
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.06 + Math.random() * 0.05, 6, 5),
      new THREE.MeshStandardMaterial({ color: cols[i % cols.length], emissive: cols[i % cols.length], emissiveIntensity: 0.35, roughness: 0.8 }));
    const lane = i % 3;
    const x = lane === 0 ? (Math.random() < 0.5 ? -1 : 1) * (4.3 + Math.random() * 1.6) : (Math.random() - 0.5) * 24;
    const z = lane === 0 ? 15 - Math.random() * 36 : (Math.random() - 0.5) * 10 + (lane === 1 ? 1 : 9);
    m.position.set(x, 0.1, z);
    flowerGroup.add(m);
    if (i % 2 === 0){
      const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.3, 5), new THREE.MeshStandardMaterial({ color: 0x4d8a2a, roughness: 1 }));
      tuft.position.set(x + 0.15, 0.15, z + 0.1);
      flowerGroup.add(tuft);
    }
  }
  flowerGroup.visible = false;
  scene3.add(flowerGroup);
}
let flowerGroup = null, cheerT = -1; // cheerT >= 0 while the transformation plays out in front of her
/* ---------- THE ENDING, STAGED — one gradual transformation for
   BOTH ways home (the letters placed at the Town Entrance, or
   Skip game). endingT counts sim-seconds since placeLetters ran;
   tickWorld drives beauty, the window light wave, the lamplighter,
   the signs and the on-screen address repair from its progress
   over ENDING_DUR seconds. Nothing about the Happy City arrives
   in one frame any more: no instant palette swap, no all-at-once
   windows, no vanished Eraser, no silent URL change. ---------- */
const ENDING_DUR = 10;
let endingT = -1, endingBeautyFrom = 0, endingStep = 0, endingToCity = false;
let endingWinQueue = [], endingWinLit = 0;
let addrFrames = [], lampRaiseSm = 0, voidPending = -1; // voidPending: sim-seconds until the void, set only when the transformation COMPLETES
/* --- THE SCARY TOWN (step 1 of the upgrade): the blood moon, the
   red eyes, the crows, the palace, the iron town gate, the haunted
   tree's dead branches. All of it lives only while the town is
   haunted: every one of these is driven by `beauty` in tickWorld —
   as the letters come home the moon pales, the eyes stop opening,
   the crows leave, and the dead branches are lost in green leaves. */
let bloodMoonMat = null, bloodMoonGlow = null, bloodMoon = null;
let redEyes = []; // { g, off, onDur, period, blink } — pairs of red eyes that open in the dark, then vanish
let crows = [];   // { g, wl, wr, mode, spot, from, to, ft, fdur, wait, ph }
let gateDoorL = null, gateDoorR = null, gateCreakT = 4; // the big iron town gate, and its creak
let palaceWinMats = [];
let manorWins = [], manorSwapT = 26; // THE MANOR (the old palace, reworked): lit windows with flat silhouette figures — see buildPalace / tickManor
let naoHeading = Math.PI, turnVel = 0, speedSm = 0; // camera-relative walk state: her facing angle, eased turn rate (for the bank/head-lead), eased speed
let gateSign = null, plateSign = null, entranceSign = null, fountainMat = null, eraser = null, eraserMats = [], eraserTag = null, cat = null, catTail = null;
let flipSigns = []; // the in-world "404 / NOT FOUND" signs, flipped to FOUND at the end of the ending (see runEndingBeats)
let eraserRefs = null, eraserHeading = 0, eraserPhase = 0, eraserSpdSm = 0, eraserLeanSm = 0, eraserHemSm = 0, eraserArmSm = 0; // the hunter's own gait state
let deadTrees = []; // haunted dead trees, swaying stiffly in tickScary
let fogBanks = []; // slow 3D fog banks drifting through the streets
let gateSprL = null, gateSprR = null, gateOpenSm = 0; // the iron gate doors ride heavy springs, not raw sines; gateOpenSm = how far Nao's approach has opened them
const gustAt = t => clamp(0.62 + 0.38 * Math.sin(t * 0.43 + 1.7) * Math.sin(t * 0.19 + 0.4) + 0.22 * Math.sin(t * 1.31), 0.12, 1.15); // one shared wind: gusts rise and fall over ~30s
let treeTop = null, eBranch = null, eFloat = null, eFloatLight = null;
let eMode = "branch", eFloatT = 0; // branch | falling | carried | hidden
let lampLevel = 0.12, lampTarget = 0.12;
let rainPts = null, rainPos = null, rainAmt = 0, rainTarget = 0;
let ripples = [], rippleTimer = 0;
let holeGroup = null, holeLetters = [], holeActive = false, holeFade = 0;
const naoRefs = {};

function canvasTex(w, h, draw){
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d"); draw(g, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.encoding = THREE.sRGBEncoding;
  return { c, g, tex };
}
function makeSign(w, h, bg, fg, fontPx){
  const s = canvasTex(w, h, (g)=>{
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = fg; g.lineWidth = 6; g.strokeRect(10, 10, w-20, h-20);
    g.fillStyle = fg; g.font = "900 " + fontPx + "px Georgia, serif";
    g.textAlign = "center"; g.textBaseline = "middle";
  });
  s.setText = txt => {
    const g = s.g;
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = fg; g.lineWidth = 6; g.strokeRect(10, 10, w-20, h-20);
    g.fillStyle = fg; g.font = "900 " + fontPx + "px Georgia, serif";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(txt, w/2, h/2 + 4);
    s.tex.needsUpdate = true;
  };
  return s;
}
/* ===== STEP 1B — "a drawing being erased": toon + hatch + ink =====
   3-tone toon shading everywhere std() is used, a pencil-hatching
   texture generated in code (diagonal strokes, denser in shadow via
   the toon steps), and inverted-hull ink outlines with a hand-drawn
   line boil (~10 steps/sec in the vertex shader, off when reduced
   motion). All geometry stays generated; outlines are GPU work. */
const _toonGrad = (()=>{ const d = new Uint8Array([80, 165, 255]); const t = new THREE.DataTexture(d, 3, 1, THREE.LuminanceFormat); t.minFilter = THREE.NearestFilter; t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true; return t; })();
const _hatchTex = (()=>{ const c = document.createElement("canvas"); c.width = 128; c.height = 128; const g = c.getContext("2d");
  g.fillStyle = "#ffffff"; g.fillRect(0,0,128,128); g.strokeStyle = "rgba(20,16,20,0.55)"; g.lineWidth = 1.4;
  for (let i = -128; i < 256; i += 7){ g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 64, 128); g.stroke(); }
  g.strokeStyle = "rgba(20,16,20,0.30)";
  for (let i = -128; i < 256; i += 13){ g.beginPath(); g.moveTo(i + 64, 0); g.lineTo(i, 128); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping; return t; })();
function std(color, opts){
  const o = opts || {};
  const m = new THREE.MeshToonMaterial({ color, gradientMap: _toonGrad });
  if (o.emissive != null){ m.emissive = new THREE.Color(o.emissive); m.emissiveIntensity = o.emissiveIntensity != null ? o.emissiveIntensity : 1; }
  if (o.transparent) m.transparent = true;
  if (o.opacity != null) m.opacity = o.opacity;
  m.userData.isToon = true;
  return m;
}
/* ink outline: an inverted hull in a boil shader. One material per
   thickness; uTime is stepped at 10Hz in JS so the boil is GPU-cheap
   and frozen under reduced motion. */
const _boilMats = [];
function inkMat(thick){
  const uniforms = { uTime: { value: 0 }, uThick: { value: thick }, uBoil: { value: REDUCED ? 0 : 1 } };
  const mat = new THREE.ShaderMaterial({
    uniforms, side: THREE.BackSide,
    vertexShader: "uniform float uTime; uniform float uThick; uniform float uBoil;\nvoid main(){ float b = sin(position.y*38.0 + uTime*17.0) * 0.35 + sin(position.x*29.0 + uTime*23.0) * 0.35 + sin(position.z*33.0 - uTime*13.0) * 0.3; vec3 p = position + normal * (uThick + b * 0.006 * uBoil); gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }",
    fragmentShader: "void main(){ gl_FragColor = vec4(0.03, 0.04, 0.05, 1.0); }"
  });
  _boilMats.push(uniforms);
  return mat;
}
function addInkOutline(mesh, thick){
  if (!mesh || !mesh.geometry) return null;
  /* An outline is itself a Mesh sharing the same geometry. It must
     never be outlined, and a mesh must never be outlined twice:
     THREE r128 traverse() runs its callback BEFORE reading the
     children list, so adding an outline inside a traverse callback
     makes the traversal descend into the new outline, outline THAT,
     and recurse until the stack overflows — which then made every
     renderer.render() throw the same RangeError on the deep chain
     left behind, so the town never drew (flat fog only). */
  if (mesh.userData && mesh.userData.isInkOutline) return null;
  if (mesh.children && mesh.children.some(c => c.userData && c.userData.isInkOutline)) return null;
  const o = new THREE.Mesh(mesh.geometry, inkMat(thick || 0.022));
  o.userData.isInkOutline = true;
  o.raycast = function(){};
  mesh.add(o);
  return o;
}
/* jittered ink edges for buildings (EdgesGeometry, vertices nudged
   once at build — never rebuilt per frame) */
function addInkEdges(mesh, opacity){
  if (!mesh || !mesh.geometry) return null;
  try {
    const eg = new THREE.EdgesGeometry(mesh.geometry, 24);
    const pos = eg.attributes.position;
    for (let i = 0; i < pos.count; i++){
      pos.setXYZ(i, pos.getX(i) + (Math.sin(i * 12.9898) * 0.5) * 0.02, pos.getY(i) + (Math.sin(i * 78.233) * 0.5) * 0.02, pos.getZ(i) + (Math.sin(i * 37.719) * 0.5) * 0.02);
    }
    const lines = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: 0x0a161c, transparent: true, opacity: opacity == null ? 0.5 : opacity }));
    mesh.add(lines);
    return lines;
  } catch(e){ return null; }
}
function box(w, h, d, mat, x, y, z){
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x || 0, y || 0, z || 0);
  return m;
}
/* a NAMEPLATE: a big, high-contrast sign — bone capitals on near-black,
   red-ruled — that ALWAYS faces the camera (a sprite), ignores the fog,
   and hangs over its landmark. Readable from across the town, in both
   towns, so nobody ever has to guess where anything is. */
let nameplates = [];
function makeNameplate(text, x, y, z, w){
  const s = canvasTex(1024, 192, (g)=>{
    g.fillStyle = "#17090d"; g.fillRect(0, 0, 1024, 192);
    g.strokeStyle = "#ff5c61"; g.lineWidth = 8; g.strokeRect(10, 10, 1004, 172);
    g.strokeStyle = "#f1e6d6"; g.lineWidth = 3; g.strokeRect(24, 24, 976, 144);
    g.fillStyle = "#f1e6d6"; g.font = "900 92px Georgia, serif";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(text, 512, 100);
  });
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: s.tex, fog: false, depthWrite: false }));
  sp.scale.set(w, w * 192 / 1024, 1);
  sp.position.set(x, y, z);
  scene3.add(sp); nameplates.push({ sp, w });
  return sp;
}
function glowSprite(scale, opacity){
  const s = canvasTex(128, 128, (g)=>{
    const gr = g.createRadialGradient(64, 64, 2, 64, 64, 62);
    gr.addColorStop(0, "rgba(255,160,125,0.9)"); gr.addColorStop(0.4, "rgba(255,92,97,0.35)"); gr.addColorStop(1, "rgba(255,92,97,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  });
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: s.tex, transparent: true, opacity: opacity == null ? 0.75 : opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
  sp.scale.set(scale, scale, 1);
  return sp;
}

function buildWorld(){
  const cv = $("gl");
  renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, powerPreference: "high-performance", stencil: false });
  renderer.setPixelRatio((typeof IS_TOUCH !== "undefined" && IS_TOUCH) || Math.min(window.innerWidth, window.innerHeight) < 500 ? 1 : Math.min(window.devicePixelRatio || 1, 1.25)); // START-SHAKE FIX: everyone starts at a capped ratio (1.25 desktop, 1 phones) — the first seconds show the WHOLE town in the title vista / fly-over, the heaviest view of the session, and full 1.5 DPR fill-rate there is what made those frames hitch in Chrome. The ratio is set ONCE here and never resized during the opening seconds (see the auto-quality grace in uLoop).
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputEncoding = THREE.sRGBEncoding;
  scene3 = new THREE.Scene();
  fogColor = new THREE.Color(0x050d12); // DARKER NIGHT: a near-black teal sky — the town reads by lantern and lamp pools, not by ambient wash
  scene3.background = fogColor;
  scene3.fog = new THREE.FogExp2(fogColor, 0.03);
  camera = new THREE.PerspectiveCamera(46, innerWidth / Math.max(innerHeight, 1), 0.3, 220); // near = 0.3: with the glide path kept clear of every roof (see __introCam), nothing ever crosses the near plane — no roof slab can clip across the screen
  camera.position.set(7, 4.5, 24);

  hemi = new THREE.HemisphereLight(0x5f8296, 0x0d1a20, 0.30); scene3.add(hemi);
  moonLight = new THREE.DirectionalLight(0x9fd0e8, 0.24); // cold blue moonlight; warmth comes only from the lamps moonLight.position.set(9, 20, 8); scene3.add(moonLight);
  /* STEP 1B: cool rim light from the moon — silhouettes lift
     off the fog from behind, the Sable/Inside edge (dimmed with
     the darker night: edges still read, nothing glows) */
  const rimLight = new THREE.DirectionalLight(0xbfe6ff, 0.55); rimLight.position.set(-6, 14, -22); scene3.add(rimLight);
  const rimLight2 = new THREE.DirectionalLight(0x7fb8d8, 0.22); rimLight2.position.set(14, 6, -10); scene3.add(rimLight2);
  sunLight = new THREE.DirectionalLight(0xff8a66, 0); sunLight.position.set(-7, 11, -16); scene3.add(sunLight);

  /* ----- THE BLOOD MOON — a huge red moon low over the haunted
     town, north-east, big enough to feel wrong. It hangs over the
     palace and the station. As the town turns cheerful it drains
     to a pale bone disc and its glow dies (tickWorld, via beauty):
     there is no blood moon over the cheerful city. ----- */
  bloodMoon = new THREE.Group();
  bloodMoonMat = new THREE.MeshBasicMaterial({ color: 0xdfe8ec, fog: false });
  const bmDisc = new THREE.Mesh(new THREE.CircleGeometry(8.2, 40), bloodMoonMat); // HUGE and low: the manor behind the station is silhouetted against it from most of the town
  bloodMoon.add(bmDisc);
  // dark patches on its face — craters, or something worse
  const bmSpotMat = new THREE.MeshBasicMaterial({ color: 0xafc3c9, fog: false, transparent: true, opacity: 0.55 });
  [[-2.5, 2.0, 2.0], [3.0, -1.1, 1.5], [0.7, 3.6, 1.1], [-1.2, -3.4, 1.7]].forEach(([sx, sy, sr])=>{
    const sp2 = new THREE.Mesh(new THREE.CircleGeometry(sr, 18), bmSpotMat);
    sp2.position.set(sx, sy, 0.02); bloodMoon.add(sp2);
  });
  bloodMoonGlow = glowSprite(38, 0.3); bloodMoonGlow.material.color.setHex(0x9fd4e2); bloodMoon.add(bloodMoonGlow);
  bloodMoon.position.set(2 + SEED_MOON * 1.6, 14.5, -48);
  bloodMoon.lookAt(0, 3, 10);
  scene3.add(bloodMoon);

  /* ----- ground & the wet street ----- */
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(120, 170), regCheer(std(0x0f2129), 0x3d7a24)); // cheerful: green grass (a shade of the phosphor)
  ground.rotation.x = -Math.PI / 2; ground.position.z = -6; scene3.add(ground);
  const streetMat = new THREE.MeshPhongMaterial({ color: 0x13242c, shininess: 90, specular: 0x2c5a66 }); // wet teal-slate street
  regCheer(streetMat, 0x9a8a68); // cheerful: warm bone-stone street
  const street = new THREE.Mesh(new THREE.PlaneGeometry(7.4, 96), streetMat);
  street.rotation.x = -Math.PI / 2; street.position.set(0, 0.02, -3); scene3.add(street);
  // puddles catching the light
  const pudMat = new THREE.MeshPhongMaterial({ color: 0x16303a, shininess: 160, specular: 0xcf9a5a, transparent: true, opacity: 0.85 }); // puddles catch warm amber lamp reflections regCheer(pudMat, 0xbfd9a0);
  [[-1.6, 12, 1.5], [1.9, 4, 1.1], [-1.2, -4, 1.8], [1.5, -12, 1.3], [0.4, -18, 1.6], [-2.0, -8.5, 0.9]].forEach(([x, z, r])=>{
    const p = new THREE.Mesh(new THREE.CircleGeometry(r, 22), pudMat);
    p.rotation.x = -Math.PI / 2; p.position.set(x, 0.035, z); p.scale.y = 0.55; scene3.add(p);
  });
  // kerb lines
  [-3.85, 3.85].forEach(x=>{
    const k = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 96), std(0x2e1d23));
    k.rotation.x = -Math.PI / 2; k.position.set(x, 0.03, -3); scene3.add(k);
  });

  /* ----- houses: bodies, tiled roofs, doors, windows that light up ----- */
  const wallCols = [0x2c3e46, 0x35494f, 0x27363e, 0x3d4a44, 0x2f4148, 0x44524b, 0x24333b]; // haunted walls: cold teal-slate, silhouettes in the moonlight
  const roofMat = std(0x1f1218), roofMat2 = std(0x4a2320); regCheer(roofMat, 0x8a4a38); regCheer(roofMat2, 0x5d7f33);
  const pathMat = std(0x2e1d23); regCheer(pathMat, 0xc9b98f); // pale bone paths to every door
  function makeHouse(side, z, w, h, d, ci){
    const g = new THREE.Group();
    /* STEP 1B storybook: no perfect boxes — every house leans a
       little and its walls taper toward the top (a 4-sided tapered
       prism instead of a cube), roofs sit crooked with an overhang */
    const lean = Math.sin(ci * 2.7) * 0.022;
    g.rotation.z = lean;
    const wall = std(wallCols[(ci + SEED_ROT) % wallCols.length]);
    regCheer(wall, [0xe9dcbc, 0xaed98a, 0xf2b0a4, 0xd6eaa8, 0xf6e7c9, 0x9fd47e, 0xeec39a][(ci + SEED_ROT) % 7]); // cheerful: every house repaints a different palette tint
    const taper = 0.93 + (ci % 3) * 0.025;
    const wallMesh = new THREE.Mesh(new THREE.CylinderGeometry(Math.SQRT1_2 * taper, Math.SQRT1_2, h, 4, 1), wall);
    wallMesh.rotation.y = Math.PI / 4; wallMesh.scale.set(w, 1, d); wallMesh.position.y = h / 2;
    g.add(wallMesh); addInkEdges(wallMesh, 0.45);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.86, h * 0.42, 4), ci % 3 === 0 ? roofMat2 : roofMat);
    roof.position.y = h + h * 0.21; roof.position.x = Math.sin(ci * 1.9) * 0.09;
    roof.rotation.y = Math.PI / 4; roof.rotation.z = Math.sin(ci * 3.1) * 0.045; // crooked roof
    roof.scale.set(1.08, 1, d / w * 1.08); g.add(roof); addInkEdges(roof, 0.35);
    g.add(box(0.42, 0.95, 0.42, std(0x2a1a20), w * 0.22, h + h * 0.3, -d * 0.12)); // a chimney on every roof — crows need somewhere to sit
    const chim = g.children[g.children.length - 1]; chim.rotation.z = Math.sin(ci * 2.2) * 0.08;
    const faceX = side > 0 ? -w / 2 - 0.03 : w / 2 + 0.03;
    const door = box(0.06, 1.7, 0.95, std(0x241419), faceX, 0.85, 0.4);
    g.add(door);
    // a CLEAR entrance on every house: a lit doorway frame in warm
    // bone (it brightens as the town turns cheerful) + a pale path
    const dgMat = new THREE.MeshStandardMaterial({ color: 0x3a2a20, emissive: 0xffc98a, emissiveIntensity: 0.25 });
    doorGlowMats.push(dgMat);
    const sx = side > 0 ? -1 : 1, fx2 = faceX + sx * 0.02;
    g.add(box(0.05, 0.14, 1.2, dgMat, fx2, 1.82, 0.4));
    g.add(box(0.05, 1.8, 0.12, dgMat, fx2, 0.9, -0.14));
    g.add(box(0.05, 1.8, 0.12, dgMat, fx2, 0.9, 0.94));
    const path = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.05), pathMat);
    path.rotation.x = -Math.PI / 2;
    path.position.set(side > 0 ? -(w / 2 + 1.25) : (w / 2 + 1.25), 0.045, 0.4);
    g.add(path);
    const rows = h > 3.6 ? 2 : 1;
    const frameMat = std(0x1c2a30);
    for (let r = 0; r < rows; r++) for (let i = 0; i < 2; i++){
      const wm = new THREE.MeshStandardMaterial({ color: 0x120a0e, roughness: 0.4, metalness: 0.1, emissive: 0x000000 });
      const win = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.8), wm);
      const wy = 1.5 + r * 1.7, wz = -d / 2 + 0.8 + i * (d - 1.6);
      win.position.set(faceX + (side > 0 ? -0.01 : 0.01), wy, wz);
      win.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
      g.add(win); windowsAll.push(wm);
      /* STEP 1B: a real window frame + crooked shutters on the face */
      const fx3 = faceX + (side > 0 ? -0.045 : 0.045);
      const fr = box(0.05, 0.94, 0.78, frameMat, fx3, wy, wz); g.add(fr);
      const shL = box(0.04, 0.8, 0.26, frameMat, fx3, wy, wz - 0.55); shL.rotation.x = Math.sin(ci + i) * 0.1; g.add(shL);
      const shR = box(0.04, 0.8, 0.26, frameMat, fx3, wy, wz + 0.55); shR.rotation.x = Math.cos(ci + r) * 0.1; g.add(shR);
    }
    g.position.set(side * (6.4 + w / 2), 0, z);
    scene3.add(g);
    addCollider(side * (6.4 + w / 2), z, w / 2, d / 2); // SOLID: she slides around it, never through
    return g;
  }
  const houseSpec = [
    [-1, 13.5, 3.4, 3.1, 4.2], [1, 12.5, 3.8, 4.3, 4.6], [-1, 8.0, 3.2, 2.8, 3.8], [1, 7.0, 3.4, 3.4, 4.0],
    [-1, 2.5, 3.9, 4.6, 4.4], [1, 1.5, 3.3, 3.0, 4.2], [-1, -3.0, 3.4, 3.6, 4.0], [1, -4.5, 3.7, 4.1, 4.5],
    [-1, -8.5, 3.3, 3.2, 3.9], [1, -10.0, 3.5, 3.5, 4.1], [-1, -13.5, 3.8, 4.4, 4.4], [1, -15.5, 3.4, 3.1, 4.0],
    [-1, -18.5, 3.4, 3.4, 4.2], [1, -20.0, 3.6, 3.9, 4.3]
  ];
  houseSpec.forEach((s, i)=> makeHouse(s[0], s[1], s[2], s[3], s[4], i));
  /* ----- THE BIGGER TOWN: the main street is only the spine now.
     A west alley runs to the great tree, an east market lane and a
     shrine lane branch off it — dead ends, turns and shuttered shops,
     so the glowing E takes real searching to find. All of it is the
     same one street system: free walking, no loading, no second world. */
  const alleyWall = std(0x38222b), alleyWall2 = std(0x42282e); regCheer(alleyWall, 0xd9e6ae); regCheer(alleyWall2, 0xf0d9ae);
  function alleyHouse(x, z, w, h, d, faceSouth, ci){
    const g = new THREE.Group();
    g.add(box(w, h, d, ci % 2 ? alleyWall : alleyWall2, 0, h/2, 0));
    const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w,d)*0.78, h*0.4, 4), roofMat);
    roof.position.y = h + h*0.2; roof.rotation.y = Math.PI/4; g.add(roof);
    const wm = new THREE.MeshStandardMaterial({ color: 0x120a0e, roughness: 0.4, emissive: 0x000000 });
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.78), wm);
    win.position.set(0, 1.55, faceSouth ? d/2 + 0.02 : -d/2 - 0.02);
    if (!faceSouth) win.rotation.y = Math.PI;
    g.add(win); windowsAll.push(wm);
    const dg2 = new THREE.MeshStandardMaterial({ color: 0x3a2a20, emissive: 0xffc98a, emissiveIntensity: 0.25 });
    doorGlowMats.push(dg2);
    const fz2 = (faceSouth ? d / 2 : -d / 2) + (faceSouth ? 0.02 : -0.02);
    g.add(box(1.1, 0.13, 0.05, dg2, 0, 1.78, fz2));
    g.add(box(0.12, 1.75, 0.05, dg2, -0.55, 0.88, fz2));
    g.add(box(0.12, 1.75, 0.05, dg2, 0.55, 0.88, fz2));
    g.add(box(0.95, 1.7, 0.06, std(0x241419), 0, 0.85, faceSouth ? d / 2 - 0.01 : -d / 2 + 0.01));
    const pth2 = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 2.4), pathMat);
    pth2.rotation.x = -Math.PI / 2;
    pth2.position.set(0, 0.045, faceSouth ? d / 2 + 1.2 : -(d / 2 + 1.2));
    g.add(pth2);
    g.position.set(x, 0, z); scene3.add(g);
    addCollider(x, z, w / 2, d / 2);
  }
  // west alley (z = 6, running west from the street to the tree)
  alleyHouse(-8.5, 1.8, 3.4, 3.2, 3.6, true, 1); alleyHouse(-12.5, 1.8, 3.6, 4.0, 3.8, true, 2);
  alleyHouse(-12.8, 10.4, 3.4, 2.9, 3.6, false, 3); alleyHouse(-13.5, -2.8, 3.8, 3.5, 3.8, false, 4); // set back / relocated: the gap between the main-street houses at z 13.5 and z 8 stays WALKABLE — no alley house plugs it
  alleyHouse(-17.5, 1.8, 3.4, 3.7, 3.6, true, 5); alleyHouse(-17.5, 10.4, 3.4, 3.1, 3.6, false, 6);
  // east market lane (z = -2, running east)
  alleyHouse(16.5, -9.8, 3.6, 3.4, 3.8, true, 7); alleyHouse(12.8, -6.6, 3.4, 4.2, 3.6, true, 8); // set back: the gap between the main-street houses at z -4.5 and z -10 stays WALKABLE
  alleyHouse(9.0, 2.2, 3.6, 3.0, 3.8, false, 9); alleyHouse(14.0, 2.2, 3.8, 3.6, 3.8, false, 10);
  // east shrine lane (z = -14) + north cross-street houses
  alleyHouse(9.0, -18.4, 3.6, 3.8, 3.8, true, 11); alleyHouse(13.5, -18.4, 3.4, 3.3, 3.6, true, 12);
  alleyHouse(9.0, -9.8, 3.6, 3.2, 3.8, false, 13); alleyHouse(-8.5, -16.5, 3.6, 3.9, 3.8, true, 14);
  alleyHouse(-12.5, -16.5, 3.4, 3.0, 3.6, true, 15); alleyHouse(-8.5, -8.0, 3.6, 3.4, 3.8, false, 16);
  // alley ground: same wet stone, narrower
  const alleyMat = new THREE.MeshPhongMaterial({ color: 0x201218, shininess: 80, specular: 0x452630 }); regCheer(alleyMat, 0x8f8062);
  [[-11.5, 6, 24, 4.6], [11, -2, 15, 4.6], [11, -14, 15, 4.6], [-10.5, -12, 14, 4.4]].forEach(([x, z, w, d])=>{
    const a = new THREE.Mesh(new THREE.PlaneGeometry(w, d), alleyMat);
    a.rotation.x = -Math.PI/2; a.position.set(x, 0.025, z); scene3.add(a);
  });
  // market stalls in the east lane — shuttered, striped canvas, no people
  [[7.6, -5.2], [11.8, -5.4], [16.4, -5.2]].forEach(([x, z], i)=>{
    const g = new THREE.Group();
    g.add(box(2.2, 0.9, 1.2, std(0x2e2019), 0, 0.45, 0));
    const can = box(2.5, 0.08, 1.6, std(i % 2 ? 0x5a3038 : 0x54404a), 0, 1.65, 0); can.rotation.x = 0.18; g.add(can);
    [-1.05, 1.05].forEach(px=> g.add(box(0.09, 1.65, 0.09, std(0x241a16), px, 0.82, 0.6)));
    g.position.set(x, 0, z); scene3.add(g);
  });
  // the market stalls trade under names built from the wrong
  // address's own letters — every typo names its own shops
  [[7.6, -5.2, TOWN_SLUG.toUpperCase() + " STORES"], [11.8, -5.4, "CAFE " + TOWN_SLUG.toUpperCase()]].forEach(([sx, sz, sname])=>{
    const ss = makeSign(1024, 256, "#1d0d11", "#f1e6d6", 76); ss.setText(sname);
    const sm = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 0.58), new THREE.MeshBasicMaterial({ map: ss.tex }));
    sm.position.set(sx, 2.05, sz); scene3.add(sm);
    const smb = sm.clone(); smb.rotation.y = Math.PI; smb.position.set(sx, 2.05, sz - 0.03); scene3.add(smb);
  });
  // NO window is lit before the letter is found. The town starts
  // dead: dark glass everywhere, dead lamps, maroon fog. Every light
  // in this town is earned by finding the letters (see onLetterFound).

  /* ----- street lamps: DEAD until the town transforms ----- */
  const poleMat = std(0x1a1013);
  [[-4.3, 9], [4.3, 3], [-4.3, -3], [4.3, -9], [-4.3, -15]].forEach(([x, z])=>{
    const g = new THREE.Group();
    g.add(box(0.14, 3.4, 0.14, poleMat, 0, 1.7, 0));
    g.add(box(0.5, 0.1, 0.1, poleMat, x > 0 ? -0.22 : 0.22, 3.35, 0));
    const bulbMat = new THREE.MeshStandardMaterial({ color: 0x2a1a20, emissive: 0xff8a5c, emissiveIntensity: 0 });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), bulbMat);
    bulb.position.set(x > 0 ? -0.45 : 0.45, 3.22, 0); g.add(bulb);
    lampBulbs.push(bulbMat);
    const glow = glowSprite(2.6, 0); glow.position.copy(bulb.position); g.add(glow);
    lampGlows.push(glow.material);
    g.position.set(x, 0, z);
    scene3.add(g);
    addCollider(x, z, 0.24, 0.24); // SOLID: the lamp post blocks her like everything else — she slides around it, never through
  });

  /* ----- the recording-ink gate at the north end, sign: 404 ----- */
  const verm = std(0x8e2f36), vermD = std(0x5f1f26);
  const gate = new THREE.Group();
  [-2.6, 2.6].forEach(x=>{
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 5.6, 12), verm);
    p.position.set(x, 2.8, 0); gate.add(p);
  });
  gate.add(box(7.6, 0.42, 0.5, verm, 0, 5.5, 0));
  gate.add(box(6.4, 0.34, 0.42, vermD, 0, 4.35, 0));
  gateSign = makeSign(512, 256, "#1d0d11", "#f1e6d6", 150);
  gateSign.setText("404");
  const signMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 1.15),
    new THREE.MeshBasicMaterial({ map: gateSign.tex }));
  signMesh.position.set(0, 4.35, 0.26); gate.add(signMesh);
  const signBack = signMesh.clone(); signBack.rotation.y = Math.PI; signBack.position.z = -0.26; gate.add(signBack);
  gate.position.set(0, 0, -22);
  scene3.add(gate);

  /* ----- the great tree, west side, with the glowing letter E ----- */
  const tree = new THREE.Group();
  const trunkMat = std(0x2e1c18);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.85, 4.6, 10), trunkMat);
  trunk.position.y = 2.3; tree.add(trunk);
  [[0.9, 4.6, 0.2, 0.5], [-0.8, 4.9, -0.3, -0.45], [0.1, 5.2, 0.7, 0.15]].forEach(([x, y, z, rz])=>{
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.24, 2.3, 8), trunkMat);
    b.position.set(x, y, z); b.rotation.z = rz; tree.add(b);
  });
  /* THE HAUNTED TREE, properly dead: a crown of twisted, bare,
     clawing branches reaching out of the leaf-mass in every
     direction — gnarled limbs, thin twig fingers, exposed roots
     gripping the ground, and a black hollow in the trunk. While
     the town is haunted the leaves shrink back (tickWorld) and
     these branches ARE the tree; the E glows in among them. When
     the town turns, green leaves swell and swallow them. */
  const deadMat = std(0x1d1210);
  [[1.6, 5.6, 0.4, -1.0, 0.3], [-1.7, 5.9, -0.5, 1.05, -0.2], [0.4, 6.3, 1.3, -0.25, 0.95], [-0.5, 6.6, -1.2, 0.3, -1.0],
   [2.3, 6.4, -0.9, -1.25, -0.5], [-2.4, 6.8, 0.8, 1.3, 0.45], [0.9, 7.4, 0.2, -0.5, 0.15], [-1.1, 7.6, -0.3, 0.55, -0.3]].forEach(([x, y, z, rz, rx])=>{
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.11, 2.6, 6), deadMat);
    b.position.set(x, y, z); b.rotation.z = rz; b.rotation.x = rx; tree.add(b);
    const tw = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.035, 1.3, 5), deadMat);
    tw.position.set(x + Math.sin(rz) * -1.2, y + 1.15, z + Math.sin(rx) * 1.1);
    tw.rotation.z = rz * 1.5; tw.rotation.x = rx * 1.4; tree.add(tw);
  });
  [[-0.8, 0.35], [0.75, -0.3], [0.2, 0.85], [-0.3, -0.8]].forEach(([x, z], ri)=>{
    const root = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.16, 1.5, 6), trunkMat);
    root.position.set(x, 0.28, z); root.rotation.z = (ri % 2 ? -1 : 1) * 1.15; root.rotation.x = z * 0.7; tree.add(root);
  });
  const hollow = new THREE.Mesh(new THREE.CircleGeometry(0.3, 14), new THREE.MeshBasicMaterial({ color: 0x050203 }));
  hollow.position.set(0.18, 1.7, 0.78); hollow.rotation.x = -0.12; tree.add(hollow);
  treeTop = new THREE.Group();
  const leafMat = std(0x2a1a20), leafMat2 = std(0x33202a);
  leafMats = [leafMat, leafMat2];
  [[0, 6.4, 0, 2.3], [1.7, 5.7, 0.5, 1.7], [-1.8, 5.9, -0.4, 1.8], [0.6, 7.3, -0.8, 1.6], [-1.0, 7.1, 0.9, 1.5]].forEach(([x, y, z, r], i)=>{
    const s = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 12), i % 2 ? leafMat2 : leafMat);
    s.position.set(x, y, z); s.scale.y = 0.82; treeTop.add(s);
  });
  tree.add(treeTop);
  // the E lantern, hanging in the branches
  eBranch = new THREE.Group();
  const eTex = canvasTex(128, 160, (g)=>{
    g.fillStyle = "#ff5c61"; g.fillRect(0, 0, 128, 160);
    g.strokeStyle = "#5f1f26"; g.lineWidth = 8; g.strokeRect(6, 6, 116, 148);
    g.fillStyle = "#2a0a0e"; g.font = "900 104px Georgia, serif";
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("E", 64, 86);
  });
  const eMesh = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.66, 0.52),
    new THREE.MeshStandardMaterial({ color: 0xff5c61, emissive: 0xff5c61, emissiveIntensity: 1.5, map: eTex.tex }));
  eBranch.add(eMesh);
  const eGlow = glowSprite(3.0, 0.85); eBranch.add(eGlow);
  const eLight = new THREE.PointLight(0xff5c61, 1.1, 11); eBranch.add(eLight);
  const cord = box(0.03, 1.1, 0.03, trunkMat, 0, 0.85, 0); eBranch.add(cord);
  eBranch.position.set(1.15, 4.55, 0.35); eBranch.scale.setScalar(2.1); // E is HUGE — unmissable in the branches, and it pulses (tickWorld)
  tree.add(eBranch);
  tree.position.set(11.5, 0, 8.5); // THE GREAT TREE — south-east, per the HOMETOWN outline
  scene3.add(tree);
  scene3.add(makeEntrance(9.9, 8.5));
  // E's own light beam, at the lantern's real world spot in the branches
  const eBeamG = new THREE.Group();
  const eBeamMat = new THREE.MeshBasicMaterial({ color: 0x9fd4e2, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const eBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.65, 13, 12, 1, true), eBeamMat);
  eBeam.position.y = 3.4; eBeamG.add(eBeam);
  const eRingMat = new THREE.MeshBasicMaterial({ color: 0x9dff7a, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false });
  const eRing = new THREE.Mesh(new THREE.RingGeometry(1.2, 1.55, 28), eRingMat);
  eRing.rotation.x = -Math.PI / 2; eRing.position.y = -4.45; eBeamG.add(eRing);
  eBeamG.position.set(12.65, 4.55, 8.85);
  scene3.add(eBeamG);
  letterBeams.push({ beamMat: eBeamMat, ringMat: eRingMat, ph: 4.2, eBeam: true, group: eBeamG });
  // the floating E — the same lantern, once she takes it down
  eFloat = new THREE.Group();
  const eMesh2 = eMesh.clone(); eFloat.add(eMesh2);
  eFloat.add(glowSprite(2.6, 0.8));
  eFloatLight = new THREE.PointLight(0xff5c61, 0.9, 9); eFloat.add(eFloatLight);
  eFloat.visible = false;
  scene3.add(eFloat);

  /* ----- shrine stair + stone lanterns + the cat, east side ----- */
  const stoneMat = std(0x4a3a40);
  for (let i = 0; i < 6; i++){
    const st = box(2.6 - i * 0.12, 0.22, 1.5, stoneMat, 5.6 + i * 0.34, 0.11 + i * 0.22, -2);
    scene3.add(st);
  }
  [[4.6, -0.6], [4.6, -3.4], [7.6, -0.6], [7.6, -3.4]].forEach(([x, z])=>{
    const g = new THREE.Group();
    g.add(box(0.3, 0.9, 0.3, stoneMat, 0, 0.45, 0));
    const lampBoxMat = new THREE.MeshStandardMaterial({ color: 0x2a1a20, emissive: 0xff8a5c, emissiveIntensity: 0 });
    const lampBox = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), lampBoxMat);
    lampBox.position.y = 1.15; g.add(lampBox);
    lampBulbs.push(lampBoxMat);
    g.add(box(0.6, 0.12, 0.6, stoneMat, 0, 1.42, 0));
    const gl2 = glowSprite(1.9, 0); gl2.position.y = 1.15; g.add(gl2);
    lampGlows.push(gl2.material);
    g.position.set(x, 0, z); scene3.add(g);
    addCollider(x, z, 0.3, 0.3); // SOLID: stone lanterns block her too
  });
  // the grey cat with one bell, sitting on the stair
  cat = new THREE.Group();
  const catMat = std(0x6a5a60);
  const cbody = new THREE.Mesh(new THREE.SphereGeometry(0.21, 12, 10), catMat); cbody.scale.set(1, 0.85, 1.25); cbody.position.y = 0.18; cat.add(cbody);
  const chead = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 10), catMat); chead.position.set(0, 0.38, 0.18); cat.add(chead);
  [[-0.09], [0.09]].forEach(([x])=>{
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.12, 6), catMat);
    ear.position.set(x, 0.52, 0.16); cat.add(ear);
  });
  const bell = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 8),
    new THREE.MeshStandardMaterial({ color: 0xff5c61, emissive: 0xa8323a, emissiveIntensity: 0.7 }));
  bell.position.set(0, 0.28, 0.3); cat.add(bell);
  catTail = box(0.06, 0.34, 0.06, catMat, 0, 0.3, -0.26); catTail.geometry.translate(0, 0.17, 0); cat.add(catTail);
  cat.position.set(6.1, 0.92, -1.6); cat.rotation.y = -0.7;
  scene3.add(cat);

  /* ----- the mailbox by the stair, plate: HOM_ ----- */
  const mb = new THREE.Group();
  mb.add(box(0.16, 1.05, 0.16, std(0x2a2226), 0, 0.52, 0));
  mb.add(box(0.95, 0.62, 0.6, std(0x3a2c30), 0, 1.3, 0));
  const mbRoof = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.98, 12, 1, false, 0, Math.PI), std(0x2c2024));
  mbRoof.rotation.z = Math.PI / 2; mbRoof.rotation.y = Math.PI / 2; mbRoof.position.y = 1.61; mb.add(mbRoof);
  plateSign = makeSign(256, 128, "#17090d", "#f1e6d6", 62);
  plateSign.setText("HOM_");
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.4), new THREE.MeshBasicMaterial({ map: plateSign.tex }));
  plate.position.set(0, 1.3, 0.315); mb.add(plate);
  // the mailbox carries the error too: a small red 404 tag on its post —
  // this box serves an address that does not exist yet
  const mbTag = makeSign(256, 128, "#2a0d10", "#ff5c61", 84);
  mbTag.setText("404");
  const mbTagMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.22), new THREE.MeshBasicMaterial({ map: mbTag.tex }));
  mbTagMesh.position.set(0, 0.62, 0.1); mbTagMesh.rotation.y = 0.15; mb.add(mbTagMesh);
  mb.position.set(3.6, 0, -6.6); mb.rotation.y = -0.35; addCollider(3.6, -6.6, 0.55, 0.4);
  scene3.add(mb);

  /* ----- HOMETOWN — the landmarks of the outline map -----
     North: Railway Station (H). West: Clock Tower (O).
     East: Post Office (M). South-east: the Great Tree (E, built
     above). Centre: the fountain square. South-west: the Town
     Entrance, where the letters are placed. South: the road out. */
  // the plaza + the east-west road through the square
  const plaza = new THREE.Mesh(new THREE.CircleGeometry(3.6, 26), alleyMat);
  plaza.rotation.x = -Math.PI / 2; plaza.position.set(0, 0.024, 0.5); scene3.add(plaza);
  const crossRoad = new THREE.Mesh(new THREE.PlaneGeometry(30, 4.2), alleyMat);
  crossRoad.rotation.x = -Math.PI / 2; crossRoad.position.set(0, 0.022, 0.5); scene3.add(crossRoad);
  // THE FOUNTAIN — centre of the square
  const fn = new THREE.Group();
  const basin = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.85, 0.55, 18), stoneMat);
  basin.position.y = 0.27; fn.add(basin);
  fountainMat = new THREE.MeshPhongMaterial({ color: 0x3a2530, shininess: 140, specular: 0x9a6a72, transparent: true, opacity: 0.6 });
  const fwater = new THREE.Mesh(new THREE.CircleGeometry(1.55, 18), fountainMat);
  fwater.rotation.x = -Math.PI / 2; fwater.position.y = 0.52; fn.add(fwater);
  fn.add(box(0.22, 1.1, 0.22, stoneMat, 0, 0.9, 0));
  const fball = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 10), stoneMat);
  fball.position.y = 1.6; fn.add(fball);
  fn.position.set(0, 0, 0.5); scene3.add(fn); addCollider(0, 0.5, 1.8, 1.8);
  /* COLLIDERS FOR EVERYTHING ELSE she could walk through — lamps,
     stone lanterns, market stalls, signposts and the shrine stair.
     Houses, the station, the mailbox, the fountain and the entrance
     pillars already have AABB colliders above; round things get
     circle blockers (pushed into the shared CIRCLE_BLOCKERS list,
     which the walk loop resolves with smooth sliding). */
  [[-4.3, 9], [4.3, 3], [-4.3, -3], [4.3, -9], [-4.3, -15]].forEach(([x, z])=> CIRCLE_BLOCKERS.push([x, z, 0.34])); // street lamps
  [[4.6, -0.6], [4.6, -3.4], [7.6, -0.6], [7.6, -3.4]].forEach(([x, z])=> CIRCLE_BLOCKERS.push([x, z, 0.4])); // stone lanterns by the stair
  [[7.6, -5.2], [11.8, -5.4], [16.4, -5.2]].forEach(([x, z])=> addCollider(x, z, 1.15, 0.8)); // market stalls
  addCollider(-4.6, -17.4, 1.8, 0.3);   // the station departure-board posts
  addCollider(5.55, -4.5, 0.3, 1.8);    // the post-office sign posts
  addCollider(6.3, -2.2, 2.0, 0.55);    // the shrine stair itself — kept to the steps' own footprint, so the house gap north of it (z 1.5 / z -4.5) stays walkable past its top step
  addCollider(2.6, -22, 0.32, 0.32); addCollider(-2.6, -22, 0.32, 0.32); // the 404 gate pillars
  CIRCLE_BLOCKERS.push([3.4, 15.2, 0.3]);  // the "To the Outside" signpost
  CIRCLE_BLOCKERS.push([9.4, 11.2, 0.3]);  // the Great Tree signpost
  // RAILWAY STATION — the terminus across the north end of the street
  const st = new THREE.Group();
  st.add(box(7.2, 3.6, 2.6, std(0x463038), 0, 1.8, 0));
  const sroof = new THREE.Mesh(new THREE.ConeGeometry(5.4, 1.8, 4), roofMat);
  sroof.position.y = 4.5; sroof.rotation.y = Math.PI / 4; sroof.scale.set(1, 1, 0.45); st.add(sroof);
  st.add(box(1.3, 2.2, 0.1, std(0x241419), 0, 1.1, 1.32));
  [-2.2, 2.2].forEach(x=>{
    const wm = new THREE.MeshStandardMaterial({ color: 0x120a0e, roughness: 0.4, emissive: 0x000000 });
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 1.1), wm);
    win.position.set(x, 2.1, 1.32); st.add(win); windowsAll.push(wm);
  });
  const stSign = makeSign(1024, 256, "#1d0d11", "#f1e6d6", 96); stSign.setText("RAILWAY STATION");
  const stSignMesh = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 1.2), new THREE.MeshBasicMaterial({ map: stSign.tex }));
  stSignMesh.position.set(0, 3.15, 1.34); st.add(stSignMesh);
  const stSignBack = stSignMesh.clone(); stSignBack.rotation.y = Math.PI; stSignBack.position.set(0, 3.15, -1.34); st.add(stSignBack); // reads correctly from behind too — never mirrored
  st.position.set(0, 0, -19.6); scene3.add(st); addCollider(0, -19.6, 3.7, 1.4); scene3.add(makeEntrance(0, -17.8));
  // the departure board is written from the wrong address itself:
  // the only train out of this town is named after the typo — and
  // it is, of course, delayed
  const depSign = makeSign(1024, 256, "#17090d", "#ffb59d", 54);
  depSign.setText("NEXT · " + TOWN_SLUG.toUpperCase() + " · DELAYED");
  const depPost = new THREE.Group();
  depPost.add(box(0.1, 1.5, 0.1, std(0x2e1c18), -1.7, 0.75, 0));
  depPost.add(box(0.1, 1.5, 0.1, std(0x2e1c18), 1.7, 0.75, 0));
  const depMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 0.95), new THREE.MeshBasicMaterial({ map: depSign.tex }));
  depMesh.position.y = 1.85; depPost.add(depMesh);
  const depBack = depMesh.clone(); depBack.rotation.y = Math.PI; depBack.position.set(0, 1.85, -0.02); depPost.add(depBack);
  depPost.position.set(-4.6, 0, -17.4); depPost.rotation.y = 0.3; scene3.add(depPost);
  // the rails behind it, running out of the fog both ways
  [-0.35, 0.35].forEach(dz=>{
    const r = box(34, 0.08, 0.12, std(0x33222b), 0, 0.1, -21.6 + dz); scene3.add(r);
  });
  for (let i = -8; i <= 8; i++) scene3.add(box(0.24, 0.05, 1.6, std(0x2e2019), i * 1.9, 0.05, -21.6));
  // CLOCK TOWER — west, its face set at ten past ten, stopped
  const ct = new THREE.Group();
  ct.add(box(1.7, 5.2, 1.7, std(0x3d2730), 0, 2.6, 0));
  ct.add(box(2.0, 0.3, 2.0, stoneMat, 0, 5.35, 0));
  const spire = new THREE.Mesh(new THREE.ConeGeometry(1.35, 2.2, 4), roofMat);
  spire.position.y = 6.6; spire.rotation.y = Math.PI / 4; ct.add(spire);
  const clockTex = canvasTex(128, 128, (g)=>{
    g.fillStyle = "#f1e6d6"; g.beginPath(); g.arc(64, 64, 58, 0, 7); g.fill();
    g.strokeStyle = "#2a1219"; g.lineWidth = 5; g.beginPath(); g.arc(64, 64, 55, 0, 7); g.stroke();
    g.lineWidth = 6; g.beginPath(); g.moveTo(64, 64); g.lineTo(64, 30); g.stroke();
    g.lineWidth = 5; g.beginPath(); g.moveTo(64, 64); g.lineTo(88, 72); g.stroke();
  });
  const clockFace = new THREE.Mesh(new THREE.CircleGeometry(0.62, 24), new THREE.MeshBasicMaterial({ map: clockTex.tex }));
  clockFace.position.set(0, 4.4, 0.87); ct.add(clockFace);
  const clockBack = clockFace.clone(); clockBack.rotation.y = Math.PI; clockBack.position.z = -0.87; ct.add(clockBack);
  const ctSign = makeSign(1024, 256, "#1d0d11", "#f1e6d6", 96); ctSign.setText("CLOCK TOWER");
  const ctSignMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 0.95), new THREE.MeshBasicMaterial({ map: ctSign.tex }));
  ctSignMesh.position.set(0, 1.05, 0.87); ct.add(ctSignMesh);
  const ctSignBack = ctSignMesh.clone(); ctSignBack.rotation.y = Math.PI; ctSignBack.position.set(0, 1.05, -0.87); ct.add(ctSignBack);
  ct.position.set(-12.5, 0, -6); scene3.add(ct); addCollider(-12.5, -6, 1.05, 1.05); scene3.add(makeEntrance(-11.1, -6));
  // POST OFFICE — the east house with the envelope plaque
  const poSign = makeSign(1024, 256, "#1d0d11", "#f1e6d6", 96); poSign.setText("POST OFFICE");
  // freestanding post sign in FRONT of the post office, clear of its
  // roof from every angle — big, double-sided, read from the street
  const poPost = new THREE.Group();
  poPost.add(box(0.12, 2.1, 0.12, std(0x2e1c18), -1.6, 1.05, 0));
  poPost.add(box(0.12, 2.1, 0.12, std(0x2e1c18), 1.6, 1.05, 0));
  const poMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.9, 0.98), new THREE.MeshBasicMaterial({ map: poSign.tex }));
  poMesh.position.y = 2.35; poPost.add(poMesh);
  const poMeshBack = poMesh.clone(); poMeshBack.rotation.y = Math.PI; poMeshBack.position.set(0, 2.35, -0.03); poPost.add(poMeshBack); // correct reading from both sides
  poPost.position.set(5.55, 0, -4.5); poPost.rotation.y = -Math.PI / 2; scene3.add(poPost);
  const envTex = canvasTex(128, 96, (g)=>{
    g.fillStyle = "#f1e6d6"; g.fillRect(0, 0, 128, 96);
    g.strokeStyle = "#8e2f36"; g.lineWidth = 5; g.strokeRect(6, 6, 116, 84);
    g.beginPath(); g.moveTo(6, 6); g.lineTo(64, 54); g.lineTo(122, 6); g.stroke();
  });
  const envMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.6), new THREE.MeshBasicMaterial({ map: envTex.tex }));
  envMesh.position.set(6.44, 1.45, -4.5); envMesh.rotation.y = -Math.PI / 2; scene3.add(envMesh); scene3.add(makeEntrance(6.0, -4.5));
  // TOWN ENTRANCE — south-west. Its sign has lost the town's name.
  const en = new THREE.Group();
  [-1.6, 1.6].forEach(x=> en.add(box(0.5, 3.2, 0.5, stoneMat, x, 1.6, 0)));
  en.add(box(5.6, 0.5, 0.6, stoneMat, 0, 3.3, 0));
  entranceSign = makeSign(1024, 256, "#1d0d11", "#f1e6d6", 62);
  entranceSign.setText(WELCOME_TEXT);
  const enMesh = new THREE.Mesh(new THREE.PlaneGeometry(4.9, 1.22), new THREE.MeshBasicMaterial({ map: entranceSign.tex }));
  enMesh.position.set(0, 3.3, 0.32); en.add(enMesh);
  const enBack = enMesh.clone(); enBack.rotation.y = Math.PI; enBack.position.z = -0.32; en.add(enBack);
  /* THE BIG GATE — the town gate itself: tall black IRON doors on
     the stone entrance arch, the way in and the way out of
     Hometown. Barred, spiked, and CLOSED: the doors meet in the
     middle and sway a finger's width on their hinges. When Nao
     comes near they CREAK and swing slowly open for her, and
     settle closed again behind her (tickScary). */
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x171114, roughness: 0.55, metalness: 0.65 });
  function ironDoor(sideSign){
    const pivot = new THREE.Group();
    pivot.position.set(1.6 * sideSign, 0, 0);
    const dir = -sideSign; // the panel reaches from its pillar toward the centre
    [0.18, 1.55, 2.92].forEach(hy => pivot.add(box(1.5, 0.09, 0.06, ironMat, dir * 0.78, hy, 0)));
    for (let bi = 0; bi < 6; bi++){
      pivot.add(box(0.055, 3.0, 0.055, ironMat, dir * (0.12 + bi * 0.27), 1.5, 0));
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.22, 6), ironMat);
      spike.position.set(dir * (0.12 + bi * 0.27), 3.12, 0); pivot.add(spike);
    }
    pivot.add(box(1.5, 0.07, 0.05, ironMat, dir * 0.78, 0.86, 0.035)); // a diagonal brace, near side
    return pivot;
  }
  gateDoorL = ironDoor(-1); gateDoorL.rotation.y = 0.02; en.add(gateDoorL); // CLOSED — the doors meet in the middle
  gateDoorR = ironDoor(1); gateDoorR.rotation.y = -0.02; en.add(gateDoorR); // they only creak open as Nao herself comes near (tickScary)
  // rust-red chains hanging from the arch beam, either side of the sign
  [-2.3, 2.3].forEach(cx2 => {
    for (let li = 0; li < 4; li++){
      const link = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.02, 6, 10), ironMat);
      link.position.set(cx2, 2.95 - li * 0.13, 0.1); link.rotation.y = (li % 2) * Math.PI / 2; en.add(link);
    }
  });
  en.position.set(-8, 0, 13.5); scene3.add(en); addCollider(-9.6, 13.5, 0.35, 0.35); addCollider(-6.4, 13.5, 0.35, 0.35); scene3.add(makeEntrance(-8, 12.1));
  // the road out — a signpost at the south end of the street
  const xp = new THREE.Group();
  xp.add(box(0.12, 1.7, 0.12, std(0x2e1c18), 0, 0.85, 0));
  const xs = makeSign(512, 256, "#1d0d11", "#f1e6d6", 50); xs.setText("TO THE OUTSIDE");
  const xsMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.95), new THREE.MeshBasicMaterial({ map: xs.tex }));
  xsMesh.position.y = 1.55; xp.add(xsMesh);
  const xsBack = xsMesh.clone(); xsBack.rotation.y = Math.PI; xsBack.position.z = -0.02; xp.add(xsBack);
  xp.position.set(3.4, 0, 15.2); xp.rotation.y = 0.25; scene3.add(xp);
  // a physical GREAT TREE sign at the tree's base, read from the street
  const gtSign = makeSign(1024, 256, "#1d0d11", "#f1e6d6", 96); gtSign.setText("GREAT TREE");
  const gtPost = new THREE.Group();
  gtPost.add(box(0.12, 1.5, 0.12, std(0x2e1c18), 0, 0.75, 0));
  const gtMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.85), new THREE.MeshBasicMaterial({ map: gtSign.tex }));
  gtMesh.position.y = 1.6; gtPost.add(gtMesh);
  const gtMeshBack = gtMesh.clone(); gtMeshBack.rotation.y = Math.PI; gtMeshBack.position.set(0, 1.6, -0.03); gtPost.add(gtMeshBack);
  gtPost.position.set(9.4, 0, 11.2); gtPost.rotation.y = 0.7; scene3.add(gtPost);
  /* NAMEPLATES over every landmark — huge, bone-on-dark, always
     facing the camera, fog-proof: the town labels itself */
  makeNameplate("RAILWAY STATION", 0, 6.6, -19.6, 8.0);
  makeNameplate("CLOCK TOWER", -12.5, 8.8, -6, 7.0);
  makeNameplate("POST OFFICE", 6.2, 4.9, -4.5, 7.0);
  makeNameplate("GREAT TREE", 11.5, 9.8, 8.5, 7.0);
  makeNameplate("TOWN ENTRANCE", -8, 5.4, 13.5, 7.5);

  /* ----- the Eraser: a tall grey figure that un-writes unfound pages ----- */
  eraser = new THREE.Group();
  const erMat = new THREE.MeshStandardMaterial({ color: 0x120a0d, roughness: 1, transparent: true, emissive: 0xff5c61, emissiveIntensity: 0 });
  eraserMats.push(erMat);
  const cloak = new THREE.Mesh(new THREE.ConeGeometry(0.62, 2.9, 12), erMat);
  cloak.position.y = 1.45; eraser.add(cloak);
  /* the hunter has a body now: two long arms on shoulder pivots
     that swing through his stalk and reach as he closes in, and a
     heavy hem at the cloak's base that trails and sways a beat
     behind his movement — he walks, he no longer glides. */
  function erArm(side){
    const sh = new THREE.Group(); sh.position.set(0.52 * side, 2.52, 0.04);
    /* STEP 1B: arms hang PAST his knees — longer, thinner, ending in
       long thin fingers that drag and leave erased streaks */
    const armMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.032, 2.05, 7), erMat); armMesh.position.y = -1.0; sh.add(armMesh);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), erMat);
    hand.scale.set(0.8, 1.3, 0.8); hand.position.set(0, -2.05, 0); sh.add(hand);
    for (let fi = 0; fi < 4; fi++){
      const fing = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.006, 0.42, 5), erMat);
      fing.position.set((fi - 1.5) * 0.035, -2.32, 0.01); fing.rotation.z = (fi - 1.5) * 0.09; sh.add(fing);
    }
    eraser.add(sh); return sh;
  }
  function erHem(pz){
    const hp = new THREE.Group(); hp.position.set(0, 0.85, pz);
    hp.add(box(0.85, 0.8, 0.05, erMat, 0, -0.4, 0));
    eraser.add(hp); return hp;
  }
  eraserRefs = { cloak, armL: erArm(-1), armR: erArm(1), hemF: erHem(0.42), hemB: erHem(-0.42) };
  eraserHeadMat = new THREE.MeshStandardMaterial({ color: 0x120a0d, roughness: 0.9, transparent: true, emissive: 0xff8a5c, emissiveIntensity: 0 });
  eraserMats.push(eraserHeadMat);
  const ehead = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), eraserHeadMat);
  ehead.scale.set(0.82, 1.05, 0.88); // a SMALL head on the tall body
  ehead.position.y = 3.0; ehead.rotation.z = 0.34; ehead.rotation.x = 0.18; // tilted at a wrong angle
  eraser.add(ehead);
  /* STEP 1B: where his face should be — a pale ERASED SMUDGE, a
     rubbed-out patch of paper where features were taken away */
  const smudgeFace = new THREE.Mesh(new THREE.CircleGeometry(0.17, 14),
    new THREE.MeshBasicMaterial({ color: 0xd9d2c2, transparent: true, opacity: 0.92, depthWrite: false }));
  smudgeFace.scale.set(0.85, 1.25, 1);
  smudgeFace.position.set(0.07, 3.02, 0.2); smudgeFace.rotation.z = 0.34;
  eraser.add(smudgeFace);
  eraser.scale.setScalar(1.12); // about 3x Nao's height — scale is the fear
  eraser.rotation.x = 0.06; // permanently hunched forward
  if (eraserRefs) eraserRefs.head = ehead;
  const erGlow = glowSprite(2.2, 0.16); erGlow.position.y = 1.6; eraser.add(erGlow);
  eraserGlowMat = erGlow.material;
  /* the light it will stand in once it is beautiful — off for now */
  eraserLight = new THREE.PointLight(0xff8a5c, 0, 9); eraserLight.position.y = 1.8; eraser.add(eraserLight);
  /* its coat of deleted pages, waiting to become petals: small
     planes held tight and invisible around the cloak. As beauty
     rises they open, warm, and drift like petals in still air. */
  const petalCols = [0xff5c61, 0xf1e6d6, 0xff8a7a];
  for (let i = 0; i < 24; i++){
    const pm = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.11),
      new THREE.MeshBasicMaterial({ color: petalCols[i % 3], transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
    const a = (i / 24) * Math.PI * 2, r = 0.55 + (i % 4) * 0.16;
    pm.position.set(Math.cos(a) * r, 0.5 + (i % 6) * 0.42, Math.sin(a) * r);
    pm.userData = { a, r, y: pm.position.y, sp: 0.3 + (i % 5) * 0.13, ph: i * 1.37 };
    eraser.add(pm); eraserPetals.push(pm);
  }
  eraser.position.set(-13, 0, 2);
  scene3.add(eraser);
  // the Eraser wears its number — it is the spirit of deleted 404 pages
  const tagTex = canvasTex(256, 128, (g)=>{
    g.clearRect(0, 0, 256, 128);
    g.fillStyle = "rgba(255,92,97,0.95)"; g.font = "900 84px Georgia, serif";
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("404", 128, 66);
  });
  eraserTag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tagTex.tex, transparent: true, opacity: 0.85, depthWrite: false }));
  eraserTag.scale.set(1.5, 0.75, 1); eraserTag.position.y = 3.65;
  eraser.add(eraserTag);

  /* ----- NOT FOUND notices: this is a 404 town, and it says so ----- */
  function notice(txt, fontPx, w){
    const s = makeSign(512, 256, "#170c10", "#f1e6d6", fontPx);
    s.setText(txt);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w || 1.7, (w || 1.7) / 2), new THREE.MeshBasicMaterial({ map: s.tex }));
    mesh.userData.sign = s; // kept so the ending can flip the notice to FOUND
    return mesh;
  }
  const n1 = notice("NOT FOUND", 96); n1.position.set(-6.34, 1.7, 3.0); n1.rotation.y = Math.PI / 2; scene3.add(n1);
  const n2 = notice("404", 150, 1.5); n2.position.set(6.34, 1.9, -8.5); n2.rotation.y = -Math.PI / 2; scene3.add(n2);
  const n3 = notice("NOT FOUND", 96); n3.position.set(-6.34, 1.7, -13.0); n3.rotation.y = Math.PI / 2; scene3.add(n3);
  // wooden signpost at the south end — the first thing a visitor reads
  const post = new THREE.Group();
  post.add(box(0.12, 1.7, 0.12, std(0x2e1c18), 0, 0.85, 0));
  const ps = makeSign(512, 256, "#1d0d11", "#f1e6d6", 62); ps.setText("404 · NOT FOUND");
  const psMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.95), new THREE.MeshBasicMaterial({ map: ps.tex }));
  psMesh.position.y = 1.55; post.add(psMesh);
  const psBack = psMesh.clone(); psBack.rotation.y = Math.PI; psBack.position.z = -0.02; post.add(psBack);
  post.position.set(4.3, 0, 11.5); post.rotation.y = -0.3;
  scene3.add(post);
  /* the street's own 404 signs are part of the ending: when the
     address is repaired they flip to FOUND with everything else,
     instead of staying "404 · NOT FOUND" in the Happy City */
  flipSigns = [{ sign: ps, to: "FOUND" }, { sign: n1.userData.sign, to: "FOUND" }, { sign: n2.userData.sign, to: "FOUND" }, { sign: n3.userData.sign, to: "FOUND" }];
  // 404 worn into the street itself, right where she starts walking
  const decalTex = canvasTex(512, 256, (g)=>{
    g.clearRect(0, 0, 512, 256);
    g.fillStyle = "rgba(241,230,214,0.55)"; g.font = "900 170px Georgia, serif";
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("404", 256, 134);
  });
  const decal = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.8),
    new THREE.MeshBasicMaterial({ map: decalTex.tex, transparent: true, opacity: 0.4, depthWrite: false }));
  decal.rotation.x = -Math.PI / 2; decal.position.set(0, 0.045, 12.5);
  scene3.add(decal);

  /* ----- the letters H, O, M: lanterns like the E, hidden in three
     other quarters of the compact town. The E registers itself
     from the tree pieces built above. ----- */
  letters3D = {
    h: makeLetterLantern("H", PLACES.h.x, PLACES.h.z),
    o: makeLetterLantern("O", PLACES.o.x, PLACES.o.z),
    m: makeLetterLantern("M", PLACES.m.x, PLACES.m.z),
    e: { world: eBranch, carried: eFloat }
  };

  /* ----- the neighbours: people and a dog. They exist only in the
     living town at /home — on a broken path the streets are empty. */
  buildFlowers();
  buildNeighbours();
  buildPalace();
  buildRedEyes();
  buildCrows();
  buildHauntedProps();

  buildNao();
  buildRain();
  buildDrift();
  buildFogBanks();
  buildHole();
}
/* a letter lantern, in the world and in miniature (carried) */
function makeLetterLantern(ch, x, z){
  const tex = canvasTex(128, 160, (g)=>{
    g.fillStyle = "#ff5c61"; g.fillRect(0, 0, 128, 160);
    g.strokeStyle = "#5f1f26"; g.lineWidth = 8; g.strokeRect(6, 6, 116, 148);
    g.fillStyle = "#2a0a0e"; g.font = "900 104px Georgia, serif";
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(ch, 64, 86);
  });
  const mat = ()=> new THREE.MeshStandardMaterial({ color: 0xff5c61, emissive: 0xff5c61, emissiveIntensity: 2.3, map: tex.tex });
  const world = new THREE.Group();
  world.add(new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.62, 1.3), mat()));
  const wGlow = glowSprite(6.8, 0.95); world.add(wGlow);
  const wLight = new THREE.PointLight(0xff5c61, 2.1, 17); world.add(wLight);
  // UNMISSABLE: a pulsing light beam into the sky + a glowing ring on
  // the ground — visible across town until the letter is found
  const beamMat = new THREE.MeshBasicMaterial({ color: 0x9fd4e2, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.68, 14, 12, 1, true), beamMat);
  beam.position.y = 6.4; world.add(beam);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x9dff7a, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.15, 1.5, 28), ringMat);
  ring.rotation.x = -Math.PI / 2; ring.position.y = -1.62; world.add(ring);
  letterBeams.push({ beamMat, ringMat, ph: x + z });
  world.position.set(x, 1.7, z);
  world.scale.setScalar(1.35); // BIG — and tickWorld pulses the scale on top of this
  scene3.add(world);
  letterWorlds.push({ g: world, y0: 1.7, ph: x * 1.3 + z * 0.7, glowMat: wGlow.material, light: wLight });
  const carried = new THREE.Group();
  carried.add(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.5, 0.4), mat()));
  carried.add(glowSprite(2.2, 0.8));
  carried.visible = false;
  scene3.add(carried);
  return { world, carried };
}
/* a neighbour: simple, warm, built like Nao but plainer */
function buildPerson(coatCol, skinCol, hairCol){
  const g = new THREE.Group();
  const inner = new THREE.Group(); g.add(inner);
  const coat = std(coatCol), dark = std(0x2a1a20), skin = std(skinCol), hairM = std(hairCol);
  function leg(side){
    const hip = new THREE.Group(); hip.position.set(0.1 * side, 0.8, 0);
    hip.add(box(0.13, 0.4, 0.15, dark, 0, -0.19, 0));
    const knee = new THREE.Group(); knee.position.y = -0.38; hip.add(knee);
    knee.add(box(0.11, 0.4, 0.13, dark, 0, -0.19, 0));
    inner.add(hip); return { hip, knee };
  }
  const pLegL = leg(-1), pLegR = leg(1);
  const legL = pLegL.hip, legR = pLegR.hip, shinL = pLegL.knee, shinR = pLegR.knee;
  const cm = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.35, 0.9, 12), coat);
  cm.position.y = 1.22; inner.add(cm);
  function arm(side){
    const sh = new THREE.Group(); sh.position.set(0.29 * side, 1.56, 0);
    sh.add(box(0.1, 0.32, 0.11, coat, 0, -0.15, 0));
    const elb = new THREE.Group(); elb.position.y = -0.3; sh.add(elb);
    elb.add(box(0.09, 0.3, 0.1, coat, 0, -0.14, 0));
    inner.add(sh); return { sh, elb };
  }
  const pArmL = arm(-1), pArmR = arm(1);
  const armL = pArmL.sh, armR = pArmR.sh, foreL = pArmL.elb, foreR = pArmR.elb;
  const headG = new THREE.Group(); headG.position.y = 1.82; inner.add(headG);
  headG.add(new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 12), skin));
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.215, 16, 12), hairM);
  hair.position.set(0, 0.04, -0.03); headG.add(hair);
  const blob = new THREE.Mesh(new THREE.CircleGeometry(0.42, 18),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.045; g.add(blob);
  return { group: g, inner, legL, legR, shinL, shinR, armL, armR, foreL, foreR };
}
function buildDog(){
  const g = new THREE.Group();
  const inner = new THREE.Group(); g.add(inner);
  const fur = std(0x5f3a26), furD = std(0x4a2c1e);
  inner.add(box(0.3, 0.32, 0.62, fur, 0, 0.46, 0));
  inner.add(box(0.26, 0.24, 0.26, fur, 0, 0.66, 0.38));
  inner.add(box(0.14, 0.12, 0.16, furD, 0, 0.58, 0.56));
  [-0.09, 0.09].forEach(x=>{
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.13, 6), furD);
    ear.position.set(x, 0.84, 0.34); inner.add(ear);
  });
  const dogLegs = [];
  [[-0.1, 0.2], [0.1, 0.2], [-0.1, -0.2], [0.1, -0.2]].forEach(([lx, lz])=>{
    const lp = new THREE.Group(); lp.position.set(lx, 0.3, lz);
    lp.add(box(0.07, 0.3, 0.07, furD, 0, -0.15, 0));
    inner.add(lp); dogLegs.push(lp);
  });
  const tail = new THREE.Group(); tail.position.set(0, 0.58, -0.32); inner.add(tail);
  tail.add(box(0.06, 0.3, 0.06, furD, 0, 0.13, -0.03));
  const blob = new THREE.Mesh(new THREE.CircleGeometry(0.36, 16),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.045; g.add(blob);
  return { group: g, inner, tail, legs: dogLegs };
}
function buildNeighbours(){
  npcs = [];
  const addPerson = (x, z, coat, skin, hair, lines, wanderR)=>{
    const p = buildPerson(coat, skin, hair);
    p.group.position.set(x, 0, z);
    p.group.visible = false;
    scene3.add(p.group);
    npcs.push(Object.assign(p, { kind: "person", home: { x, z }, tx: x, tz: z, pauseT: Math.random() * 3, phase: Math.random() * 7, lines, wanderR }));
  };
  addPerson(2.5, 10, 0x6e4048, 0xe8bfa0, 0x1c1216, ["Morning! Lovely day.", "Oh — hello! Mind the puddles."], 2.5);
  addPerson(-3, -6, 0x503a35, 0xd9a37e, 0x2e1c18, ["The letters came home, one by one.", "Hello, courier. Warm today."], 2);
  addPerson(6, -3.5, 0x7a3542, 0xe8bfa0, 0x3a2a33, ["Business is good on a lit street.", "Hello! Nice to see a visitor."], 1.6);
  addPerson(-4, 12.5, 0x8a6a72, 0xc98f66, 0x241016, ["The tree hums when the wind turns.", "Good day! The gate looks kind today."], 2.5);
  const dog = buildDog();
  dog.group.position.set(1.5, 0, 2);
  dog.group.visible = false;
  scene3.add(dog.group);
  npcs.push(Object.assign(dog, { kind: "dog", home: { x: 1.5, z: 2 }, tx: 1.5, tz: 2, pauseT: 1, phase: 2, lines: ["Woof! Woof!", "Woof! (tail wagging)"], wanderR: 3.5 }));
}

/* =====================================================================
   THE SCARY TOWN — builders. The palace, the red eyes, the crows,
   the dead trees and graves. Everything here is haunted-only life:
   tickScary (in tickWorld) fades it all away as beauty rises.
   ===================================================================== */
const moonBloodCol = new THREE.Color(0xdfe8ec), moonPaleCol = new THREE.Color(0xe6dbc4);
function makeDeadTree(x, z, s){
  const g = new THREE.Group();
  const dm = std(0x20130f);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16 * s, 0.34 * s, 3.4 * s, 7), dm);
  trunk.position.y = 1.7 * s; trunk.rotation.z = 0.07; g.add(trunk);
  [[1.1, 3.6, 0.2, -0.9], [-1.0, 3.9, -0.3, 0.95], [0.3, 4.3, 0.8, -0.3], [-0.4, 4.5, -0.7, 0.4], [1.5, 4.4, -0.5, -1.2]].forEach(([bx, by, bz, brz])=>{
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.03 * s, 0.09 * s, 2.1 * s, 5), dm);
    b.position.set(bx * s, by * s, bz * s); b.rotation.z = brz; b.rotation.x = bz * 0.5; g.add(b);
    const tw = new THREE.Mesh(new THREE.CylinderGeometry(0.01 * s, 0.03 * s, 1.1 * s, 4), dm);
    tw.position.set(bx * s * 1.5, (by + 0.9) * s, bz * s * 1.4); tw.rotation.z = brz * 1.5; g.add(tw);
  });
  g.position.set(x, 0, z);
  g.rotation.y = x * 1.3 + z;
  scene3.add(g);
  addCollider(x, z, 0.36 * s, 0.36 * s); // SOLID: the dead trunks block her too
  deadTrees.push({ g, ph: x * 1.7 + z * 0.9 });
  return g;
}
function buildPalace(){
  /* THE MAIN PALACE — the centre landmark of the haunted town: a
     great dark house standing behind the Railway Station at the
     north end, bigger than everything else, twin towers and a high
     central spire, a wall and an iron gate of its own in front of
     it, dead trees at its corners, and the blood moon rising behind
     its roof. It is backdrop, not a room: it stands beyond the
     rails, outside the walkable streets, looming over the town in
     the fog — and in the cheerful town it warms into a grand old
     house with every window lit (its windows join windowsAll, so
     the letters light it quarter by quarter like everywhere else). */
  const pg = new THREE.Group();
  const pwall = std(0x2b181f); regCheer(pwall, 0x9a7a68);
  const pstone = std(0x3a2a30); regCheer(pstone, 0xb09a80);
  /* HIGHER GROUND: the manor stands on a broad stone terrace
     behind the station, so its dark bulk rides above the station
     roof and its windows look out over the whole town */
  pg.add(box(26, 2.4, 11, pstone, 0, -1.2, 0));
  pg.add(box(17, 7.5, 3.5, pwall, 0, 3.75, 0));
  const proof = new THREE.Mesh(new THREE.ConeGeometry(12.6, 3.4, 4), std(0x1c1016));
  proof.position.y = 9.2; proof.rotation.y = Math.PI / 4; proof.scale.set(1, 1, 0.32); pg.add(proof);
  // central tower + spire
  pg.add(box(3.6, 11, 3.6, pwall, 0, 5.5, 0));
  const spire = new THREE.Mesh(new THREE.ConeGeometry(2.6, 4.2, 4), std(0x160b10));
  spire.position.y = 13.1; spire.rotation.y = Math.PI / 4; pg.add(spire);
  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0xff5c61, emissive: 0xff5c61, emissiveIntensity: 0.9 }));
  finial.position.y = 15.4; pg.add(finial);
  // twin side towers
  [-6.6, 6.6].forEach(tx => {
    pg.add(box(2.7, 9.6, 2.7, pstone, tx, 4.8, 0));
    const tsp = new THREE.Mesh(new THREE.ConeGeometry(2.0, 3.2, 4), std(0x160b10));
    tsp.position.set(tx, 11.2, 0); tsp.rotation.y = Math.PI / 4; pg.add(tsp);
  });
  /* THE MANOR'S LIT WINDOWS — a few windows glow warm while the
     town is dark, and inside them, flat silhouette cut-outs drawn
     in code: some sitting still, some slowly walking past the
     window and back. Now and then one window goes dark and a
     figure is standing in another (tickManor). No extra real
     lights — just glowing planes and silhouette planes. When HOME
     is complete, every manor window lights and the figures wave. */
  const figStand = canvasTex(96, 192, (g)=>{
    g.fillStyle = "#0b0806";
    g.beginPath(); g.arc(48, 36, 17, 0, 7); g.fill(); // head
    g.beginPath(); g.moveTo(30, 60); g.lineTo(66, 60); g.lineTo(74, 182); g.lineTo(22, 182); g.closePath(); g.fill(); // shoulders to hem
  }).tex;
  const figSit = canvasTex(96, 192, (g)=>{
    g.fillStyle = "#0b0806";
    g.beginPath(); g.arc(48, 56, 16, 0, 7); g.fill(); // head, lower — seated
    g.beginPath(); g.moveTo(28, 80); g.lineTo(68, 80); g.lineTo(72, 148); g.lineTo(24, 148); g.closePath(); g.fill(); // torso
    g.fillRect(16, 148, 64, 18); // the seat / windowsill line
  }).tex;
  function manorWindow(wx, wy, wz, w2, h2, mode, lit){
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xffa860, transparent: true, opacity: 0, fog: false });
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(w2, h2), glowMat);
    glow.position.set(wx, wy, wz); pg.add(glow);
    const figMat = new THREE.MeshBasicMaterial({ map: mode === "sit" ? figSit : figStand, transparent: true, opacity: 0, fog: false, depthWrite: false });
    const fig = new THREE.Mesh(new THREE.PlaneGeometry(w2 * 0.72, h2 * 0.92), figMat);
    fig.position.set(wx, wy - h2 * 0.03, wz + 0.02); pg.add(fig);
    manorWins.push({ glowMat, figMat, fig, mode, lit: !!lit, spare: !lit, baseX: wx, baseY: wy - h2 * 0.03, phase: wx * 1.7 + wy, cur: 0 });
  }
  // the window grid — tall arched palace windows, two floors
  for (let r = 0; r < 2; r++) for (let i = 0; i < 7; i++){
    const wx = -6.9 + i * 2.3; if (Math.abs(wx) < 1.4 && r === 0) continue; // the great door is there
    const wm = new THREE.MeshStandardMaterial({ color: 0x120a0e, roughness: 0.4, emissive: 0x000000 });
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.85, 1.5), wm);
    win.position.set(wx, 2.4 + r * 3.1, 1.77); pg.add(win);
    pg.add(box(1.05, 0.12, 0.06, pstone, wx, 3.22 + r * 3.1, 1.76)); // a stone lintel over each
    // which grid windows are the manor's lit ones (the rest join
    // the town's quarter-by-quarter lighting as before)
    const manorSpec = (r === 1 && i === 0) ? ["sit", true] : (r === 1 && i === 2) ? ["walk", true] :
      (r === 0 && i === 1) ? ["sit", true] : (r === 1 && i === 4) ? ["walk", true] :
      (r === 0 && i === 5) ? ["stand", true] : (r === 1 && i === 6) ? ["stand", false] : null;
    if (manorSpec) manorWindow(wx, 2.4 + r * 3.1, 1.79, 0.85, 1.5, manorSpec[0], manorSpec[1]);
    else { windowsAll.push(wm); palaceWinMats.push(wm); }
  }
  // tower slit windows
  [-6.6, 6.6, 0].forEach((tx, ti) => {
    const wm = new THREE.MeshStandardMaterial({ color: 0x120a0e, roughness: 0.4, emissive: 0x000000 });
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 1.1), wm);
    win.position.set(tx, ti === 2 ? 8.6 : 7.4, ti === 2 ? 1.82 : 1.37); pg.add(win);
    if (ti === 2) manorWindow(tx, 8.6, 1.84, 0.5, 1.1, "stand", false); // the spire window: dark for now — a figure may appear in it
    else { windowsAll.push(wm); palaceWinMats.push(wm); }
  });
  // the great arched door, dark, with a doorway glow like the houses
  pg.add(box(1.9, 3.1, 0.14, std(0x140a0e), 0, 1.55, 1.76));
  const pdg = new THREE.MeshStandardMaterial({ color: 0x3a2a20, emissive: 0xffc98a, emissiveIntensity: 0.25 });
  doorGlowMats.push(pdg);
  pg.add(box(2.2, 0.16, 0.08, pdg, 0, 3.2, 1.8));
  pg.position.set(0, 2.4, -27.5); // on its terrace: higher ground behind the station
  pg.scale.setScalar(1.12); // bigger: it must LOOM over the station from the first frame, not hide behind it
  scene3.add(pg);
  // fog-proof red glows on the spire and both towers — the palace
  // announces itself through the fog before its walls resolve
  [[0, 15.9], [-7.4, 12.6], [7.4, 12.6]].forEach(([gx, gy])=>{
    const gl2 = glowSprite(5.5, 0.4); gl2.material.fog = false; gl2.material.color.setHex(0x9fd4e2);
    gl2.position.set(gx, gy, -27.5 + 1.2); scene3.add(gl2);
  });
  // its own wall and IRON GATE in front, down by the rails
  const fw = new THREE.Group();
  [-8.6, 8.6].forEach(wx2 => fw.add(box(6.4, 1.5, 0.35, pstone, wx2, 0.75, 0)));
  [-5.3, 5.3, -11.7, 11.7].forEach(px => {
    fw.add(box(0.5, 2.3, 0.5, pstone, px, 1.15, 0));
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.5, 4), pstone);
    cap.position.set(px, 2.55, 0); cap.rotation.y = Math.PI / 4; fw.add(cap);
  });
  const pIron = new THREE.MeshStandardMaterial({ color: 0x171114, roughness: 0.55, metalness: 0.65 });
  for (let bi = 0; bi < 11; bi++) fw.add(box(0.06, 2.1, 0.06, pIron, -2.5 + bi * 0.5, 1.05, 0));
  [0.25, 1.05, 1.85].forEach(hy => fw.add(box(5.2, 0.08, 0.06, pIron, 0, hy, 0)));
  fw.position.set(0, 0, -21.9); // at the foot of the terrace, down by the rails (kept 0.6 clear of the station's north face, so the two colliders' push-out zones never overlap)
  scene3.add(fw);
  addCollider(0, -21.9, 2.6, 0.3); addCollider(-8.6, -21.9, 3.2, 0.3); addCollider(8.6, -21.9, 3.2, 0.3); // SOLID: the manor's own wall and gate block her too
  makeDeadTree(-14.6, -24.2, 1.25); makeDeadTree(14.6, -24.2, 1.1); // dead trees flanking the terrace
  makeNameplate("THE OLD PALACE", 0, 21.6, -27.5, 10.5);
}
function tickManor(dt, t){
  /* THE MANOR'S FIGURES — everything slow and calm. Lit windows
     fade up and down over seconds, never snap; walkers cross
     their window and come back on a long sine; sitters barely
     breathe. Now and then (every ~30–55s) the standing figure's
     window goes dark and a figure is standing in a dark window
     instead. When HOME is complete (or in the living town), EVERY
     manor window lights warm and the figures wave. Under reduced
     motion the figures stay exactly still — no walking, no
     bobbing, no swapping, no waving. */
  if (!manorWins.length) return;
  const ending = quest.home || IS_HOME_PATH;
  for (const w of manorWins){
    const target = ending ? 0.95 : (w.lit ? 0.8 : 0);
    w.cur = lerp(w.cur, target, 1 - Math.exp(-dt * (ending ? (endingT >= 0 ? 0.32 : 0.8) : 0.45))); // while the staged ending runs, the manor lights up on the ending's clock too — not in ~3s
    if (Math.abs(w.cur - target) < 0.004) w.cur = target;
    w.glowMat.opacity = w.cur;
    w.figMat.opacity = clamp(w.cur * 1.5, 0, 1);
    w.fig.visible = w.cur > 0.2;
    if (!w.fig.visible) continue;
    if (REDUCED){ w.fig.position.x = w.baseX; w.fig.position.y = w.baseY; w.fig.rotation.z = 0; continue; }
    if (ending){
      w.fig.position.x = w.baseX;
      w.fig.rotation.z = Math.sin(t * 2.1 + w.phase) * 0.15; // waving: a slow rock, arm's-worth of motion in a flat cut-out
      w.fig.position.y = w.baseY + Math.abs(Math.sin(t * 2.1 + w.phase)) * 0.035;
    } else if (w.mode === "walk" && w.lit){
      w.fig.position.x = w.baseX + Math.sin(t * 0.4 + w.phase) * 0.19; // past the window and back, ~16s a crossing
      w.fig.rotation.z = 0;
    } else if (w.mode === "sit" && w.lit){
      w.fig.position.y = w.baseY + Math.sin(t * 0.75 + w.phase) * 0.014;
      w.fig.rotation.z = 0;
    } else { w.fig.position.x = w.baseX; w.fig.rotation.z = 0; }
  }
  if (!ending && !REDUCED){
    manorSwapT -= dt;
    if (manorSwapT <= 0){
      manorSwapT = 30 + Math.random() * 25;
      const roam = manorWins.find(w => w.lit && w.mode === "stand");
      const spare = manorWins.find(w => !w.lit && w.spare);
      if (roam && spare){ roam.lit = false; roam.spare = true; spare.lit = true; spare.spare = false; }
    }
  }
}
function buildRedEyes(){
  /* RED EYES — pairs of small red eyes that blink OPEN in the dark:
     in a station window, in the clock tower, in the great tree's
     branches, in the palace, out in the fog of the alleys — hold
     for a breath, blink, and are gone. Each pair runs its own slow
     random cycle (tickScary). No face, no body. Just the eyes.
     They stop opening as the town turns cheerful. */
  redEyes = [];
  const spots = [
    [2.2, 2.1, -18.15],   // a railway station window
    [-12.5, 4.4, -5.02],  // the clock tower face, beside the hands
    [10.5, 6.3, 8.1],     // the great tree, low branches
    [12.7, 5.5, 9.3],     // the great tree, high branches
    [-13.2, 1.6, 6.0],    // the west alley fog
    [13.6, 1.5, -2.0],    // the east market lane fog
    [-4.0, 5.5, -28.1],   // a palace window, upper floor
    [5.7, 2.4, -28.1],    // a palace window, ground floor
    [6.6, 1.9, -3.8],     // the shrine stair dark
    [-8.3, 1.7, 1.6]      // a west alley house window
  ];
  spots.forEach(([x, y, z], i) => {
    const g = new THREE.Group();
    const m = new THREE.MeshBasicMaterial({ color: 0xff2630, fog: false, transparent: true, opacity: 0.95 });
    [-0.15, 0.15].forEach(ex => {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), m);
      eye.position.x = ex; g.add(eye);
    });
    const gl = glowSprite(1.15, 0.4); gl.material.color.setHex(0xff2830); g.add(gl);
    g.position.set(x, y, z);
    g.visible = false;
    scene3.add(g);
    redEyes.push({ g, mat: m, period: 6.5 + Math.random() * 9, onDur: 0.8 + Math.random() * 1.5, off: Math.random() * 12, ph: i * 2.39 });
  });
}
/* crow perch spots: [x, y, z] — roofs, the tower, the gate, the tree */
const CROW_SPOTS = [
  [11.9, 7.0, 8.3], [10.3, 7.7, 9.1],           // the haunted tree
  [1.8, 6.0, -19.6],                             // the station roof
  [-12.5, 7.75, -6],                             // the clock tower spire
  [-8, 3.85, 13.5],                              // the town gate arch
  [1.2, 6.05, -22],                              // the north gate beam
  [8.3, 5.25, 12.5],                             // an east house roof
  [-6.6, 12.9, -29]                              // a palace tower
];
function buildCrows(){
  /* CROWS — coming and going all over the haunted town: they sit
     on the roofs, the gate and the haunted tree, take off, cross
     the sky in a wide arc, and land somewhere else. Get close to a
     perched crow and it SCATTERS — wings up, a caw, gone. Their
     caws are AudioSys.crowCaw. When the town turns cheerful the
     crows leave for good (tickScary hides them with beauty). */
  crows = [];
  const crowMat = new THREE.MeshBasicMaterial({ color: 0x0d0809, side: THREE.DoubleSide });
  for (let i = 0; i < 7; i++){
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), crowMat);
    body.scale.set(0.85, 0.8, 1.5); body.position.y = 0.16; g.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.095, 8, 8), crowMat);
    head.position.set(0, 0.3, 0.2); g.add(head);
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.16, 6), crowMat);
    beak.rotation.x = Math.PI / 2; beak.position.set(0, 0.29, 0.36); g.add(beak);
    const tail = box(0.16, 0.03, 0.3, crowMat, 0, 0.14, -0.3); tail.rotation.x = 0.35; g.add(tail);
    function wing(sideSign){
      const pivot = new THREE.Group(); pivot.position.set(0.08 * sideSign, 0.24, 0);
      const geo = new THREE.PlaneGeometry(0.66, 0.27); geo.translate(0.33 * sideSign, 0, 0);
      const w = new THREE.Mesh(geo, crowMat); pivot.add(w); g.add(pivot);
      return pivot;
    }
    const wl = wing(-1), wr = wing(1);
    const spot = CROW_SPOTS[i % CROW_SPOTS.length];
    g.position.set(spot[0], spot[1], spot[2]);
    g.rotation.y = Math.random() * 6.28;
    scene3.add(g);
    crows.push({ g, wl, wr, head, tail, mode: "perch", spot: i % CROW_SPOTS.length,
      from: new THREE.Vector3(spot[0], spot[1], spot[2]), to: new THREE.Vector3(spot[0], spot[1], spot[2]),
      ft: 0, fdur: 3, wait: 4 + Math.random() * 14, ph: Math.random() * 7,
      baseY: spot[1], flapPh: Math.random() * 7, flapAmp: 0, bank: 0, pitch: 0, prevY: spot[1],
      heading: g.rotation.y, lookTarget: g.rotation.y, lookT: 1 + Math.random() * 3 });
  }
}
function crowTakeOff(c, naoPos){
  let ns = Math.floor(Math.random() * CROW_SPOTS.length);
  if (ns === c.spot) ns = (ns + 2) % CROW_SPOTS.length;
  c.spot = ns;
  c.from.copy(c.g.position);
  const s = CROW_SPOTS[ns];
  c.to.set(s[0], s[1], s[2]);
  c.fdur = Math.max(2.6, c.from.distanceTo(c.to) / 6.2);
  c.ft = 0; c.mode = "fly"; c.flapAmp = 0.95; c.prevY = c.from.y;
  if (naoPos && Math.random() < 0.65){
    const d = c.g.position.distanceTo(naoPos);
    AudioSys.crowCaw(clamp(0.085 - d * 0.0028, 0.02, 0.085));
  }
}
function buildHauntedProps(){
  /* the rest of the dread, scattered: crooked gravestones in the
     great tree's shadow, dead bushes along the lanes, a broken
     fence down the exit road, and two more dead trees watching the
     alleys. Pure set dressing — no colliders, nothing to trip on. */
  const stoneM = std(0x45343c);
  [[13.9, 9.6, 0.12], [14.4, 7.5, -0.2], [13.4, 6.2, 0.3], [9.0, 5.9, -0.14]].forEach(([x, z, tilt])=>{
    const gs = box(0.52, 0.85, 0.13, stoneM, x, 0.36, z);
    gs.rotation.z = tilt; gs.rotation.y = x; scene3.add(gs);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.13, 10, 1, false, 0, Math.PI), stoneM);
    cap.rotation.z = Math.PI / 2; cap.rotation.y = Math.PI / 2 + x; cap.position.set(x - Math.sin(tilt) * 0.42, 0.79, z); scene3.add(cap);
  });
  const bushM = std(0x1e1418);
  [[-5.2, 15.5], [5.4, 8.6], [-5.3, -6.2], [5.5, -12.4], [-14.8, 0.5], [15.2, -8.5], [-15, -13]].forEach(([x, z])=>{
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.55 + Math.random() * 0.3, 8, 6), bushM);
    b.scale.y = 0.55; b.position.set(x, 0.24, z); scene3.add(b);
  });
  for (let i = 0; i < 5; i++){
    const fp = box(0.09, 1.0, 0.09, std(0x241a16), -4.6, 0.45, 16.5 + i * 0.02 - i * 1.15);
    fp.position.z = 16.2 - i * 1.15; fp.rotation.z = (i % 2 ? 0.16 : -0.1); scene3.add(fp);
  }
  makeDeadTree(-15.2, -11, 0.95);
  makeDeadTree(14.6, -16.2, 1.05);
}
function tickScary(dt, t){
  /* THE BLOOD MOON pales as the town turns: blood red and glowing
     while haunted, a plain pale disc over the cheerful city. */
  if (bloodMoonMat){
    bloodMoonMat.color.copy(moonBloodCol).lerp(moonPaleCol, beauty);
    if (bloodMoonGlow){
      // the glow BREATHES — two slow sines beating against each
      // other, so the pulse never reads as a metronome
      bloodMoonGlow.material.opacity = (0.44 + 0.09 * Math.sin(t * 0.6) + 0.05 * Math.sin(t * 1.63 + 1.2)) * (1 - beauty) + 0.03;
      const gs = 38 * (1 + 0.04 * Math.sin(t * 0.6 + 0.5) + 0.015 * Math.sin(t * 1.63));
      bloodMoonGlow.scale.set(gs, gs, 1);
    }
    if (bloodMoon) bloodMoon.position.y = 14.5 + Math.sin(t * 0.05) * 0.3;
  }
  /* THE DEAD TREES sway too — stiffly, a creak's worth of movement
     riding the same gusts as everything else (gustAt), never the
     soft sway of living leaves */
  const gust = gustAt(t);
  for (const dtr of deadTrees){
    dtr.g.rotation.z = Math.sin(t * 0.55 + dtr.ph) * 0.007 * (0.4 + gust) + Math.sin(t * 2.7 + dtr.ph * 2) * 0.0016;
    dtr.g.rotation.x = Math.sin(t * 0.47 + dtr.ph * 1.3) * 0.005 * (0.4 + gust);
  }
  /* THE RED EYES open and vanish on their own slow cycles — only
     while the town is still mostly haunted. */
  const eyesLive = beauty < 0.72 && !quest.home;
  for (const e of redEyes){
    if (!eyesLive){ e.g.visible = false; continue; }
    const ph = (t + e.off) % e.period;
    let on = ph < e.onDur;
    if (on && ph > e.onDur - 0.22 && ph < e.onDur - 0.07) on = false; // the closing blink
    if (on && ph < 0.09) on = false; // the opening blink
    e.g.visible = on;
    if (on) e.mat.opacity = 0.95 * (1 - beauty * 0.8);
  }
  /* THE IRON GATE sways on its hinges, and creaks when she is near */
  if (gateDoorL && gateDoorR){
    /* CLOSED, until she comes: the doors stand shut, swaying a
       finger's width in the gusts. As Nao closes within ~6 units
       they CREAK and swing slowly open on their heavy springs;
       when she leaves, they settle closed again behind her. The
       open amount itself is damped, so the iron never snaps. */
    let gd = 99;
    if (naoRefs.group) gd = Math.hypot(naoRefs.group.position.x + 8, naoRefs.group.position.z - 13.5);
    gateOpenSm = lerp(gateOpenSm, gd < 6 ? 1 : 0, 1 - Math.exp(-dt * 1.6));
    if (gateOpenSm < 0.01 && gd >= 6) gateOpenSm = 0;
    if (!gateSprL){ gateSprL = makeSpring(0.02, 42, 9); gateSprR = makeSpring(-0.02, 42, 9); }
    const sway = (Math.sin(t * 0.55) * 0.034 + Math.sin(t * 1.7) * 0.008) * (0.35 + gust);
    gateSprL.set(lerp(0.02, -0.98, gateOpenSm) + sway * (1 - gateOpenSm * 0.7));
    gateSprR.set(lerp(-0.02, 0.84, gateOpenSm) - sway * 0.8 * (1 - gateOpenSm * 0.7));
    gateDoorL.rotation.y = gateSprL.update(dt);
    gateDoorR.rotation.y = gateSprR.update(dt);
    if (state.mode === "explore"){
      gateCreakT -= dt;
      if (gd < 6 && gateCreakT <= 0){ AudioSys.creak(); gateCreakT = 5 + Math.random() * 5; }
    }
  }
  /* THE CROWS come and go — and leave for good as the town cheers */
  const crowsLive = beauty < 0.85;
  const naoPos = naoRefs.group ? naoRefs.group.position : null;
  for (const c of crows){
    c.g.visible = crowsLive;
    if (!crowsLive) continue;
    if (c.mode === "perch"){
      c.wl.rotation.z = 1.12 + Math.sin(t * 1.3 + c.ph) * 0.05; // wings folded tight
      c.wr.rotation.z = -1.12 - Math.sin(t * 1.3 + c.ph) * 0.05;
      c.g.position.y = c.baseY + Math.sin(t * 2.1 + c.ph) * 0.008; // a living shuffle, set fresh each frame — never a statue, never drifting away
      c.g.rotation.z = lerp(c.g.rotation.z, 0, 1 - Math.exp(-dt * 5));
      c.g.rotation.x = lerp(c.g.rotation.x, 0, 1 - Math.exp(-dt * 5));
      // alive on the perch: it looks around in slow damped turns,
      // pecks now and then, flicks its tail
      c.lookT -= dt;
      if (c.lookT <= 0){ c.lookTarget = Math.random() * 6.28; c.lookT = 1.6 + Math.random() * 3.4; }
      c.heading = dampAngle(c.heading, c.lookTarget, 2.6, dt);
      c.g.rotation.y = c.heading;
      if (c.head) c.head.rotation.x = Math.pow(Math.max(0, Math.sin(t * 0.7 + c.ph * 3)), 8) * 0.55; // a peck
      if (c.tail) c.tail.rotation.x = 0.35 + Math.pow(Math.max(0, Math.sin(t * 1.3 + c.ph * 2)), 6) * 0.3; // a tail flick
      if (naoPos && state.mode === "explore" && c.g.position.distanceTo(naoPos) < 2.3){
        crowTakeOff(c, naoPos); // SCATTER — too close, she's here
      } else {
        c.wait -= dt;
        if (c.wait <= 0) crowTakeOff(c, naoPos);
      }
    } else {
      /* REAL FLIGHT: the crossing itself eases in and out (slow off
         the perch, fast mid-sky, flaring into the landing), the
         wings beat hard on the climb, HOLD in a glide at the top of
         the arc, and beat again to land; the body banks into its
         turn-in and pitches with its climb and descent. */
      c.ft += dt;
      const p = clamp(c.ft / c.fdur, 0, 1);
      const pe = easeIO(p);
      c.g.position.x = lerp(c.from.x, c.to.x, pe);
      c.g.position.z = lerp(c.from.z, c.to.z, pe);
      c.g.position.y = lerp(c.from.y, c.to.y, pe) + Math.sin(pe * Math.PI) * (2.0 + c.from.distanceTo(c.to) * 0.08); // a wide arc over the roofs
      const dx = c.to.x - c.from.x, dz = c.to.z - c.from.z;
      if (dx || dz){
        const fh = Math.atan2(dx, dz);
        const prevH = c.heading;
        c.heading = dampAngle(c.heading, fh, 4.5, dt);
        c.g.rotation.y = c.heading;
        c.bank = lerp(c.bank, clamp(angDelta(prevH, c.heading) * 2.2, -0.55, 0.55), 1 - Math.exp(-dt * 6)); // bank into the turn
      }
      c.g.rotation.z = c.bank;
      const vy = dt > 0 ? (c.g.position.y - c.prevY) / dt : 0;
      c.prevY = c.g.position.y;
      c.pitch = lerp(c.pitch, clamp(vy * 0.09, -0.3, 0.3), 1 - Math.exp(-dt * 5));
      c.g.rotation.x = c.pitch;
      const gliding = p > 0.32 && p < 0.66 && Math.sin(pe * Math.PI) > 0.55; // high on the arc: wings held, no beat
      const ampT = gliding ? 0.07 : (p < 0.2 || p > 0.8 ? 0.95 : 0.6);
      c.flapAmp = lerp(c.flapAmp, ampT, 1 - Math.exp(-dt * 5));
      if (!gliding) c.flapPh += dt * (p < 0.2 || p > 0.8 ? 16 : 12.5);
      const flap = Math.sin(c.flapPh) * 0.85 * c.flapAmp;
      const dihedral = gliding ? 0.3 : 0.12;
      c.wl.rotation.z = -dihedral + flap; c.wr.rotation.z = dihedral - flap;
      if (p >= 1){
        c.mode = "perch"; c.wait = 5 + Math.random() * 15;
        c.g.position.copy(c.to);
        c.baseY = c.to.y; c.prevY = c.to.y;
        c.lookTarget = Math.random() * 6.28; c.lookT = 1 + Math.random() * 3;
        if (naoPos && Math.random() < 0.3){
          const d = c.g.position.distanceTo(naoPos);
          AudioSys.crowCaw(clamp(0.07 - d * 0.0024, 0.015, 0.07));
        }
      }
    }
  }
}

/* =====================================================================
   NAO — courier of lost letters. Built facing +Z; rotation.y aims her.
   Walk cycle: hips swing the legs, shoulders swing the arms, the coat
   bobs, the scarf flutters, the lantern sways and lights her way.
   ===================================================================== */
function buildNao(){
  const g = new THREE.Group();
  const inner = new THREE.Group(); g.add(inner);
  /* STEP 1B NAO — smooth shapes only, no cubes: an ochre raincoat
     flaring at the hem (LatheGeometry), thin legs, small rounded
     boots, mittens, a big rounded hood hiding her face except two
     eye glints, and a cream scarf. About 1.1m tall. */
  const coat = std(0xc98a2e), coatD = std(0x8a5f22), skin = std(0xe8bfa0), hairM = std(0x1c1216);
  const legMat = std(0x3a3230), bootMat = std(0x241a16);
  function leg(side){
    const hip = new THREE.Group(); hip.position.set(0.09 * side, 0.82, 0);
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.038, 0.4, 8), legMat); thigh.position.y = -0.19; hip.add(thigh);
    const knee = new THREE.Group(); knee.position.y = -0.38; hip.add(knee);
    const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.03, 0.38, 8), legMat); shin.position.y = -0.18; knee.add(shin);
    const ankle = new THREE.Group(); ankle.position.y = -0.37; knee.add(ankle);
    const boot = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), bootMat); boot.scale.set(0.85, 0.62, 1.5); boot.position.set(0, -0.04, 0.04); ankle.add(boot); addInkOutline(boot, 0.012);
    inner.add(hip);
    return { hip, knee, ankle };
  }
  const legL = leg(-1), legR = leg(1);
  naoRefs.legL = legL.hip; naoRefs.legR = legR.hip;
  naoRefs.kneeL = legL.knee; naoRefs.kneeR = legR.knee;
  naoRefs.footL = legL.ankle; naoRefs.footR = legR.ankle;
  // coat: a long raincoat on a lathe profile — narrow shoulders,
  // gentle waist, flaring hem — smooth all the way down
  const lathePts = [];
  /* profile runs BOTTOM to TOP: LatheGeometry winds its faces from
     the point order, and top-first order inverts every normal — the
     coat then lights as if seen from inside and renders near-black
     (the "simple figure" look). Bottom-first, the ochre reads. */
  [[0.001,-0.47],[0.295,-0.44],[0.275,-0.34],[0.245,-0.18],[0.235,0.02],[0.27,0.30],[0.335,0.62],[0.30,0.80],[0.001,0.80]].forEach(p => lathePts.push(new THREE.Vector2(p[0], p[1])));
  const coatMesh = new THREE.Mesh(new THREE.LatheGeometry(lathePts, 18), coat);
  coatMesh.position.y = 1.24; inner.add(coatMesh);
  naoRefs.coat = coatMesh; addInkOutline(coatMesh, 0.02);
  const belt = new THREE.Mesh(new THREE.TorusGeometry(0.245, 0.028, 8, 18), std(0x5f3a26));
  belt.rotation.x = Math.PI / 2; belt.position.y = 1.3; belt.scale.set(1, 1, 0.82); inner.add(belt);
  // coat HEMS — three loose panels below the belt (back + two sides)
  // that trail, swing and settle on their own lagged springs, so the
  // coat moves like cloth over the walk instead of a rigid cone
  function hem(px, pz, ry){
    const hp = new THREE.Group(); hp.position.set(px, 0.92, pz); hp.rotation.y = ry;
    const panel = box(0.3, 0.46, 0.035, coat, 0, -0.21, 0); panel.rotation.x = 0.1; hp.add(panel);
    inner.add(hp); return hp;
  }
  naoRefs.hemB = hem(0, -0.3, 0);
  naoRefs.hemL = hem(-0.31, -0.05, Math.PI / 2);
  naoRefs.hemR = hem(0.31, -0.05, Math.PI / 2);
  // arms — JOINTED too: shoulder -> upper arm -> ELBOW -> forearm
  // -> hand. Elbows stay softly bent and pump a little harder as
  // she runs, the way real arms do.
  function arm(side){
    const sh = new THREE.Group(); sh.position.set(0.27 * side, 1.58, 0);
    const up = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.042, 0.34, 8), coat); up.position.y = -0.16; sh.add(up);
    const elb = new THREE.Group(); elb.position.y = -0.32; sh.add(elb);
    const fo = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.036, 0.32, 8), coat); fo.position.y = -0.15; elb.add(fo);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.062, 10, 8), std(0xf1e6d6)); // a cream mitten
    hand.scale.set(0.9, 1.1, 0.9); hand.position.set(0, -0.33, 0); elb.add(hand); addInkOutline(hand, 0.01);
    inner.add(sh);
    return { sh, elb };
  }
  const armL = arm(-1), armR = arm(1);
  naoRefs.armL = armL.sh; naoRefs.armR = armR.sh;
  naoRefs.elbL = armL.elb; naoRefs.elbR = armR.elb;
  // the brass lantern, carried in her right hand
  const lant = new THREE.Group();
  lant.add(box(0.05, 0.12, 0.05, std(0x4a2c22), 0, 0.1, 0));
  const lampGlass = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.2, 0.17),
    new THREE.MeshStandardMaterial({ color: 0xffb59d, emissive: 0xff8a5c, emissiveIntensity: 0.4 }));
  lant.add(lampGlass);
  lant.add(box(0.21, 0.04, 0.21, std(0x4a2c22), 0, 0.13, 0));
  lant.add(box(0.21, 0.04, 0.21, std(0x4a2c22), 0, -0.13, 0));
  const lantGlow = glowSprite(2.3, 0.8); lant.add(lantGlow);
  const lantLight = new THREE.PointLight(0xff8a5c, 0.25, 9); lant.add(lantLight);
  lant.position.set(0, -0.38, 0.05);
  naoRefs.elbR.add(lant); // hangs from the forearm's hand, so it swings with the elbow, not the shoulder
  naoRefs.lantern = lant; naoRefs.lanternGlass = lampGlass; naoRefs.lanternLight = lantLight; naoRefs.lanternGlow = lantGlow.material;
  // head: a big rounded HOOD that hides her face — in its shadow,
  // only two small eye glints, and they blink (animateNao / 1B layer)
  const headG = new THREE.Group(); headG.position.y = 1.86; inner.add(headG);
  const hood = new THREE.Mesh(new THREE.SphereGeometry(0.27, 18, 14), coat);
  hood.scale.set(1, 1.08, 1.02); hood.position.set(0, 0.03, -0.02); headG.add(hood); addInkOutline(hood, 0.02);
  const hoodTip = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.22, 8), coat);
  hoodTip.position.set(0, 0.32, -0.08); hoodTip.rotation.x = -0.5; headG.add(hoodTip);
  naoRefs.hoodTip = hoodTip;
  const faceShadow = new THREE.Mesh(new THREE.CircleGeometry(0.155, 16), new THREE.MeshBasicMaterial({ color: 0x0d0705 }));
  faceShadow.position.set(0, -0.01, 0.225); headG.add(faceShadow);
  naoRefs.eyes = [];
  [-0.062, 0.062].forEach(x=>{
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffe9c9 }));
    eye.position.set(x, 0.015, 0.245); headG.add(eye); naoRefs.eyes.push(eye);
  });
  naoRefs.head = headG;
  // the cream scarf: a ring at the neck + a trailing tail (verlet
  // chain in animateNao — each link lags the one above it)
  const scarfM = std(0xf1e6d6);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.06, 10, 18), scarfM);
  ring.rotation.x = Math.PI / 2; ring.position.y = 1.7; inner.add(ring);
  // the scarf tail is a three-link CHAIN now: each link is damped
  // toward its own target a little slower than the one above it, so
  // a turn or a gust whips down the cloth and settles link by link
  const scarfSegs = [];
  let scarfParent = inner, scarfY = 1.7;
  for (let si = 0; si < 3; si++){
    const seg = new THREE.Group();
    seg.position.set(0, si === 0 ? 1.7 : -0.17, si === 0 ? -0.15 : -0.015);
    seg.add(box(0.17 - si * 0.02, 0.19, 0.035, scarfM, 0, -0.085, 0));
    scarfParent.add(seg); scarfSegs.push(seg); scarfParent = seg;
  }
  naoRefs.scarfSegs = scarfSegs;
  naoRefs.scarfTail = scarfSegs[0];
  // soft blob shadow so she stands IN the street, not on it
  const blob = new THREE.Mesh(new THREE.CircleGeometry(0.46, 20),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.34, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.045; g.add(blob);
  naoRefs.group = g; naoRefs.inner = inner;
  g.position.set(1.4, 0, 4); g.rotation.y = Math.PI * 0.92;
  scene3.add(g);
}
let naoPhase = 0, naoMoveSm = 0, naoLeanSm = 0, naoBobSm = 0, naoPrevSpd = 0, naoAccelSm = 0, settleSpring = null;
let scarfSegSm = [{ x: 0.45, y: 0 }, { x: 0.25, y: 0 }, { x: 0.15, y: 0 }];
let coatSm = 0, coatSmZ = 0, lantSmZ = 0, lantSmX = 0;
/* =====================================================================
   NAO'S GAIT — rebuilt to walk like a person, not a puppet:
   · STRIDE-MATCHED PHASE: the cycle advances by her REAL speed
     divided by her stride length (which lengthens as she runs), so
     a planted foot travels backwards at exactly ground speed — no
     sliding, at walk or run, at any frame rate.
   · KNEES bend only through the swing, ANKLES keep the shoe flat
     in stance and point it at toe-off.
   · WEIGHT SHIFT: pelvis sways over the stance foot, rolls a few
     degrees, yaws against the shoulders; the body bobs twice per
     cycle, lowest at double support.
   · LEAN comes from speed AND acceleration — she pitches into a
     start, eases back braking — all exponentially damped.
   · IDLE is alive: breath, a slow weight sway, the scarf chain and
     coat hems moving in the wind on their own lagged springs.
   ===================================================================== */
function animateNao(dt, t, moving, run, act, realSpeed){
  const R = naoRefs; if (!R.group) return;
  const spdR = realSpeed != null ? realSpeed : (moving || 0) * 1.55;
  const runBlend = clamp((spdR - 1.5) / 1.0, 0, 1);
  // gait amount on a spring: starts and stops overshoot a breath,
  // like weight arriving — never a robotic freeze or a snap
  if (!settleSpring) settleSpring = makeSpring(0, 170, 24);
  settleSpring.set(clamp(spdR / 1.3, 0, 1));
  const spr = settleSpring.update(dt);
  naoMoveSm = lerp(naoMoveSm, clamp(spdR / 1.3, 0, 1), 1 - Math.exp(-dt * 7));
  const amp = clamp(naoMoveSm * 0.7 + clamp(spr, 0, 1.1) * 0.3, 0, 1.06);
  naoBobSm = lerp(naoBobSm, amp, 1 - Math.exp(-dt * 7));
  // acceleration feeds the lean: pitch into a start, back off a stop
  const acc = dt > 0 ? clamp((spdR - naoPrevSpd) / dt, -3, 3) : 0;
  naoPrevSpd = spdR;
  naoAccelSm = lerp(naoAccelSm, acc, 1 - Math.exp(-dt * 5));
  naoLeanSm = lerp(naoLeanSm, amp * lerp(0.055, 0.13, runBlend) + naoAccelSm * 0.022, 1 - Math.exp(-dt * 5.5));
  // --- the stride itself: phase from distance travelled ---
  const cycLen = lerp(1.02, 1.84, clamp(spdR / 2.5, 0, 1)); // metres per full cycle (two steps)
  if (spdR > 0.04) naoPhase += dt * (spdR / cycLen) * Math.PI * 2;
  else { // stopping: walk the phase out to feet-together, then rest
    const settle = Math.round(naoPhase / Math.PI) * Math.PI;
    naoPhase = lerp(naoPhase, settle, 1 - Math.exp(-dt * 8));
  }
  const ph = naoPhase, s1 = Math.sin(ph), s2 = Math.sin(ph + Math.PI);
  const hipAmp = lerp(0.52, 0.8, runBlend) * amp;
  R.legL.rotation.x = s1 * hipAmp;
  R.legR.rotation.x = s2 * hipAmp;
  // knees: a positive-only, phase-shifted lift — bent while the leg
  // swings forward, straight and planted through its stance
  const kneeAmp = lerp(0.8, 1.18, runBlend) * amp;
  const kneeL = Math.pow(Math.max(0, Math.sin(ph + 0.9)), 1.3) * kneeAmp + 0.03 * amp;
  const kneeR = Math.pow(Math.max(0, Math.sin(ph + Math.PI + 0.9)), 1.3) * kneeAmp + 0.03 * amp;
  if (R.kneeL){ R.kneeL.rotation.x = kneeL; R.kneeR.rotation.x = kneeR; }
  // ankles: cancel hip+knee to keep the shoe level in stance, then
  // point the toe as that foot leaves the ground
  if (R.footL){
    R.footL.rotation.x = -(R.legL.rotation.x + kneeL) * 0.55 + Math.max(0, Math.sin(ph - 0.7)) * 0.38 * amp;
    R.footR.rotation.x = -(R.legR.rotation.x + kneeR) * 0.55 + Math.max(0, Math.sin(ph + Math.PI - 0.7)) * 0.38 * amp;
  }
  // arms counter-swing against their own leg; elbows carry a soft
  // bend that pumps harder at a run. The lantern arm swings less.
  R.armL.rotation.x = -s1 * lerp(0.5, 0.72, runBlend) * amp + Math.sin(t * 1.8) * 0.02 * (1 - amp);
  R.armR.rotation.x = -s1 * 0.26 * amp + Math.sin(t * 1.8 + 1) * 0.015 * (1 - amp);
  if (R.elbL) R.elbL.rotation.x = -(0.22 + Math.max(0, Math.sin(ph + Math.PI + 0.6)) * 0.34 * amp + runBlend * 0.5 * amp + 0.05);
  if (R.elbR) R.elbR.rotation.x = -(0.52 + Math.sin(ph) * 0.07 * amp); // the carrying elbow stays bent
  if (act === "knock"){ R.armR.rotation.x = -1.65 - Math.max(0, Math.sin(t * 4.6)) * 0.45; if (R.elbR) R.elbR.rotation.x = -0.25; }
  if (act === "reach"){ R.armL.rotation.x = -2.35; R.armR.rotation.x = -2.2; if (R.elbL) R.elbL.rotation.x = -0.15; if (R.elbR) R.elbR.rotation.x = -0.2; }
  // pelvis + torso: bob twice per cycle, sway over the stance foot,
  // roll and yaw — and underneath it all, breath
  const breath = Math.sin(t * 1.85) * 0.5 + 0.5;
  R.inner.position.y = (1 - Math.cos(ph * 2)) * 0.024 * naoBobSm + breath * 0.009 * (1 - amp * 0.7) + Math.sin(t * 1.7) * 0.004;
  R.inner.position.x = s1 * 0.036 * naoBobSm; // weight shift, side to side over each foot
  R.inner.rotation.z = s1 * 0.048 * naoBobSm + clamp(-turnVel * 0.055, -0.09, 0.09) * (0.4 + naoBobSm * 0.6); // roll + bank into turns
  R.inner.rotation.y = s1 * 0.075 * naoBobSm; // pelvis yaws against the shoulders
  R.inner.rotation.x = naoLeanSm;
  R.head.rotation.x = act === "reach" ? -0.28 : Math.sin(ph * 2) * 0.03 * naoBobSm - naoLeanSm * 0.55 + Math.sin(t * 0.9) * 0.03 * (1 - amp);
  R.head.rotation.y = clamp(-turnVel * 0.14, -0.3, 0.3) + Math.sin(t * 0.43) * 0.06 * (1 - amp); // head leads turns; idly, it wanders a little
  // scarf CHAIN: link by link, each slower than the last — a turn or
  // a gust whips down the cloth and settles link by link
  if (R.scarfSegs){
    const trail = 0.42 + amp * lerp(0.3, 0.62, runBlend) + clamp(-turnVel * 0.1, -0.2, 0.2);
    for (let si = 0; si < R.scarfSegs.length; si++){
      const sm2 = scarfSegSm[si];
      const tx = trail * (1 - si * 0.18) + Math.sin(t * (2.6 + si * 0.5) - si * 0.9) * (0.13 + amp * 0.1) + Math.sin(ph - si * 0.7) * 0.09 * amp;
      const ty = Math.sin(t * (1.9 + si * 0.4) - si * 1.1) * 0.13 + clamp(-turnVel * 0.16, -0.3, 0.3) * (si + 1) * 0.4;
      const lam = 8.5 - si * 1.3;
      sm2.x = lerp(sm2.x, tx, 1 - Math.exp(-dt * lam));
      sm2.y = lerp(sm2.y, ty, 1 - Math.exp(-dt * lam));
      R.scarfSegs[si].rotation.x = sm2.x;
      R.scarfSegs[si].rotation.y = sm2.y;
    }
  }
  // coat HEMS trail and swing on their own lag: the back panel
  // streams behind her at speed, the side panels answer the sway
  coatSm = lerp(coatSm, amp * lerp(0.22, 0.55, runBlend) + Math.sin(ph * 2) * 0.05 * amp + naoAccelSm * 0.05, 1 - Math.exp(-dt * 5));
  coatSmZ = lerp(coatSmZ, s1 * 0.11 * amp, 1 - Math.exp(-dt * 6));
  if (R.hemB){ R.hemB.rotation.x = 0.12 + coatSm; R.hemB.rotation.z = coatSmZ * 0.5; }
  if (R.hemL){ R.hemL.rotation.x = coatSm * 0.4; R.hemL.rotation.z = 0.06 + coatSmZ; }
  if (R.hemR){ R.hemR.rotation.x = coatSm * 0.4; R.hemR.rotation.z = -0.06 + coatSmZ; }
  // the lantern is a pendulum on her forearm: it lags the stride
  lantSmZ = lerp(lantSmZ, Math.sin(ph) * 0.1 * naoBobSm + clamp(turnVel * 0.05, -0.12, 0.12), 1 - Math.exp(-dt * 6.5));
  lantSmX = lerp(lantSmX, Math.cos(ph) * 0.07 * naoBobSm, 1 - Math.exp(-dt * 6.5));
  R.lantern.rotation.z = lantSmZ + Math.sin(t * 1.4) * 0.03;
  R.lantern.rotation.x = lantSmX;
  // lantern light: level set by the story, flame never perfectly still
  lampLevel = lerp(lampLevel, lampTarget, 1 - Math.exp(-dt * 3));
  const fl = REDUCED ? 1 : 0.9 + 0.1 * Math.sin(t * 13.7) * Math.sin(t * 7.1 + 2);
  R.lanternLight.intensity = lampLevel * 1.9 * fl;
  R.lanternGlass.emissiveIntensity = 0.25 + lampLevel * 1.7 * fl;
  R.lanternGlow.opacity = 0.15 + lampLevel * 0.75 * fl;
}
function placeNao(x, y, z, faceAngle){
  const R = naoRefs; if (!R.group) return;
  R.group.position.set(x, y, z);
  if (faceAngle != null) R.group.rotation.y = faceAngle;
}
function faceToward(x, z){
  const R = naoRefs; if (!R.group) return 0;
  return Math.atan2(x - R.group.position.x, z - R.group.position.z);
}

/* ---------- rain: real falling drops in the world + street ripples ---------- */
function buildRain(){
  const N = REDUCED ? 0 : 1500;
  rainPos = new Float32Array(Math.max(N, 1) * 3);
  for (let i = 0; i < N; i++){
    rainPos[i * 3] = (Math.random() - 0.5) * 44;
    rainPos[i * 3 + 1] = Math.random() * 20;
    rainPos[i * 3 + 2] = 24 - Math.random() * 62;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
  const streak = canvasTex(16, 64, (g)=>{
    const gr = g.createLinearGradient(0, 0, 0, 64);
    gr.addColorStop(0, "rgba(216,190,195,0)"); gr.addColorStop(0.5, "rgba(216,190,195,0.85)"); gr.addColorStop(1, "rgba(216,190,195,0)");
    g.fillStyle = gr; g.fillRect(6, 0, 4, 64);
  });
  rainPts = new THREE.Points(geo, new THREE.PointsMaterial({
    size: 0.62, map: streak.tex, transparent: true, opacity: 0,
    depthWrite: false, sizeAttenuation: true, color: 0xcbb2b4
  }));
  scene3.add(rainPts);
  const rGeo = new THREE.RingGeometry(0.75, 1, 22);
  for (let i = 0; i < 24; i++){
    const m = new THREE.Mesh(rGeo, new THREE.MeshBasicMaterial({ color: 0xb99aa0, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    m.rotation.x = -Math.PI / 2; m.position.y = 0.05; m.visible = false;
    scene3.add(m); ripples.push({ m, r: 0, max: 1, on: false });
  }
}
function tickRain(dt){
  rainAmt = lerp(rainAmt, rainTarget, 1 - Math.exp(-dt * 0.7));
  if (rainPts){
    rainPts.material.opacity = rainAmt * 0.5;
    if (rainAmt > 0.02){
      const n = rainPos.length / 3;
      for (let i = 0; i < n; i++){
        let y = rainPos[i * 3 + 1] - dt * (13 + (i % 5));
        rainPos[i * 3] += dt * 1.6; // wind slant
        if (y < 0){ y = 19 + Math.random() * 2; rainPos[i * 3] = (Math.random() - 0.5) * 44; rainPos[i * 3 + 2] = 24 - Math.random() * 62; }
        rainPos[i * 3 + 1] = y;
      }
      rainPts.geometry.attributes.position.needsUpdate = true;
    }
  }
  rippleTimer -= dt;
  if (rippleTimer <= 0 && rainAmt > 0.3 && !REDUCED){
    rippleTimer = 0.06 + Math.random() * 0.14;
    const rp = ripples.find(r => !r.on);
    if (rp){
      rp.on = true; rp.r = 0.06; rp.max = 0.3 + Math.random() * 0.4;
      rp.m.position.x = (Math.random() - 0.5) * 6.4;
      rp.m.position.z = 16 - Math.random() * 40;
      rp.m.visible = true;
    }
  }
  for (const rp of ripples){
    if (!rp.on) continue;
    rp.r += dt * 0.55;
    const k = rp.r / rp.max;
    if (k >= 1){ rp.on = false; rp.m.visible = false; continue; }
    rp.m.scale.set(rp.r, rp.r, rp.r);
    rp.m.material.opacity = 0.3 * (1 - k) * rainAmt;
  }
}

/* ---------- the void: a black hole ringed in amber, above the gate ---------- */
function buildHole(){
  holeGroup = new THREE.Group();
  const core = new THREE.Mesh(new THREE.SphereGeometry(1.55, 24, 18), new THREE.MeshBasicMaterial({ color: 0x000000 }));
  holeGroup.add(core);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(2.05, 0.13, 10, 40),
    new THREE.MeshStandardMaterial({ color: 0x2a0d10, emissive: 0xff5c61, emissiveIntensity: 2.2 }));
  rim.rotation.x = Math.PI / 2.4; holeGroup.add(rim);
  const disc = new THREE.Mesh(new THREE.RingGeometry(1.7, 3.1, 40),
    new THREE.MeshBasicMaterial({ color: 0xff5c61, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }));
  disc.rotation.x = Math.PI / 2.4; holeGroup.add(disc);
  holeGroup.add(glowSprite(11, 0.35));
  holeGroup.position.set(0, 9.6, -23.5);
  holeGroup.visible = false;
  scene3.add(holeGroup);
  const letters = ["H", "M", "O", "E", "4", "0", "4", "L", "S", "T", "?", "E"];
  letters.forEach((ch, i)=>{
    const lt = canvasTex(96, 96, (g)=>{
      g.fillStyle = "#f1e6d6"; g.font = "900 62px Georgia, serif";
      g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(ch, 48, 52);
    });
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: lt.tex, transparent: true, opacity: 0, depthWrite: false }));
    sp.scale.set(0.85, 0.85, 1);
    scene3.add(sp);
    holeLetters.push({ sp, ang: i * 0.9, rad: 3.5 + (i % 4) * 1.3, y: 2.5 + (i % 5) * 1.1, spin: 0.4 + Math.random() * 0.5 });
  });
}
function tickHole(dt, t){
  holeFade = lerp(holeFade, holeActive ? 1 : 0, 1 - Math.exp(-dt * 1.2));
  if (holeGroup){
    holeGroup.visible = holeFade > 0.02;
    holeGroup.rotation.y = t * 0.14;
    const s = 0.6 + holeFade * 0.4;
    holeGroup.scale.set(s, s, s);
  }
  for (const L of holeLetters){
    L.sp.material.opacity = holeFade * 0.95;
    if (!holeActive && holeFade <= 0.02) continue;
    L.ang += dt * L.spin; L.rad -= dt * 0.5; L.y -= dt * 0.35;
    if (L.rad < 0.5){ L.rad = 4.5 + Math.random() * 1.5; L.y = 3.5 + Math.random() * 2; }
    L.sp.position.set(
      holeGroup.position.x + Math.cos(L.ang) * L.rad,
      holeGroup.position.y - 6.5 + L.y + Math.sin(L.ang * 2) * 0.3,
      holeGroup.position.z + Math.sin(L.ang) * L.rad * 0.4
    );
  }
}

/* ---------- THE TRANSFORMATION — letter by letter. Each letter
   found turns the town a quarter more beautiful, in front of the
   player: another quarter of the windows lights in warm rose, the
   lamps rise a quarter (smoothed in tickWorld), the maroon fog
   lifts and warms a quarter (beauty, in tickWorld), the rain eases,
   the score warms — and the Eraser slows, softens, and at the
   fourth letter stops hunting and becomes petals and light. -- */
let litCount = 0, litOrderAll = [];
/* windows never snap on any more: igniting a window starts a
   ~1.1s fade-up (a negative v is a stagger delay, so a quarter of
   the town lights as a ripple of individual windows, one by one,
   not as one flat block). tickWinFades runs inside tickWorld. */
const winFades = [];
function igniteWindow(wm, delay){
  wm.emissive.setHex(0xff7a52);
  wm.color.setHex(0x5a2c22);
  wm.emissiveIntensity = 0;
  winFades.push({ m: wm, v: -(delay || 0) });
}
function tickWinFades(dt){
  for (let i = winFades.length - 1; i >= 0; i--){
    const f = winFades[i];
    f.v += dt / 1.1;
    if (f.v < 0) continue;
    const e = clamp(f.v, 0, 1);
    f.m.emissiveIntensity = 0.95 * (e * e * (3 - 2 * e));
    if (f.v >= 1){ f.m.emissiveIntensity = 0.95; winFades.splice(i, 1); }
  }
}
function lightNextQuarter(){
  if (!litOrderAll.length) litOrderAll = windowsAll.slice().sort(()=> Math.random() - 0.5);
  const per = Math.ceil(litOrderAll.length / 4);
  const upto = Math.min(litCount + per, litOrderAll.length);
  for (let i = litCount; i < upto; i++) igniteWindow(litOrderAll[i], (i - litCount) * 0.09);
  litCount = upto;
}
function onLetterFound(){
  const n = lettersFound(); // 1..4
  /* the first three letters each turn the town a quarter more
     beautiful. The fourth is carried home: the last quarter — and
     the Eraser's change — waits until the letters are placed at
     the Town Entrance (placeLetters). */
  const frac = Math.min(n, 3) / 4;
  beautyTarget = frac;
  setSun(frac);
  setWarm(frac);
  lampOnTarget = frac;
  rainTarget = REDUCED ? 0 : 1 - 0.72 * frac;
  if (n < 4) lightNextQuarter();
  /* RELIEF: a found letter drives the hunter back — he retreats for
     a few seconds and, if he was close, he is suddenly far again.
     Finding letters is how she breathes. */
  huntReliefT = 7;
  if (eraser && naoRefs.group){
    const ep = eraser.position, np = naoRefs.group.position;
    const ddx = ep.x - np.x, ddz = ep.z - np.z, dd = Math.hypot(ddx, ddz);
    if (dd < 14 && dd > 0.01){ ep.x = clamp(np.x + ddx / dd * 14.5, -15.5, 14.5); ep.z = clamp(np.z + ddz / dd * 14.5, -21, 15.8); resolveCollisions(ep, 0.45); }
  }
  AudioSys.chime(0.45 + n * 0.12);
  AudioSys.letterChime(n); // one soft, quiet tone — no jingle
  if (n === 2) AudioSys.setScoreMood("climax");
  if (n >= 4) AudioSys.bellToll(); // all four found: one distant bell — the haunted palette's own celebration, no tune
}
/* step 6 of the outline: the letters are placed at the Town
   Entrance, the name is restored — HOMETOWN — and the town, and
   the Eraser, transform fully. Then the void. */
function buildAddrFrames(){
  /* the on-screen repair, frame by frame: the typed path morphs
     into /home one character position at a time (the same frames
     __finishHome steps the real URL through) */
  addrFrames = [];
  const from = BROKEN_PATH || "/", to = "/home";
  if (from === to || from === "/"){ addrFrames = [to]; return; }
  for (let k = 0; k <= to.length; k++) addrFrames.push(to.slice(0, k) + from.slice(k));
  for (let k = to.length + 1; k <= from.length; k++) addrFrames.push(to + from.slice(k));
  if (!addrFrames.length) addrFrames = [to];
}
function placeLetters(toCity){
  quest.home = true;
  document.body.classList.add("game-done"); // the hunt is over, however it ended: every Skip game button goes away
  for (const k in letters3D){
    const L = letters3D[k];
    if (L && L.carried) L.carried.visible = false;
    if (letterState[k]) letterState[k].got = false;
  }
  eMode = "hidden";
  /* the signs are NOT rewritten here any more: the mailbox plate,
     the entrance name, the gate's 404 and the street's NOT FOUND
     signs all flip at their own beat of the staged ending, driven
     by runEndingBeats in tickWorld — nothing changes in one frame */
  beautyTarget = 1; lampOnTarget = 1; // sun/warm are driven per-frame from the ending's progress in tickWorld, not jumped to 1 here
  rainTarget = 0;
  /* THE CHEERFUL CITY ARRIVES — GRADUALLY, in front of her: the
     neighbours and the dog come out one by one across the second
     half of the transformation (runEndingBeats), and from here on
     they greet her exactly as they do at /home. It is not hidden
     and it is not a cutscene — she stays standing in the street,
     camera untouched, and can walk into it as it forms around her. */
  document.body.classList.add("beautiful");
  /* the windows do NOT snap on: every still-dark window is queued
     and lit one by one across the transformation (tickWorld) */
  if (!litOrderAll.length) litOrderAll = windowsAll.slice().sort(()=> Math.random() - 0.5);
  endingWinQueue = litOrderAll.slice(litCount);
  endingWinLit = 0;
  setSunny(true);
  cheerT = 0;
  /* THE STAGED ENDING STARTS: from this frame, tickWorld drives
     the whole transformation off endingT over ENDING_DUR seconds —
     the same clock, the same beats, for the earned placing and
     for Skip game (skipGame calls this same function). */
  endingT = 0; endingBeautyFrom = beauty; endingStep = 0; endingToCity = !!toCity;
  buildAddrFrames();
  { const ar = $("addrRepair");
    if (ar){ ar.classList.remove("on", "found");
      const at = $("addrText"); if (at) at.textContent = BROKEN_PATH;
      const as2 = $("addrState"); if (as2) as2.textContent = "404 · NOT FOUND"; } }
  if (window.__onPlace) window.__onPlace(); // the letters click into the sign; the watcher becomes the lamplighter
  AudioSys.setCheerful(true); // SOUND SWITCHES: the haunted tracks fade out, "Hymn to the Dawn" fades in (MusicSys)
  AudioSys.whoosh();
  setTimeout(()=> AudioSys.woof(), 6000); // the dog answers — when the dog is actually out (second half of the transformation)
  $("statusChip").classList.add("ok");
  if (window.__finishHome) window.__finishHome(); // the tab title becomes "Home" and the real address bar repairs itself, letter by letter — the on-screen bar in #addrRepair mirrors it visibly
  $("statusChipText").textContent = "200 OK — in the story · real status: 404";
  updateGoal();
  if (toCity){
    /* SKIPPED HERE: no void — the transformation plays out in the
       street and she stays standing in the Happy City it becomes.
       The final caption is the ending's own last beat. */
  } else {
    /* the void waits until the transformation has fully played
       out in the street (it used to cut in at 3.2s, mid-change).
       It is scheduled on the SIM clock — tickWorld sets voidPending
       when the ending completes — never on a wall-clock timeout,
       so at any frame rate or game speed the void can only start
       after the Happy City has finished arriving. */
  }
}
/* ---------- THE ENDING'S BEATS — run from tickWorld while the
   staged ending plays. p is the transformation's progress 0..1.
   Each beat fires once, in order: captions that narrate what is
   visibly happening, the signs flipping, the neighbours coming
   out one by one, and the on-screen address bar repairing itself
   letter by letter. Identical for the earned path and Skip. -- */
function runEndingBeats(p){
  /* neighbours + the dog: out one by one across the second half */
  if (npcs.length){
    const frac = clamp((p - 0.55) / 0.4, 0, 1);
    const showN = Math.floor(frac * npcs.length + 0.0001);
    for (let i = 0; i < showN; i++) if (!npcs[i].group.visible) npcs[i].group.visible = true;
    if (p >= 0.97) npcs.forEach(n => { n.group.visible = true; });
  }
  /* the on-screen address bar: fades in, then repairs itself */
  const ar = $("addrRepair");
  if (ar && addrFrames.length){
    if (p >= 0.26) ar.classList.add("on");
    if (p >= 0.3){
      const rp = clamp((p - 0.3) / 0.55, 0, 1);
      const idx = Math.min(addrFrames.length - 1, Math.floor(rp * addrFrames.length));
      const at = $("addrText"); if (at && at.textContent !== addrFrames[idx]) at.textContent = addrFrames[idx];
    }
  }
  if (endingStep === 0 && p >= 0.02){ endingStep = 1; caption("H · O · M · E — the last letters click into the sign, one by one."); }
  else if (endingStep === 1 && p >= 0.2){ endingStep = 2; caption("The fog lifts. Colour comes back down the street — and window by window, the lights follow."); }
  else if (endingStep === 2 && p >= 0.45){ endingStep = 3; if (plateSign) plateSign.setText("HOME"); caption("The Eraser stops. His coat of deleted pages opens into petals…"); }
  else if (endingStep === 3 && p >= 0.6){ endingStep = 4; caption("…a hat settles on his head, a lantern rises in his hand. He was the lamplighter all along."); }
  else if (endingStep === 4 && p >= 0.7){ endingStep = 5; if (entranceSign) entranceSign.setText("HOMETOWN"); caption("The address repairs itself, letter by letter…"); }
  else if (endingStep === 5 && p >= 0.88){ endingStep = 6;
    if (gateSign) gateSign.setText("HOME");
    flipSigns.forEach(f => { try { f.sign.setText(f.to); } catch(e){} });
    const ht = $("hudTag"); if (ht){ ht.innerHTML = "<b>FOUND</b> · /home"; ht.classList.add("foundTag"); }
    if (ar){ ar.classList.add("found"); const as3 = $("addrState"); if (as3) as3.textContent = "FOUND"; const at2 = $("addrText"); if (at2) at2.textContent = "/home"; }
    caption("404 → FOUND. The town is home again.");
  }
  else if (endingStep === 6 && p >= 0.99){ endingStep = 7; if (endingToCity) caption("The Happy City — warm lights, neighbours out, the dog underfoot. Walk around and say hello."); }
}
/* ---------- SKIP GAME — for anyone who does not want the hunt.
   Every letter counts as found (the HUD slots fill), the world
   letters are gathered up, and then the EXACT transformation the
   earned ending uses — placeLetters: fog lifts, windows light,
   neighbours and the dog come out, the Eraser becomes the
   lamplighter, the music switches to the ending track — plays in
   front of her. The only difference: no void afterwards; she is
   left standing in the Happy City itself. -- */
function skipGame(){
  if (quest.home || state.mode === "void") return;
  LETTER_ORDER.forEach(k => {
    if (quest.found.indexOf(k) < 0) quest.found.push(k);
    const L = letters3D[k];
    if (L){ if (L.world) L.world.visible = false; if (L.carried) L.carried.visible = false; }
    if (letterState[k]) letterState[k].got = true;
  });
  if (typeof eBranch !== "undefined" && eBranch) eBranch.visible = false;
  if (typeof eFloat !== "undefined" && eFloat) eFloat.visible = false;
  placeLetters(true);
}
window.__skipGame = skipGame;
/* the living town at /home: the transformation already complete */
function applyBeautifulTown(){
  beauty = 1; beautyTarget = 1; lampOnT = 1; lampOnTarget = 1;
  setWarm(1); setSun(1);
  windowsAll.forEach(wm => { wm.emissive.setHex(0xff7a52); wm.emissiveIntensity = 0.95; wm.color.setHex(0x5a2c22); });
  litCount = windowsAll.length;
  if (gateSign) gateSign.setText("HOME");
  if (plateSign) plateSign.setText("HOME");
  for (const k in letters3D){
    const L = letters3D[k];
    if (L){ if (L.world) L.world.visible = false; if (L.carried) L.carried.visible = false; }
  }
  if (eraser) eraser.position.set(8.6, 0, 12.8); // stands by the great tree, beautiful, at peace
  if (entranceSign) entranceSign.setText("HOMETOWN");
  npcs.forEach(n => { n.group.visible = true; });
  AudioSys.setCheerful(true); // the living town's sound from the first frame: "Hymn to the Dawn" alone
}
function resetTown(){
  /* a fresh hunt starts fully haunted — including every piece of
     the staged ending: no leftover lit windows, no repaired
     address bar, no FOUND tag, the Eraser un-transformed */
  endingT = -1; endingWinQueue = []; endingWinLit = 0; winFades.length = 0; lampRaiseSm = 0; voidPending = -1;
  { const ht = $("hudTag"); if (ht){ ht.innerHTML = "<b>404</b> · Page not found"; ht.classList.remove("foundTag"); }
    const ar = $("addrRepair"); if (ar) ar.classList.remove("on", "found");
    try { if (typeof U !== "undefined"){ U.tipDone = false; U.tipT = -1; } } catch(e){} }
  windowsAll.forEach(wm => { wm.emissive.setHex(0x000000); wm.emissiveIntensity = 0; wm.color.setHex(0x120a0e); });
  palaceWinMats.forEach(wm => { wm.emissive.setHex(0x30060a); wm.emissiveIntensity = 1; }); // the palace windows keep a faint dead-red glimmer — something is in there
  litCount = 0; litOrderAll = [];
  beauty = 0; beautyTarget = 0; lampOnT = 0; lampOnTarget = 0;
  lampBulbs.forEach(b => b.emissiveIntensity = 0);
  for (const k in letters3D){
    const L = letters3D[k];
    if (L){ if (L.world) L.world.visible = true; if (L.carried) L.carried.visible = false; }
    if (letterState[k]){ letterState[k].got = false; letterState[k].slot = LETTER_ORDER.indexOf(k); }
  }
  npcs.forEach(n => { n.group.visible = false; });
  if (gateSign) gateSign.setText("404");
  if (plateSign) plateSign.setText("HOM_");
  if (entranceSign) entranceSign.setText(WELCOME_TEXT);
  if (eraser){
    eraser.position.set(-13, 0, 2); eraser.rotation.y = 0; eraserHeading = 0;
    eraserMats.forEach(m => m.opacity = 0.8);
    if (eraserMats[0]){ eraserMats[0].color.setHex(0x120a0d); eraserMats[0].emissiveIntensity = 0; }
    if (eraserHeadMat){ eraserHeadMat.color.setHex(0x120a0d); eraserHeadMat.emissiveIntensity = 0; }
    if (eraserLight) eraserLight.intensity = 0;
    if (eraserGlowMat) eraserGlowMat.opacity = 0.16;
    eraserPetals.forEach(p => p.material.opacity = 0);
  }
  eMode = "branch";
  if (eBranch) eBranch.visible = true;
  if (eFloat) eFloat.visible = false;
  holeActive = false;
  setWarm(0); setSun(0); setSunny(false);
  lampTarget = 0.12;
}
function setSunny(on){
  $("scene").classList.toggle("warm", !!on);
  AudioSys.setRain(!on); AudioSys.sunny = on;
  if (on){ setWarm(1); setSun(1); rainTarget = 0; }
}

/* ---------- per-frame world life: sway, flicker, sun, fog ---------- */
const fogRainCol = new THREE.Color(0x050d12), fogSunCol = new THREE.Color(0xe6c491); // haunted: near-black teal night fog (3D town only — the UI stays maroon/coral); ending: warm sunrise haze over the green cheerful town // cheerful sky: a pale phosphor-bone tint — bright, green, nothing like the maroon
const hemiDeadCol = new THREE.Color(0x5f8296), hemiCheerCol = new THREE.Color(0xd8eec0); // dead-town sky light: cold teal moonlight
const leafDeadCols = [new THREE.Color(0x2a1a20), new THREE.Color(0x33202a)], leafWarmCols = [new THREE.Color(0x4d8a2a), new THREE.Color(0x5da338)]; // cheerful trees: real green
const erCloakDead = new THREE.Color(0x120a0d), erCloakWarm = new THREE.Color(0x7a3542);
const erHeadDead = new THREE.Color(0x120a0d), erHeadWarm = new THREE.Color(0xe6c4ae);
let driftPts = null, driftPos = null, driftSeed = [];
function buildDrift(){
  // AMBIENT LIFE: petals / leaves / embers on the air at all times —
  // in the dead town they read as cold embers and ash, in the living
  // town as petals. One Points cloud, drifting on delta time.
  const N = REDUCED ? 0 : 130;
  driftPos = new Float32Array(Math.max(N, 1) * 3);
  for (let i = 0; i < N; i++){
    driftPos[i * 3] = (Math.random() - 0.5) * 44;
    driftPos[i * 3 + 1] = 0.4 + Math.random() * 7;
    driftPos[i * 3 + 2] = 18 - Math.random() * 44;
    driftSeed.push({ ph: Math.random() * 7, sp: 0.5 + Math.random() * 0.9, sw: 0.3 + Math.random() * 0.7 });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(driftPos, 3));
  const dot = canvasTex(32, 32, (g)=>{
    const gr = g.createRadialGradient(16, 16, 1, 16, 16, 15);
    gr.addColorStop(0, "rgba(255,190,160,0.95)"); gr.addColorStop(0.55, "rgba(255,138,112,0.45)"); gr.addColorStop(1, "rgba(255,138,112,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
  });
  driftPts = new THREE.Points(geo, new THREE.PointsMaterial({
    size: 0.34, map: dot.tex, transparent: true, opacity: 0.55,
    depthWrite: false, sizeAttenuation: true, color: 0xffc4ae
  }));
  scene3.add(driftPts);
}
/* FOG BANKS — the fog DRIFTS through the town in the 3D world
   itself: six huge, soft, near-transparent banks sliding slowly
   down the streets on the shared wind, wrapping at the town's
   edges, breathing in opacity, and thinning away as beauty rises.
   Constant slow velocity + sine breathing = no pops, no jitter. */
function buildFogBanks(){
  fogBanks = [];
  const ft = canvasTex(128, 128, (g)=>{
    const gr = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    gr.addColorStop(0, "rgba(216,190,198,0.85)"); gr.addColorStop(0.55, "rgba(216,190,198,0.35)"); gr.addColorStop(1, "rgba(216,190,198,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  });
  for (let i = 0; i < 6; i++){
    const m = new THREE.SpriteMaterial({ map: ft.tex, transparent: true, opacity: 0.07, depthWrite: false, color: 0xb99aa2 });
    const sp = new THREE.Sprite(m);
    const sx = 24 + Math.random() * 14;
    sp.scale.set(sx, sx * 0.36, 1);
    sp.position.set((Math.random() - 0.5) * 52, 1.6 + Math.random() * 2.2, 16 - Math.random() * 38);
    scene3.add(sp);
    fogBanks.push({ sp, mat: m, base: 0.05 + Math.random() * 0.05, speed: 0.28 + Math.random() * 0.3, ph: Math.random() * 7, y0: sp.position.y });
  }
}
function tickFogBanks(dt, t){
  const fogAmt = (1 - beauty * 0.88) * (0.75 + huntMenace * 0.45); // the hunt thickens it; the cheerful town nearly clears it
  for (const b of fogBanks){
    b.sp.position.x += dt * b.speed * (0.6 + gustAt(t) * 0.7);
    b.sp.position.z += Math.sin(t * 0.1 + b.ph) * dt * 0.12;
    if (b.sp.position.x > 32) b.sp.position.x = -32;
    b.sp.position.y = b.y0 + Math.sin(t * 0.16 + b.ph) * 0.25;
    b.mat.opacity = b.base * fogAmt * (0.8 + 0.2 * Math.sin(t * 0.23 + b.ph));
  }
}
function tickDrift(dt, t){
  if (!driftPts || !driftPos) return;
  const n = driftSeed.length;
  for (let i = 0; i < n; i++){
    const sd = driftSeed[i];
    driftPos[i * 3] += Math.sin(t * sd.sw + sd.ph) * dt * 0.35 + dt * 0.22; // slow sideways air
    driftPos[i * 3 + 1] -= dt * 0.16 * sd.sp; // falling, slower than rain
    driftPos[i * 3 + 2] += Math.cos(t * sd.sw * 0.8 + sd.ph) * dt * 0.3;
    if (driftPos[i * 3 + 1] < 0.15){
      driftPos[i * 3] = (Math.random() - 0.5) * 44;
      driftPos[i * 3 + 1] = 6.5 + Math.random() * 2;
      driftPos[i * 3 + 2] = 18 - Math.random() * 44;
    }
  }
  driftPts.geometry.attributes.position.needsUpdate = true;
  driftPts.material.opacity = 0.4 + beauty * 0.3;
}
function tickWorld(dt, t){
  tickRain(dt);
  tickDrift(dt, t);
  tickFogBanks(dt, t);
  tickHole(dt, t);
  tickScary(dt, t);
  tickManor(dt, t);
  tickWinFades(dt);
  if (treeTop){ // the great tree breathes with the same gusts as the dead trees and the gate — one wind for the whole town
    const g2 = gustAt(t);
    treeTop.rotation.z = (Math.sin(t * 0.8) * 0.02 + Math.sin(t * 1.9 + 0.6) * 0.007) * (0.35 + g2);
    treeTop.rotation.x = Math.sin(t * 0.63 + 2) * 0.012 * (0.35 + g2);
  }
  if (eBranch && eMode === "branch"){ eBranch.rotation.z = Math.sin(t * 1.1) * 0.09; eBranch.scale.setScalar(2.1 * (1 + 0.07 * Math.sin(t * 2.6))); }
  if (catTail) catTail.rotation.x = Math.sin(t * 1.8) * 0.35 - 0.3;
  /* beauty turns slowly — about six seconds from dead to beautiful.
     During the ending it does not lerp at all: it is DRIVEN by the
     staged transformation's own clock, from wherever it was when
     the letters were placed to full over ENDING_DUR seconds, so
     the colour wave / sunrise takes the same visible time on the
     earned path (from ~0.75) and on Skip game (from 0) — several
     seconds of fog lifting and palette warming either way, with
     the warm/sun film grades ramping on the same progress. */
  if (endingT >= 0){
    endingT += dt;
    const ep = clamp(endingT / ENDING_DUR, 0, 1);
    const ee = ep * ep * (3 - 2 * ep); // smoothstep: slow, fast, slow — a wave, not a ramp cut
    beauty = endingBeautyFrom + (1 - endingBeautyFrom) * ee;
    setWarm(ep); setSun(ep);
    /* the window light wave: still-dark windows ignite one by one
       across the first ~85% of the transformation */
    if (endingWinQueue.length && endingWinLit < endingWinQueue.length){
      const should = Math.floor(clamp(endingT / (ENDING_DUR * 0.85), 0, 1) * endingWinQueue.length);
      while (endingWinLit < should){ igniteWindow(endingWinQueue[endingWinLit], 0); endingWinLit++; litCount++; }
    }
    runEndingBeats(ep);
    if (ep >= 1){ endingT = -1; beauty = 1; beautyTarget = 1; if (!endingToCity) voidPending = 1.4; }
  } else {
    beauty = lerp(beauty, beautyTarget, 1 - Math.exp(-dt * 0.55));
  }
  /* the void, on the sim clock: only ever after the transformation
     above has completed, plus a held breath in the finished city */
  if (voidPending > 0){ voidPending -= dt; if (voidPending <= 0 && state.mode === "explore" && quest.home){ voidPending = -1; startVoid(); } }
  if (cheerT >= 0){ cheerT += dt; if (cheerT > 6.5) cheerT = -1; }
  /* THE FLOOD, in front of her: every registered surface repaints
     from its maroon dead colour to its palette cheerful colour as
     beauty rises — grass, trees, houses, roofs, streets — the beams
     pulse, the entrance arrows bob, the doorways brighten, and the
     flowers grow out of the ground. Nothing swaps in one frame. */
  cheerMats.forEach(cm => { cm.mat.color.copy(cm.dead).lerp(cm.cheer, beauty); });
  if (flowerGroup){ flowerGroup.visible = beauty > 0.03; flowerGroup.scale.set(1, Math.max(beauty, 0.001), 1); }
  /* nameplates keep a capped on-screen size: they grow with distance
     (readable across town) but never balloon or overflow the frame
     when a camera passes near one */
  if (camera) for (let ni = 0; ni < nameplates.length; ni++){
    const np2 = nameplates[ni];
    const dnp = camera.position.distanceTo(np2.sp.position);
    const wnp = clamp(dnp * 0.52, 4.0, np2.w);
    np2.sp.scale.set(wnp, wnp * 192 / 1024, 1);
  }
  letterBeams.forEach(b => {
    b.beamMat.opacity = 0.52 + 0.2 * Math.sin(t * 3.1 + b.ph);
    b.ringMat.opacity = 0.68 + 0.3 * Math.sin(t * 3.1 + b.ph);
    if (b.eBeam && b.group) b.group.visible = (eMode === "branch");
  });
  entranceMarkers.forEach(mk => {
    mk.cone.position.y = 3.1 + Math.sin(t * 2.2 + mk.ph) * 0.16;
    mk.cone.rotation.y = t * 1.4 + mk.ph;
    const rs = 1 + 0.15 * Math.sin(t * 2.6 + mk.ph); mk.ring.scale.set(rs, rs, 1);
  });
  doorGlowMats.forEach(m => { m.emissiveIntensity = 0.25 + beauty * 1.15 + 0.08 * Math.sin(t * 7); });
  if (endingT < 0 && Math.abs(beauty - beautyTarget) < 0.002) beauty = beautyTarget;
  /* the lamps: dead dark until lampOnTarget rises with the letters,
     then warm, with the same living flicker as any real flame.
     lampOnT itself eases toward the target — nothing snaps on. */
  lampOnT = lerp(lampOnT, lampOnTarget, 1 - Math.exp(-dt * 0.7));
  lampGlows.forEach((m, i)=>{ m.opacity = lampOnT * (0.6 + 0.12 * Math.sin(t * 9 + i * 1.7) * Math.sin(t * 5.3 + i)); });
  lampBulbs.forEach(b => b.emissiveIntensity = lampOnT * 1.5);
  /* light & fog follow the transformation: before the E, the fog is
     thick maroon dark and the town is cold; after it, the fog lifts,
     warms, and the warm light comes up like a held breath let go */
  const breathe = REDUCED ? 0 : 0.045 * Math.sin(t * 0.055) + 0.03 * Math.sin(t * 0.021 + 1.3);
  if (hemi){ hemi.intensity = lerp(0.30, 1.08, beauty) + breathe; hemi.color.copy(hemiDeadCol).lerp(hemiCheerCol, beauty); }
  if (sunLight) sunLight.intensity = beauty * 1.75; // warm sun, full strength in the cheerful town
  if (moonLight) moonLight.intensity = lerp(0.24, 0.18, beauty);
  if (scene3 && scene3.fog){
    fogColor.copy(fogRainCol).lerp(fogSunCol, beauty);
    const base = ((state.mode === "explore" ? 0.036 : 0.033) + huntMenace * 0.0075 * (1 - beauty)) * SEED_FOG; // DARKER NIGHT: deeper fog — distant houses fall off into the dark much sooner, while at lantern range (~10 units) the street still reads clearly; the fog closes in as the hunter nears — and its thickness is seeded from the wrong address
    scene3.fog.density = lerp(base, 0.0055, beauty); // the fog truly lifts — you can see across the green town
  }
  if (leafMats[0]) leafMats.forEach((m, i)=> m.color.copy(leafDeadCols[i % 2]).lerp(leafWarmCols[i % 2], beauty));
  /* THE ERASER BECOMES BEAUTIFUL: the blank mask softens to warm
     bone, the black coat warms to deep rose and starts to glow at
     its edges, its 404 dissolves, a warm light stands around it,
     and the coat of deleted pages opens into drifting petals. */
  if (eraserMats[0]){
    eraserMats[0].color.copy(erCloakDead).lerp(erCloakWarm, beauty);
    eraserMats[0].emissiveIntensity = beauty * 0.38;
  }
  if (eraserHeadMat){
    eraserHeadMat.color.copy(erHeadDead).lerp(erHeadWarm, beauty);
    eraserHeadMat.emissiveIntensity = beauty * 0.3;
  }
  if (eraserLight) eraserLight.intensity = beauty * 1.35;
  if (eraserGlowMat) eraserGlowMat.opacity = lerp(0.16, 0.55, beauty) * (eraserMats[0] ? eraserMats[0].opacity : 1);
  if (eraserTag && eraserMats[0]) eraserTag.material.opacity = 0.85 * eraserMats[0].opacity * (1 - beauty);
  eraserPetals.forEach(p => {
    const u = p.userData;
    p.material.opacity = beauty * 0.92 * (eraserMats[0] ? eraserMats[0].opacity : 1);
    if (beauty > 0.02){
      const a = u.a + t * u.sp * 0.35, r = u.r * (1 + beauty * 0.55);
      p.position.x = Math.cos(a) * r;
      p.position.z = Math.sin(a) * r;
      p.position.y = u.y + Math.sin(t * 0.7 + u.ph) * 0.16 + beauty * 0.3;
      p.rotation.set(t * u.sp + u.ph, u.ph, t * u.sp * 0.6);
      const s = 0.4 + beauty * 0.9; p.scale.set(s, s, s);
    }
  });
  /* the lamplighter's raise: a damped 0..1 that follows beauty past
     the halfway mark — it poses the Eraser's arm (tickEraser) and
     raises his lantern (the helpers tick). Damped, never a snap. */
  /* gated on the placing itself: while the hunt is still on he only
     begins to soften (a quarter of the raise at most, as the letters
     light the town) — the full lamplighter's raise is the ending's */
  const lrTarget = clamp((beauty - 0.5) / 0.3, 0, 1) * ((quest.home || IS_HOME_PATH) ? 1 : 0.25);
  lampRaiseSm = lerp(lampRaiseSm, lrTarget, 1 - Math.exp(-dt * 2.2));
  // the un-found letters bob AND pulse where they wait — breathing
  // beacons: the pulse is two beating sines (never a metronome) and
  // it drives the scale, the halo AND the real light together
  letterWorlds.forEach(L => {
    const pulse = 0.5 + 0.32 * Math.sin(t * 2.3 + L.ph) + 0.18 * Math.sin(t * 3.9 + L.ph * 1.7);
    L.g.position.y = L.y0 + Math.sin(t * 1.3 + L.ph) * 0.09;
    L.g.rotation.y = t * 0.5 + L.ph;
    L.g.scale.setScalar(1.35 * (1 + 0.07 * Math.sin(t * 2.3 + L.ph)));
    if (L.glowMat) L.glowMat.opacity = 0.55 + pulse * 0.5;
    if (L.light) L.light.intensity = 1.6 + pulse * 1.1;
  });
  if (fountainMat) fountainMat.opacity = 0.5 + 0.14 * Math.sin(t * 1.8);
  // the collected letters float beside her, in the order found
  if (naoRefs.group){
    const p = naoRefs.group.position;
    const offs = [[0.55, 1.25, 0.25], [-0.55, 1.42, 0.2], [0.5, 1.58, -0.3], [-0.45, 1.72, -0.2]];
    for (const k in letters3D){
      const L = letters3D[k], st = letterState[k];
      if (L && L.carried && st && st.got){
        const o = offs[st.slot % 4];
        L.carried.position.set(p.x + o[0], o[1] + Math.sin(t * 2.2 + st.slot * 1.3) * 0.06, p.z + o[2]);
        L.carried.rotation.y = t * 0.8 + st.slot;
      }
    }
  }
  tickNPCs(dt, t);
}
function renderWorld(){
  if (renderer) renderer.render(scene3, camera);
}

/* =====================================================================
   EXPLORE — walk the same animated town. She walks when you do:
   WASD / arrows / the touch stick move her along the street, the
   camera follows behind her. Zones: TREE 0.30 · MAILBOX 0.62 ·
   GATE 0.96 — the quest, played by hand, by moving only.
   ===================================================================== */
const ZONES = { tree: 0.30, stair: 0.50, mailbox: 0.62, gate: 0.96 };
/* the quest targets as PLACES in the bigger town (x, z): the four
   letters hide in four different quarters — H in the east market
   lane, O in the east shrine lane, M on the north cross-street,
   E in the great tree at the end of the west alley */
const PLACES = { h: { x: 0, z: -17.3 }, o: { x: -11.2, z: -6 }, m: { x: 6.2, z: -4.5 }, e: { x: 10.6, z: 9.3 }, tree: { x: 10.6, z: 9.3 }, entrance: { x: -8, z: 13.5 }, mailbox: { x: 3.6, z: -6.6 }, gate: { x: 0, z: -21.2 } };
function targetPlace(){
  if (IS_HOME_PATH || quest.home) return PLACES.entrance;
  if (allFound()) return PLACES.entrance;
  const k = currentLetter();
  return k ? PLACES[k] : PLACES.entrance;
}
/* =====================================================================
   THE MAP — one button (Map, or the M key), one panel. A live
   top-down drawing of the whole town on a 2D canvas: every landmark,
   the letters found and still to find, Nao's live position, and the
   Eraser's. Tap a place to name it. M / Esc / the Map button closes
   it. While it is open she stands still — no confusion, no drift.
   ===================================================================== */
const MAP_PLACES = [
  { name: "Railway Station", letter: "H", x: 0, z: -19.6 },
  { name: "Clock Tower", letter: "O", x: -12.5, z: -6 },
  { name: "Post Office", letter: "M", x: 6.2, z: -4.5 },
  { name: "Great Tree", letter: "E", x: 11.5, z: 8.5 },
  { name: "Fountain Square", x: 0, z: 0.5 },
  { name: "Town Entrance — place the letters here", x: -8, z: 13.5 },
  { name: "Exit Road — To the Outside", x: 2.5, z: 16.2 }
];
let mapOpen = false, mapPinned = "", mapLastReadout = "";
function letterFoundOnMap(L){ return IS_HOME_PATH || quest.home || quest.found.indexOf(L.toLowerCase()) >= 0; }
function setMap(open){
  mapOpen = !!open;
  if (mapOpen) mapPinned = "";
  const ov = $("mapOverlay"); if (ov) ov.classList.toggle("open", mapOpen);
  const b = $("mapBtn"); if (b) b.setAttribute("aria-pressed", String(mapOpen));
  if (mapOpen) drawMap(0);
}
function mapXY(x, z, W, H){ return [ (x + 17) / 32 * W, (z + 23) / 40 * H ]; }
function drawMap(t){
  const cv = $("mapCanvas"); if (!cv) return;
  const g = cv.getContext("2d"); if (!g) return;
  const W = cv.width, H = cv.height;
  const wrect = (x0, z0, x1, z1, fill)=>{
    const a = mapXY(x0, z0, W, H), b = mapXY(x1, z1, W, H);
    g.fillStyle = fill; g.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
  };
  g.fillStyle = "#170a0e"; g.fillRect(0, 0, W, H);
  wrect(-16, -22, 14, 16.8, "#1e0d13"); // the town ground
  const road = "#2e1a21";
  wrect(-3.7, -21.5, 3.7, 16, road);            // the main street, north–south
  wrect(-15, -1.6, 15, 2.6, road);              // the cross road through the square
  wrect(-16, 3.7, 0, 8.3, road);                // west alley to the tree side
  wrect(0, -4.3, 14, 0.3, road);                // east market lane
  wrect(0, -16.3, 14, -11.7, road);             // east shrine lane
  wrect(-14, -14.2, 0, -9.8, road);             // north cross-street
  wrect(-1.2, 15.2, 1.2, 17.2, road);           // the exit road, south
  g.strokeStyle = "rgba(241,230,214,.28)"; g.lineWidth = 1;
  g.strokeRect(...(()=>{ const a = mapXY(-16, -22, W, H), b = mapXY(14, 16.8, W, H); return [a[0], a[1], b[0] - a[0], b[1] - a[1]]; })());
  // houses: plain blocks along the streets
  g.fillStyle = "rgba(201,178,153,.4)";
  [[-6.2, 11], [5.8, 10], [-6.2, 5], [5.8, 4], [-6.2, -5], [5.8, -9], [-6.2, -12], [5.8, -16], [-11, 11], [10, -13]].forEach(([hx, hz])=>{
    const p = mapXY(hx, hz, W, H); g.fillRect(p[0] - 8, p[1] - 6, 16, 12);
  });
  // the fountain, centre of the square
  const fp = mapXY(0, 0.5, W, H);
  g.beginPath(); g.arc(fp[0], fp[1], 15, 0, 7); g.fillStyle = "#3a2530"; g.fill();
  g.lineWidth = 1.5; g.strokeStyle = "rgba(241,230,214,.5)"; g.stroke();
  // landmarks: a badge (the letter, red while lost, phosphor once
  // found) and a plain bone label anyone can read
  g.font = "700 11px ui-monospace, Menlo, Consolas, monospace";
  MAP_PLACES.forEach(p0 => {
    const p = mapXY(p0.x, p0.z, W, H);
    const found = p0.letter ? letterFoundOnMap(p0.letter) : false;
    g.beginPath(); g.arc(p[0], p[1], 11, 0, 7);
    g.fillStyle = p0.letter ? (found ? "#9dff7a" : "#ff5c61") : "#f1e6d6"; g.fill();
    g.lineWidth = 2; g.strokeStyle = "#12090c"; g.stroke();
    g.fillStyle = "#1d0508"; g.font = "900 12px Georgia, serif"; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(p0.letter || "·", p[0], p[1] + 1);
    if (p0.letter && !found && !IS_HOME_PATH && currentLetter() === p0.letter.toLowerCase()){
      g.beginPath(); g.arc(p[0], p[1], 20 + Math.sin((t || 0) * 4) * 4, 0, 7);
      g.lineWidth = 2.5; g.strokeStyle = "#9dff7a"; g.stroke();
      g.fillStyle = "#9dff7a"; g.font = "900 10px ui-monospace, Menlo, monospace"; g.textAlign = "center";
      g.fillText("GO", p[0], p[1] - 22);
    }
    const label = p0.letter ? (p0.name + " (" + p0.letter + (found ? " · found" : " · to find") + ")") : p0.name;
    g.font = "700 11px ui-monospace, Menlo, Consolas, monospace";
    g.fillStyle = "#f1e6d6"; g.textBaseline = "middle";
    if (p0.x > 5){ g.textAlign = "right"; g.fillText(label, p[0] - 16, p[1]); }
    else { g.textAlign = "left"; g.fillText(label, p[0] + 16, p[1]); }
  });
  // the Eraser — a dark ring with an ink edge, wherever it stands
  if (eraser && !(quest.home && eraserMats[0] && eraserMats[0].opacity <= 0.02)){
    const ep = mapXY(eraser.position.x, eraser.position.z, W, H);
    g.beginPath(); g.arc(ep[0], ep[1], 7, 0, 7);
    g.fillStyle = "#120a0d"; g.fill(); g.lineWidth = 2; g.strokeStyle = "#ff5c61"; g.stroke();
    g.fillStyle = "#ff8a70"; g.font = "700 10px ui-monospace, Menlo, monospace"; g.textAlign = "left"; g.textBaseline = "middle";
    g.fillText(beauty > 0.9 ? "ERASER · AT PEACE" : "ERASER", ep[0] + 11, ep[1]);
  }
  // Nao — a bone dot with an ink ring, pulsing gently, always live
  if (naoRefs.group){
    const np = mapXY(naoRefs.group.position.x, naoRefs.group.position.z, W, H);
    const pr = 6 + (REDUCED ? 0 : Math.sin((t || 0) * 3) * 1.2);
    g.beginPath(); g.arc(np[0], np[1], pr + 4, 0, 7); g.strokeStyle = "rgba(255,92,97,.55)"; g.lineWidth = 1.5; g.stroke();
    g.beginPath(); g.arc(np[0], np[1], pr, 0, 7); g.fillStyle = "#f1e6d6"; g.fill();
    g.lineWidth = 2; g.strokeStyle = "#12090c"; g.stroke();
    g.fillStyle = "#f1e6d6"; g.font = "900 11px ui-monospace, Menlo, monospace"; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("NAO", np[0], np[1] - 16);
  }
  // north arrow + the way out
  g.fillStyle = "#f1e6d6"; g.font = "900 13px ui-monospace, Menlo, monospace"; g.textAlign = "right";
  g.fillText("N ↑", W - 12, 16);
  const xp = mapXY(0, 16.6, W, H);
  g.font = "700 10px ui-monospace, Menlo, monospace"; g.textAlign = "center";
  g.fillText("↓ EXIT", xp[0], xp[1] + 4);
  // the letter chips + the readout line under the map
  [["H", "mapChipH", "H — STATION"], ["O", "mapChipO", "O — CLOCK TOWER"], ["M", "mapChipM", "M — POST OFFICE"], ["E", "mapChipE", "E — GREAT TREE"]].forEach(([L, id, base])=>{
    const el = $(id); if (!el) return;
    const f = letterFoundOnMap(L);
    el.textContent = base + (f ? " · FOUND" : " · TO FIND");
    el.classList.toggle("on", f);
  });
  const foundList = LETTER_ORDER.filter(k => letterFoundOnMap(k.toUpperCase())).map(k => k.toUpperCase());
  const lostList = LETTER_ORDER.filter(k => !letterFoundOnMap(k.toUpperCase())).map(k => k.toUpperCase());
  const def = (IS_HOME_PATH || quest.home)
    ? "The cheerful city — every letter is home, the town is lit, and the Eraser stands at peace. Nao is the little lantern; choose a place to learn its name."
    : "Letters found: " + (foundList.join(" · ") || "none yet") + " — still to find: " + (lostList.join(" · ") || "none") + ". Nao is the little lantern, the Eraser is the grey smudge. Choose a place to learn its name.";
  const msg = mapPinned || def;
  if (msg !== mapLastReadout){ mapLastReadout = msg; const ro = $("mapReadout"); if (ro) ro.textContent = msg; }
}
const walk = { progress: 0.04, moving: false, running: false, back: false, stepTimer: 0 };
const keys = {};
let exploreStarted = false, zoomOff = 0, bobPhase = 0;
/* CAMERA-RELATIVE WALK + FOLLOW-BEHIND CAMERA: WASD is read
   against the CAMERA, not against Nao's body —
   W walks away from the camera, S toward it, A/D strafe left/right.
   Nao turns smoothly to face the direction she is actually moving.
   The camera yaw (followYaw) chases her movement direction with
   frame-rate-independent exponential damping, so the camera swings
   round and settles BEHIND her, facing the way she walks: walk W to
   the station, turn around and walk home, and the camera swings
   behind her again — home is in front of her on screen, never the
   station at her back. While she stands still the camera holds its
   yaw and only glides after her position. Desired camera position =
   Nao − forward(followYaw) × CAM_DIST + CAM_HEIGHT, damped with
   1 − exp(−sharpness × dt); the look target sits slightly above her
   and ahead of her, along the same forward. The camera is pushed out
   of every house footprint, so it never goes inside one. */
const CAM_DIST = 8.6, CAM_HEIGHT = 4.4; // lower, more cinematic follow angle
let followYaw = Math.PI, pitchOff = 0, camRollSm = 0; // she starts facing north (−Z); the camera starts behind her, to the south
let moveAcc = 0; // fixed-timestep accumulator for movement + collision (120 Hz steps)
const _vc = new THREE.Vector3();
/* frame-rate-independent exponential damping (the researched form):
   dampF is THREE.MathUtils.damp where the library provides it */
const dampF = (x, y, lambda, dt)=> (THREE.MathUtils && THREE.MathUtils.damp) ? THREE.MathUtils.damp(x, y, lambda, dt) : lerp(x, y, 1 - Math.exp(-lambda * dt));
function dampAngle(cur, target, lambda, dt){
  let d = target - cur;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return cur + d * (1 - Math.exp(-lambda * dt));
}
/* round blockers that are not AABB colliders (fountain, tree, tower) — preallocated, no per-frame arrays */
const CIRCLE_BLOCKERS = [[0, 0.5, 2.1], [11.5, 8.5, 1.1], [-12.5, -6, 1.3]];
const vel = { x: 0, z: 0 };
/* R — respawn at the Town Entrance if she gets stuck. She is placed
   back at the entrance and her velocity is zeroed; the camera is NOT
   moved — it glides after her on its damped lerp, as always. */
function respawnNao(){
  if (!naoRefs.group) return;
  vel.x = 0; vel.z = 0;
  naoHeading = Math.PI; followYaw = Math.PI; turnVel = 0; speedSm = 0; moveAcc = 0;
  placeNao(0.8, 0, 13.0, Math.PI);
}
const IS_TOUCH = (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) || "ontouchstart" in window;
const joyVec = { x: 0, y: 0, active: false };
let touchRun = false; // the touch RUN button (hold) — phones have no Shift key
function snapCamBehind(){
  // Only used at boot, before the first frame: park the camera behind
  // Nao at the follow yaw so play opens already settled. In play the
  // camera is never set directly — it is damped (updateExplore).
  if (!naoRefs.group) return;
  const p = naoRefs.group.position;
  camPos.set(p.x - Math.sin(followYaw) * CAM_DIST, CAM_HEIGHT, clamp(p.z - Math.cos(followYaw) * CAM_DIST, -25.5, 26));
  camLook.set(p.x, 1.3, p.z);
}
/* in the game the top-right buttons carry short labels (Home, Sound);
   everywhere else they carry their full labels again */
function refreshChromeLabels(){
  const explore = state.mode === "explore";
  const hl = $("homeLink");
  if (hl) hl.textContent = explore ? "Home" : "Take me home";
  const mb = $("muteBtn");
  if (mb) mb.textContent = AudioSys.muted ? "Sound: off" : "Sound: on";
}
function startExplore(fromTitle){
  state.mode = "explore"; document.body.className = "mode-explore" + ((IS_HOME_PATH || quest.home) ? " beautiful" : "");
  if (naoRefs.group) naoRefs.group.scale.setScalar(0.62); // STEP 1B: her true size — a child, about 1.1m
  if (camera){ camera.fov = 50; camera.updateProjectionMatrix(); }
  if (hemi) hemi.intensity = 0.7;
  document.body.classList.remove("letterboxed");
  $("scene").classList.remove("dim");
  $("scene").style.transform = ""; $("scene").style.opacity = "";
  caption("");
  holeActive = false;
  vel.x = 0; vel.z = 0; pitchOff = 0; zoomOff = 0;
  if (!exploreStarted || fromTitle){
    exploreStarted = true;
    if (IS_HOME_PATH) applyBeautifulTown(); else resetTown();
    quest.found = []; quest.home = false;
    walk.progress = 0.23;
    rainTarget = IS_HOME_PATH ? 0 : (REDUCED ? 0 : SEED_RAIN);
    lampTarget = 0.35;
    followYaw = Math.PI;
    naoHeading = Math.PI; turnVel = 0; speedSm = 0; moveAcc = 0;
    placeNao(0.8, 0, 13.0, Math.PI); // she enters at the Town Entrance, south-west, facing north into Hometown
    if (!IS_HOME_PATH && eraser) eraser.position.set(3.4, 0, 0.5); // PACING: he is already waiting at the fog edge up the street — in sight within the first seconds of the walk, never on top of her
    // NO camera snap on Begin: camPos keeps the orbiting intro
    // position and updateExplore's damping glides it down behind her
    // over the first second or so.
    camLook.set(0.8, 1.3, 13.0);
    if (window.__beginIntro) window.__beginIntro(); // slow fly-over of the town, ending behind Nao (any key skips; reduced motion = cut)
  } else {
    // resume where she stands: the camera keeps the yaw it had and
    // glides back behind her on the same damping — never a snap
    if (naoRefs.group){
      walk.progress = clamp((SOUTH_Z - naoRefs.group.position.z) / (SOUTH_Z - NORTH_Z), 0.02, 0.985);
    }
  }
  AudioSys.setScoreMood((IS_HOME_PATH || quest.home) ? "home" : "search");
  if (!IS_HOME_PATH && !quest.home) AudioSys.setMenace(0); // a fresh hunt starts quiet — he builds from the fog
  updateGoal();
  $("exploreHint").textContent = ""; // the game has no words — movement only
  refreshChromeLabels();
}
function setQuest(step, sub, found){
  const qs = $("questStep"), qb = $("questSub"), qc = $("questChipState");
  if (qs) qs.textContent = step;
  if (qb) qb.textContent = sub;
  if (qc) qc.textContent = found ? "STATUS: FOUND · 200" : "STATUS: NOT FOUND";
}
/* the game's only on-screen guide: one small pictogram per stage —
   tree, mailbox, gate, home — plus a tiny arrow that points the way.
   No words in the game; the label lives in aria-label only. */
const GOAL_ICONS = {
  tree: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 L19 10 H15.5 L20 16 H4 L8.5 10 H5 Z" fill="#5a3038"/><rect x="11" y="16" width="2" height="5" fill="#4a2c22"/><circle cx="15.5" cy="8.5" r="2.4" fill="#FF5C61"/></svg>',
  mailbox: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10 a5 5 0 0 1 5-5 h6 a5 5 0 0 1 5 5 v3 H3 Z" fill="#6e4048"/><rect x="10.4" y="13" width="2.2" height="7" fill="#4a2c22"/><rect x="16.6" y="6.5" width="1.8" height="6" fill="#8e2f36"/><circle cx="17.5" cy="6" r="1.6" fill="#FF5C61"/></svg>',
  gate: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 5 H22 V8 H2 Z" fill="#c1444a"/><path d="M5 10 H19 V12.6 H5 Z" fill="#8e2f36"/><rect x="6" y="8" width="2.4" height="13" fill="#c1444a"/><rect x="15.6" y="8" width="2.4" height="13" fill="#c1444a"/></svg>',
  home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 L22 12 H19 V21 H14 V15 H10 V21 H5 V12 H2 Z" fill="#9dff7a"/></svg>',
  void: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.5" fill="#0a0a0c"/><circle cx="12" cy="12" r="9" fill="none" stroke="#FF5C61" stroke-width="2.4"/></svg>',
  letterH: '<svg viewBox="0 0 24 24" aria-hidden="true"><text x="12" y="17.5" text-anchor="middle" font-family="Georgia,serif" font-weight="700" font-size="15" fill="#FF5C61">H</text></svg>',
  letterO: '<svg viewBox="0 0 24 24" aria-hidden="true"><text x="12" y="17.5" text-anchor="middle" font-family="Georgia,serif" font-weight="700" font-size="15" fill="#FF5C61">O</text></svg>',
  letterM: '<svg viewBox="0 0 24 24" aria-hidden="true"><text x="12" y="17.5" text-anchor="middle" font-family="Georgia,serif" font-weight="700" font-size="15" fill="#FF5C61">M</text></svg>',
  letterE: '<svg viewBox="0 0 24 24" aria-hidden="true"><text x="12" y="17.5" text-anchor="middle" font-family="Georgia,serif" font-weight="700" font-size="15" fill="#FF5C61">E</text></svg>'
};
function goalIcon(kind, label){
  goal('<span class="gIcon">' + GOAL_ICONS[kind] + '</span>' +
    (kind === "home" ? '' : '<span class="gArrow" id="goalArrow"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 L19 15 H5 Z" fill="#FF8A70"/></svg></span>'));
  $("goalLine").setAttribute("aria-label", label);
}
function collectLetter(k){
  quest.found.push(k);
  const L = letters3D[k];
  if (L){ if (L.world) L.world.visible = false; if (L.carried) L.carried.visible = true; }
  if (k === "e") eMode = "carried";
  if (letterState[k]){ letterState[k].got = true; letterState[k].slot = quest.found.length - 1; }
  AudioSys.paperCatch();
  if (window.__onLetter) window.__onLetter(k); // pickup theatre: sparks, the letter flies into its HUD slot
  onLetterFound(); // the town turns a quarter more beautiful, in front of her
  updateGoal(); // no toast, no words: the letter now floats beside her, the goal icon shows the next one
}
function updateGoal(){
  document.body.classList.toggle("game-done", !!quest.home); // Skip game only exists while there is a hunt to skip
  if (IS_HOME_PATH){
    setQuest("HOME — YOU ARE ALREADY HERE", "The town is alive: lit windows, neighbours out, dogs underfoot. Walk around and say hello.", true);
    goalIcon("home", "Home — walk around and say hello");
    return;
  }
  if (quest.home){
    setQuest("FOUND — 404 BECAME HOME", "The Eraser is leaving. This page exists again — because somebody finally arrived.", true);
    goalIcon("home", "Found — home");
  }
  else if (allFound()){
    setQuest("404: RESTORE HOMETOWN", "H · O · M · E — every letter is found. Carry them back to the Town Entrance, south-west, and place them: the name, the town, and whatever watches it all come back together.");
    goalIcon("gate", "Return to the Town Entrance and place the letters");
  }
  else {
    const k = currentLetter(), CH = k.toUpperCase();
    const where = { h: "at the Railway Station, north", o: "at the Clock Tower, west", m: "at the Post Office, east", e: "at the Great Tree, south-east" }[k];
    setQuest("404: FIND THE LETTER " + CH + " — " + (lettersFound() + 1) + " OF 4",
      "The address is H-O-M-E and every letter is lost somewhere in this small town. The " + CH + " glows " + where + ". Each letter found lights a quarter of the town — and the Eraser is already walking this street.");
    goalIcon("letter" + CH, "Find the letter " + CH);
  }
  $("zoneTree").classList.toggle("done", quest.found.includes("e") || quest.home);
  $("zoneMailbox").classList.toggle("done", allFound() || quest.home);
  $("zoneGate").classList.toggle("done", quest.home);
}
function zoneChip(){
  const chip = $("zoneChip"); chip.innerHTML = ""; chip.classList.remove("on"); return;
  const p = walk.progress;
  let html = "";
  if (quest.home) html = "— <b>HOME</b> · 404 → FOUND —";
  else if (p > ZONES.gate - 0.05) html = "— THE GATE · <b>404 → HOME</b> —";
  else if (Math.abs(p - ZONES.mailbox) < 0.055) html = "— THE MAILBOX · <b>HOM_</b> + E = HOME —";
  else if (Math.abs(p - ZONES.stair) < 0.05) html = "— THE SHRINE STAIR —";
  else if (Math.abs(p - ZONES.tree) < 0.06) html = "— THE GREAT TREE · THE LETTER <b>404</b> LOST —";
  else if (p < 0.1) html = "— THE SOUTH END OF THE STREET —";
  chip.innerHTML = html;
  chip.classList.toggle("on", !!html);
}
function updateExplore(dt, t){
  if (window.__paused) return; // the pause menu freezes the walk; the town stays drawn behind it
  /* --- CAMERA-RELATIVE WASD:
     input is read against the camera's yaw, never against her body.
     W = away from the camera, S = toward it, A/D = strafe. Nao turns
     SMOOTHLY to face the exact direction she is moving (damped
     angle), and followYaw — the camera's yaw — chases that movement
     direction more slowly, so the camera swings round and settles
     BEHIND her: whatever she walks toward is in front of her on
     screen. Walk W to the station, then S / turn and walk home, and
     the camera swings behind her again — home ahead, station gone
     from view. Standing still, the camera holds its yaw. --- */
  let inX = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
  let inZ = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
  if (joyVec.active && Math.hypot(joyVec.x, joyVec.y) > 0.14){
    inX = joyVec.x; inZ = -joyVec.y;
  }
  if (mapOpen){ inX = 0; inZ = 0; } // reading the map: she stands still, the town stays live
  // run: Shift on keyboard; on touch, pushing the stick to its rim
  // (>0.92) or holding the RUN button — phones had no run before
  const run = !!(keys.ShiftLeft || keys.ShiftRight) || touchRun ||
    (joyVec.active && Math.hypot(joyVec.x, joyVec.y) > 0.92);
  pitchOff = dampF(pitchOff, 0, 4, dt);
  const R = naoRefs;
  const p = R.group.position;
  // camera basis: forward = where the camera looks, right = its side
  const fx = Math.sin(followYaw), fz = Math.cos(followYaw);
  const rx = -fz, rz = fx;
  let mx = fx * inZ + rx * inX, mz = fz * inZ + rz * inX;
  const mLen = Math.hypot(mx, mz);
  const hasInput = mLen > 0.05;
  if (hasInput){ mx /= Math.max(mLen, 1); mz /= Math.max(mLen, 1); }
  const prevHeading = naoHeading;
  if (hasInput){
    const moveHeading = Math.atan2(mx, mz);
    // she turns to face her movement — fast enough to read, eased so it never snaps
    naoHeading = dampAngle(naoHeading, moveHeading, 10, dt);
    // the camera follows more slowly: it SWINGS round behind her
    followYaw = dampAngle(followYaw, moveHeading, 2.6, dt);
  }
  // her turn rate feeds the bank / head-lead in the walk cycle
  turnVel = dampF(turnVel, dt > 0 ? angDelta(prevHeading, naoHeading) / dt : 0, 8, dt);
  /* --- FIXED-TIMESTEP MOVEMENT + COLLISION (120 Hz substeps from an
     accumulator): velocity is exponentially damped toward the input
     direction — ease-in on a press, ease-out coast on release, never
     constant-speed, never a pop — and position + solid-wall sliding
     integrate in small even steps, so motion is identical at 30, 60
     or 120 fps and she can never tunnel through a house. --- */
  const maxSpeed = run ? 2.5 : 1.55;
  const tVelX = hasInput ? mx * maxSpeed : 0, tVelZ = hasInput ? mz * maxSpeed : 0;
  moveAcc = Math.min(moveAcc + dt, 0.12);
  const STEP = 1 / 120;
  let steps = 0;
  while (moveAcc >= STEP && steps < 16){
    const lam = hasInput ? 4.2 : 9.0; // gentle accel, quicker damped stop
    vel.x = dampF(vel.x, tVelX, lam, STEP);
    vel.z = dampF(vel.z, tVelZ, lam, STEP);
    if (vel.x !== 0 || vel.z !== 0){
      p.x = clamp(p.x + vel.x * STEP, -14.5, 13.5);
      p.z = clamp(p.z + vel.z * STEP, -21.2, 15.5);
      /* SOLID WALLS: slide around, never through, never inside —
         and (GAP-SHAKE FIX) her velocity is projected per collider
         inside resolveCollisions (see projectVel): on contact the
         into-the-wall component is removed, so the wall stops
         fighting her movement and she glides along it and down the
         narrow gaps instead of juddering between the two sides. */
      resolveCollisions(p, 0.38, vel, STEP);
      for (let bi = 0; bi < CIRCLE_BLOCKERS.length; bi++){
        const bc = CIRCLE_BLOCKERS[bi];
        const ddx = p.x - bc[0], ddz = p.z - bc[1];
        const dd = Math.sqrt(ddx * ddx + ddz * ddz);
        if (dd < bc[2] && dd > 0.001){
          p.x = bc[0] + ddx / dd * bc[2]; p.z = bc[1] + ddz / dd * bc[2];
          projectVel(vel, ddx / dd, ddz / dd, bc[2] - dd, STEP); // round blockers slide the same way
        }
      }
      if (p.z < -18.1 && Math.abs(p.x) < 3.6) p.z = -18.1;
      p.x = clamp(p.x, -14.5, 13.5); p.z = clamp(p.z, -21.2, 15.5);
    }
    moveAcc -= STEP; steps++;
  }
  if (steps === 16) moveAcc = 0;
  speedSm = Math.hypot(vel.x, vel.z);
  if (!hasInput && speedSm < 0.02){ vel.x = 0; vel.z = 0; speedSm = 0; }
  const spd = speedSm;
  walk.moving = spd > 0.25; walk.back = false; walk.running = run && spd > 0.25;
  if (R.group) R.group.rotation.y = naoHeading; // her whole body faces the way she moves
  if (spd > 0.05){
    bobPhase += dt * spd * 2.6;
    walk.stepTimer -= dt;
    if (walk.stepTimer <= 0){ AudioSys.footstep(run); walk.stepTimer = run ? 0.36 : 0.52; }
  }
  walk.progress = clamp((SOUTH_Z - p.z) / (SOUTH_Z - NORTH_Z), 0.02, 0.985);
  animateNao(dt, t, clamp(spd / 1.55, 0, 1), run, "idle", spd); // real speed drives the stride phase — feet cannot slide
  /* --- FOLLOW-BEHIND CAMERA: desired position = Nao minus the
     follow-yaw forward × distance, raised by CAM_HEIGHT; position
     and look target are both exponentially damped toward it
     (1 − exp(−sharpness × dt)) — a swing and a glide, never a lock,
     never a snap. The look target sits slightly ABOVE her and AHEAD
     of her along the follow forward, so where she is going fills
     the screen. --- */
  _va.set(
    clamp(p.x - Math.sin(followYaw) * CAM_DIST, -26, 26),
    CAM_HEIGHT,
    clamp(p.z - Math.cos(followYaw) * CAM_DIST, -25.5, 26)
  );
  camPos.x = dampF(camPos.x, _va.x, 4.2, dt);
  camPos.y = dampF(camPos.y, _va.y, 4.2, dt);
  camPos.z = dampF(camPos.z, _va.z, 4.2, dt);
  // the camera NEVER goes inside a building: pushed out of every
  // house footprint, kept at follow height, always outside looking in
  const introOn = !!(window.__introOn && window.__introOn());
  if (window.__introCam) window.__introCam(camPos, p, dt); // the Begin fly-over overrides the follow until it settles behind her
  /* START-SHAKE FIX: while the fly-over owns the camera, NOTHING else
     may write camPos. The old code ran resolveCollisions(0.7) AND
     __occFix on top of __introCam's own resolveCollisions(1.1) every
     frame: from the high arc the camera->Nao line crosses half the
     town, so __occFix teleported the camera in toward Nao, then the
     next frame __introCam lerped it back out onto the arc — two
     writers alternating every frame for the whole fly-over, worst
     in the first 3–4 seconds when the camera is farthest away. That
     alternation WAS the shaking. During the intro, __introCam's
     single collision pass is the only adjustment; occlusion and the
     follow collision resume the frame the intro ends. */
  if (!introOn){
    /* the camera's own house push is GLIDED, never applied raw:
       resolveCollisions teleports to the nearest face, and applying
       it straight to camPos every frame made the camera jump in and
       out between houses — the shake. Applied to a copy and lerped
       in, the push becomes a smooth drift.
       GAP-SHAKE FIX: the radius is 0.5, not 0.7 — the between-house
       gaps are ~1.5 wide, so a 0.7 bubble left 0.05 of slack per
       side and the resolved point flipped between the two facing
       walls; 0.5 (still clear of the 0.3 near plane) fits the gap
       with room to spare. And the glide rate drops 10 -> 6, so when
       the follow arc sweeps the camera across a house corner and
       the resolved face does change, it drifts instead of lurching. */
    _vc.copy(camPos); resolveCollisions(_vc, 0.5);
    camPos.lerp(_vc, 1 - Math.exp(-6 * dt));
    camPos.y = dampF(camPos.y, CAM_HEIGHT, 6, dt); // the follow height lock pauses during the fly-over, whose arc owns the height; on a skip it glides down instead of snapping
    /* SWING FLOOR (camera-snap fix, follow stage): when she turns
       or reverses, the desired camera point sweeps a wide arc
       around her and the damped camPos cuts the CHORD of that arc —
       for a few frames right after the turn the camera could pass
       ~4 units from her (half the follow distance, houses filling
       the frame) before swinging back out, even with no wall on
       the line at all: a jump to a much closer view that has
       nothing to do with occlusion. So the follow stage keeps a
       minimum radius: inside 5.6 units, camPos is slid radially
       out to 5.6 — a continuous slide along the circle, never a
       positional jump, and no effect at all at the normal 8.6
       follow distance or in the gap (where the glide settles
       ~7.7-8.9). Only __occFix, below, may bring the camera closer
       than this, and only slowly, when a wall truly blocks the
       line (see its own settled floor). */
    const flDx = camPos.x - p.x, flDz = camPos.z - p.z, flD = Math.hypot(flDx, flDz);
    if (flD > 1e-4 && flD < 5.6){ const flS = 5.6 / flD; camPos.x = p.x + flDx * flS; camPos.z = p.z + flDz * flS; }
    if (window.__occFix) window.__occFix(camPos, p, dt); // a roof or wall on the camera->Nao line pulls the camera in front of it — on a spring, with delays (see __occFix): she is always visible, and the distance never jumps
  }
  camera.position.copy(camPos);
  _vb.set(p.x + Math.sin(followYaw) * 2.2, 1.35, p.z + Math.cos(followYaw) * 2.2); // above her, and ahead of her
  camLook.x = dampF(camLook.x, _vb.x, 5.5, dt);
  camLook.y = dampF(camLook.y, _vb.y, 5.5, dt);
  camLook.z = dampF(camLook.z, _vb.z, 5.5, dt);
  camera.lookAt(camLook);
  if (!REDUCED){ const fT = 50 + huntMenace * 7; if (Math.abs(camera.fov - fT) > 0.05){ camera.fov = dampF(camera.fov, fT, 3, dt); camera.updateProjectionMatrix(); } } // the chase gently widens the view
  // a whisper of roll as she turns — the world tilts a degree with
  // her, damped both ways, so a swing feels carried, not craned
  camRollSm = dampF(camRollSm, clamp(-turnVel * 0.016, -0.028, 0.028), 5, dt);
  if (camRollSm) camera.rotateZ(camRollSm);
  // HUD street track
  $("streetFill").style.width = (walk.progress * 100) + "%";
  $("streetDot").style.left = (walk.progress * 100) + "%";
  zoneChip();
  // the lantern-glow compass: the lower frame warms as she nears the
  // right place — tree, then mailbox, then gate (real distance now)
  const tp = targetPlace();
  const dT = Math.hypot(tp.x - R.group.position.x, tp.z - R.group.position.z) / 26;
  setLanternGlow(clamp(1 - dT / 0.34, 0.1, 1) * (quest.home ? 1 : 0.9));
  lampTarget = quest.home ? 1 : 0.6 + clamp(1 - dT / 0.34, 0, 1) * 0.4;
  // the goal icon's tiny arrow points the way — guidance with no words
  const ga = $("goalArrow");
  if (ga && !quest.home){
    const rel = Math.atan2(tp.x - R.group.position.x, tp.z - R.group.position.z) - followYaw;
    ga.style.transform = "rotate(" + (rel * 180 / Math.PI) + "deg)";
  }
  // quest triggers — the HOMETOWN flow (broken paths only):
  // letters one by one, then the letters placed at the entrance
  if (!IS_HOME_PATH && !quest.home){
    const curK = currentLetter();
    if (curK){
      quest.chimeTimer -= dt;
      if (dT < 0.13 && quest.chimeTimer <= 0){ AudioSys.chime(clamp(1 - dT / 0.14, 0.1, 1)); quest.chimeTimer = 1.6; }
      const lp = PLACES[curK];
      if (Math.hypot(lp.x - R.group.position.x, lp.z - R.group.position.z) < 2.6) collectLetter(curK);
    } else if (allFound()){
      const ep = PLACES.entrance;
      if (Math.hypot(ep.x - R.group.position.x, ep.z - R.group.position.z) < 2.8) placeLetters();
    }
  }
  if (IS_HOME_PATH || quest.home) tickGreetings();
  /* once the page is found the Eraser does NOT leave and does NOT
     fade away (he used to drift off and dissolve here, which is
     why the "transformation" read as a disappearance): he stays
     in the street and becomes the lamplighter in front of her —
     tickEraser poses him, tickWorld warms him, the helpers tick
     settles his hat and raises his lantern. */
  tickEraser(dt, t, spd);
}
/* ---------- THE ERASER — THE HUNT ----------
   He is hunting her, and the haunted town must feel hunted from the
   first minute: a tall faceless figure in the fog who STALKS, then
   CHASES. He moves faster when she runs, slower when she walks,
   and keeps coming when she stands still; he aims where she is
   GOING, cutting her off; when she gets far away he re-appears in
   the fog AHEAD of her, in front of the camera, so she walks toward
   him. Facing him slows him — being watched is the only thing that
   holds him — but it never stops him for long. As he closes in, the
   dread is audible and visible: his footsteps get closer, a low
   heartbeat starts, the drone deepens, the score darkens, the fog
   thickens (menace, below). He NEVER reaches her: at 3.2 units he
   stops and looms, swaying, and she can always out-walk the moment
   by moving — no catch, no touch, no game over, no jumpscare, no
   gore. The scare is the chase itself. Finding a letter drives him
   back (a breathing space); placing all four ends the hunt forever:
   he stops, transforms, and the fear is gone. */
/* THE HUNTER'S GAIT — he walks now, heavily: a long slow stride
   phase driven by his real speed (so his bob and arm swing always
   match how fast he is actually coming), a cloak that leans into
   the chase and sways a beat behind, arms that swing through the
   stalk and REACH as the menace rises, a hem trailing on its own
   lag, and a head that drops toward her as he closes in. Standing
   over her at looming distance he still sways — never a statue.
   Everything damped, everything delta-time. */
function animateEraser(dt, t, signedSpeed, menace){
  const E = eraserRefs; if (!E || !eraser) return;
  const spd = Math.abs(signedSpeed || 0);
  eraserSpdSm = lerp(eraserSpdSm, clamp(spd / 1.6, 0, 1.25), 1 - Math.exp(-dt * 4.5));
  const gait = eraserSpdSm;
  eraserPhase += dt * spd / 2.7 * Math.PI; // one long stride cycle ≈ 5.4m — half Nao's cadence, twice her reach
  const ph = eraserPhase;
  eraser.position.y = REDUCED ? 0 : (1 - Math.cos(ph * 2)) * 0.022 * gait + Math.sin(t * 0.8) * 0.018; // stride bob + a standing sway
  eraserLeanSm = lerp(eraserLeanSm, gait * 0.11 + menace * 0.05, 1 - Math.exp(-dt * 3.5));
  E.cloak.rotation.x = eraserLeanSm;
  E.cloak.rotation.z = Math.sin(ph) * 0.028 * gait + Math.sin(t * 0.6) * 0.008;
  eraserArmSm = lerp(eraserArmSm, gait, 1 - Math.exp(-dt * 4));
  const reach = -0.12 - menace * 0.38; // the closer he gets, the more the arms come forward
  E.armL.rotation.x = reach + Math.sin(ph) * 0.34 * eraserArmSm + Math.sin(t * 0.9) * 0.03;
  E.armR.rotation.x = reach - Math.sin(ph) * 0.34 * eraserArmSm + Math.sin(t * 0.9 + 1.4) * 0.03;
  E.armL.rotation.z = 0.06 + Math.sin(t * 0.7) * 0.015;
  E.armR.rotation.z = -0.06 - Math.sin(t * 0.7 + 0.8) * 0.015;
  eraserHemSm = lerp(eraserHemSm, -eraserLeanSm * 1.6 + Math.sin(ph * 2) * 0.05 * gait, 1 - Math.exp(-dt * 3)); // the hem trails a beat behind the lean
  E.hemB.rotation.x = 0.1 - eraserHemSm;
  E.hemF.rotation.x = -0.06 + eraserHemSm * 0.6;
  if (E.head) E.head.rotation.x = 0.1 + menace * 0.22 + Math.sin(t * 0.8) * 0.02; // his head drops toward her as he closes
}
let eraserSeen = 0, huntReliefT = 0, huntStepT = 0, huntAppearT = 8, huntMenace = 0;
let eraserCamFade = 1; // smoothed CAMERA-CORRIDOR fade (see below)
/* CAMERA-CORRIDOR FADE: the Eraser is ~3x Nao's height and keeps
   3.2 units from her — when he stops on the camera->Nao line,
   between the camera and her, he can hide most of her in a settled
   view (worst in a narrow gap, where the camera sits close). He is
   not a camera occluder — the occlusion raycast never sees him —
   so instead HE fades: while he stands within ~1.1 units of the
   camera->Nao segment, between her and the camera, his opacity is
   multiplied toward 0.3, damped both ways so he ghosts out and
   solidifies smoothly, never pops. Off the line he is untouched. */
function eraserCorridorFade(np, dt){
  if (!camera || !eraser) return eraserCamFade;
  const ep = eraser.position;
  const ax = camera.position.x - np.x, az = camera.position.z - np.z;
  const len2 = ax * ax + az * az;
  let goal = 1;
  if (len2 > 0.25){
    const tt = ((ep.x - np.x) * ax + (ep.z - np.z) * az) / len2; // 0 at Nao, 1 at the camera
    if (tt > 0.1 && tt < 0.97){
      const perp = Math.hypot(ep.x - (np.x + ax * tt), ep.z - (np.z + az * tt));
      if (perp < 1.1) goal = 0.3;
    }
  }
  eraserCamFade = dampF(eraserCamFade, goal, 4, dt);
  return eraserCamFade;
}
function tickEraser(dt, t, spd){
  if (!eraser || !naoRefs.group) return;
  const ep = eraser.position, np = naoRefs.group.position;
  const dx = np.x - ep.x, dz = np.z - ep.z;
  const distE = Math.hypot(dx, dz);
  // is she looking at him? camera forward (follow yaw) vs direction to him
  const fx = Math.sin(followYaw), fz = Math.cos(followYaw);
  const dot = distE > 0.01 ? ((ep.x - np.x) * fx + (ep.z - np.z) * fz) / distE : 0;
  const facing = dot > 0.45 && distE < 26;
  eraserSeen = clamp(eraserSeen + (facing ? dt : -dt * 0.7), 0, 1);
  if (quest.home || IS_HOME_PATH) {
    huntMenace = dampF(huntMenace, 0, 3, dt); AudioSys.setMenace(0);
    /* THE LAMPLIGHTER, POSED: he turns to face her, eased — never a
       snap — and as lampRaiseSm rises his right arm lifts the
       lantern high while the left arm settles at his side. The
       transformation is in his body, not only in a caption, and he
       stays fully visible for all of it. */
    eraserHeading = dampAngle(eraserHeading, Math.atan2(dx, dz), 2.5, dt);
    eraser.rotation.y = eraserHeading;
    animateEraser(dt, t, 0, 0);
    if (eraserRefs){
      const lr2 = lampRaiseSm * lampRaiseSm * (3 - 2 * lampRaiseSm);
      eraserRefs.armR.rotation.x = lerp(eraserRefs.armR.rotation.x, -2.15, lr2);
      eraserRefs.armL.rotation.x = lerp(eraserRefs.armL.rotation.x, 0.12, lr2);
      eraserRefs.armR.rotation.z = lerp(eraserRefs.armR.rotation.z, -0.18, lr2);
    }
    eraserMats.forEach(m => m.opacity = clamp(1.15 - distE / 26, 0.45, 0.95) * eraserCorridorFade(np, dt));
    return;
  }
  /* he hunts only while the town is haunted. The moment the letters
     are placed (beautyTarget 1) the hunt is over — he stops where he
     stands and the transformation takes him (see tickWorld). */
  const hunting = beautyTarget < 1;
  if (!hunting){
    huntMenace = dampF(huntMenace, 0, 3, dt); AudioSys.setMenace(huntMenace);
    eraserHeading = dampAngle(eraserHeading, Math.atan2(dx, dz), 2.5, dt); // he turns his whole body, eased — never a snap
    eraser.rotation.y = eraserHeading;
    animateEraser(dt, t, 0, 0);
    eraserMats.forEach(m => m.opacity = clamp(1.15 - distE / 26, 0.45, 0.95) * eraserCorridorFade(np, dt));
    return;
  }
  huntReliefT = Math.max(0, huntReliefT - dt);
  huntAppearT -= dt;
  /* --- APPEAR AHEAD: if she has escaped far away, he is suddenly in
     the fog in front of her — ahead of the camera, where she is
     walking toward — never on top of her, always at dread distance */
  if (distE > 25 && huntAppearT <= 0 && huntReliefT <= 0){
    const a = followYaw + (Math.random() < 0.5 ? -0.55 : 0.55);
    ep.x = clamp(np.x + Math.sin(a) * 14, -15, 14);
    ep.z = clamp(np.z + Math.cos(a) * 14, -21, 15.5);
    resolveCollisions(ep, 0.45);
    huntAppearT = 7;
  }
  const ndx = np.x - ep.x, ndz = np.z - ep.z;
  const nd = Math.hypot(ndx, ndz) || 0.001;
  /* --- his speed: a hunter's, matched to hers so the chase is real
     but she can always break away by running — he is quickest when
     she runs, relentless when she is still, held back (not stopped)
     while she faces him, and falling back while a letter's relief
     lasts. He eases off as each letter lights the town. */
  let hSpeed;
  if (huntReliefT > 0) hSpeed = -1.15; // driven back: he retreats from her
  else if (spd > 1.8) hSpeed = 2.02;   // she runs (2.5): he nearly matches her — terrifying, escapable
  else if (spd > 0.25) hSpeed = 1.32;  // she walks (1.55): he gains, slowly
  else hSpeed = 1.12;                  // she stands still: he comes. Standing still is the mistake.
  if (facing && huntReliefT <= 0) hSpeed = 0; // WATCHED, HE FREEZES — he only moves while she is not looking at him; face him and he stops dead and starts to dissolve (his scribble unravels — loop1B)
  hSpeed *= (1 - beauty * 0.35);       // every letter found slows the hunt a little
  /* --- CUT HER OFF: he aims at where she will be, not where she is */
  const lead = clamp(nd / 14, 0, 1) * 1.15;
  const ax = np.x + vel.x * lead - ep.x, az = np.z + vel.z * lead - ep.z;
  const ad = Math.hypot(ax, az) || 0.001;
  if (hSpeed > 0){
    if (nd > 3.2){ // NEVER closer than 3.2 — he looms, he never touches
      ep.x += (ax / ad) * hSpeed * dt;
      ep.z += (az / ad) * hSpeed * dt;
    }
  } else {
    ep.x -= (ndx / nd) * (-hSpeed) * dt;
    ep.z -= (ndz / nd) * (-hSpeed) * dt;
  }
  resolveCollisions(ep, 0.45); // he slides around houses like she does — never inside one
  ep.x = clamp(ep.x, -15.5, 14.5); ep.z = clamp(ep.z, -21, 15.8);
  eraserHeading = dampAngle(eraserHeading, Math.atan2(np.x - ep.x, np.z - ep.z), 4.2, dt); // he always faces her — but he TURNS to do it, whole body, eased
  eraser.rotation.y = eraserHeading;
  /* --- MENACE: how close the hunt feels. It drives his audible
     footsteps, the heartbeat and drone (AudioSys.setMenace), the
     darker score, and the thickening fog (tickWorld). */
  const nd2 = Math.hypot(np.x - ep.x, np.z - ep.z);
  huntMenace = dampF(huntMenace, clamp(1 - nd2 / 15, 0, 1), 3.5, dt);
  AudioSys.setMenace(huntMenace);
  animateEraser(dt, t, hSpeed, huntMenace); // his walk, cloak and reach all follow the speed he is really making
  const wantMood = huntMenace > 0.55 ? "climax" : (lettersFound() >= 2 ? "climax" : "search");
  if (AudioSys.scoreMood !== wantMood && AudioSys.scoreMood !== "home") AudioSys.setScoreMood(wantMood);
  huntStepT -= dt;
  if (hSpeed > 0 && nd2 < 16 && huntStepT <= 0){ AudioSys.hunterStep(clamp(1 - nd2 / 16, 0.08, 1)); huntStepT = 1.0 + Math.random() * 1.3; } // irregular — a drag in the fog, never a marching beat
  /* visible dread: solid in the fog as he closes, his 404 glaring —
     at looming distance he is unmistakable, and that is the point */
  const op = clamp(1.2 - nd2 / 22, 0.34, 0.96) * (1 - eraserSeen * 0.18) * eraserCorridorFade(np, dt); // corridor fade last: on the camera->Nao line he ghosts, so a settled view never leaves her hidden behind him
  eraserMats.forEach(m => m.opacity = op);
}

/* =====================================================================
   THE NEIGHBOURS — only in the living town at /home. They wander a
   little around their spot, stop and face Nao when she comes close
   (people wave, the dog wags), and greet her in one short line.
   ===================================================================== */
function angDelta(a, b){
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
function tickNPCs(dt, t){
  if (!(IS_HOME_PATH || quest.home) || !npcs.length) return;
  const np = naoRefs.group ? naoRefs.group.position : null;
  for (const n of npcs){
    if (!n.group.visible) continue;
    const p = n.group.position;
    const dNao = np ? Math.hypot(np.x - p.x, np.z - p.z) : 99;
    let moving = 0;
    if (dNao < 3.4){
      n.group.rotation.y += angDelta(n.group.rotation.y, Math.atan2(np.x - p.x, np.z - p.z)) * (1 - Math.exp(-dt * 6));
      if (n.kind === "person" && n.armR) n.armR.rotation.x = -2.3 + Math.sin(t * 6 + n.phase) * 0.25;
    } else {
      n.pauseT -= dt;
      const dx = n.tx - p.x, dz = n.tz - p.z, dl = Math.hypot(dx, dz);
      if (n.pauseT <= 0 && dl > 0.25){
        const sp = n.kind === "dog" ? 1.05 : 0.6;
        p.x += dx / dl * sp * dt; p.z += dz / dl * sp * dt;
        n.group.rotation.y += angDelta(n.group.rotation.y, Math.atan2(dx, dz)) * (1 - Math.exp(-dt * 5)); // turn the whole body, eased — never a snap
        moving = 1; n.phase += dt * (n.kind === "dog" ? 11 : 4.1); // phase from real speed / stride length, like Nao — no sliding feet
      } else if (dl <= 0.25 && n.pauseT <= 0){
        n.pauseT = 2 + Math.random() * 4;
        const a = Math.random() * Math.PI * 2, r = Math.random() * n.wanderR;
        n.tx = clamp(n.home.x + Math.cos(a) * r, -14, 13);
        n.tz = clamp(n.home.z + Math.sin(a) * r, -20.5, 15);
      }
      if (n.kind === "person" && n.armR) n.armR.rotation.x = Math.sin(n.phase) * 0.5 * moving;
    }
    if (n.kind === "person"){
      // the same jointed gait as Nao, gentler: knees through the
      // swing, arms counter-swinging, weight shifting foot to foot
      const ph2 = n.phase;
      n.legL.rotation.x = Math.sin(ph2) * 0.52 * moving;
      n.legR.rotation.x = -Math.sin(ph2) * 0.52 * moving;
      if (n.shinL){
        n.shinL.rotation.x = Math.pow(Math.max(0, Math.sin(ph2 + 0.9)), 1.3) * 0.8 * moving;
        n.shinR.rotation.x = Math.pow(Math.max(0, Math.sin(ph2 + Math.PI + 0.9)), 1.3) * 0.8 * moving;
      }
      if (n.armL && dNao >= 3.4) n.armL.rotation.x = -Math.sin(ph2) * 0.45 * moving;
      if (n.foreL) n.foreL.rotation.x = -(0.2 + Math.max(0, Math.sin(ph2 + Math.PI + 0.6)) * 0.3 * moving);
      if (n.foreR && dNao >= 3.4) n.foreR.rotation.x = -(0.2 + Math.max(0, Math.sin(ph2 + 0.6)) * 0.3 * moving);
      n.inner.position.y = (1 - Math.cos(ph2 * 2)) * 0.014 * moving + Math.sin(t * 1.6 + n.phase) * 0.008;
      n.inner.position.x = Math.sin(ph2) * 0.02 * moving;
      n.inner.rotation.z = Math.sin(ph2) * 0.03 * moving;
    } else if (n.tail){
      n.tail.rotation.y = Math.sin(t * (dNao < 3.4 ? 14 : 5) + n.phase) * (dNao < 3.4 ? 0.6 : 0.3);
      n.inner.position.y = moving ? Math.abs(Math.sin(n.phase)) * 0.03 : 0;
      if (n.legs) n.legs.forEach((lp, li)=>{ // a real trot: diagonal pairs together
        lp.rotation.x = Math.sin(n.phase + ((li === 0 || li === 3) ? 0 : Math.PI)) * 0.55 * moving;
      });
      n.inner.rotation.x = moving ? Math.sin(n.phase * 2) * 0.02 : 0;
    }
  }
}
let currentGreeter = null;
function tickGreetings(){
  if (!naoRefs.group) return;
  const np = naoRefs.group.position;
  let best = null, bd = 2.6;
  for (const n of npcs){
    if (!n.group.visible) continue;
    const d = Math.hypot(n.group.position.x - np.x, n.group.position.z - np.z);
    if (d < bd){ bd = d; best = n; }
  }
  if (best !== currentGreeter){
    currentGreeter = best;
    caption(best ? best.lines[Math.floor(Math.random() * best.lines.length)] : "");
  }
}

/* =====================================================================
   THE VOID — the ending. The black hole opens above the gate, the
   lost letters spiral in, and the void card offers the ways out.
   ===================================================================== */
let voidT = 0, voidShown = false, voidSlammed = false, voidFlipped = false;
function startVoid(){
  state.mode = "void"; document.body.className = "mode-void letterboxed";
  if (naoRefs.group) naoRefs.group.scale.setScalar(0.62);
  voidT = 0; voidShown = false; voidSlammed = false; voidFlipped = false;
  if (camera){ camera.fov = 50; camera.updateProjectionMatrix(); }
  const v404 = $("void404");
  if (v404){
    v404.classList.remove("flipping", "slam", "found");
    v404.innerHTML = "4<span>0</span>4";
    // the number is NOT shown yet — it is saved for the slam
    if (!REDUCED) v404.classList.add("pre"); else v404.classList.remove("pre");
  }
  const fl = $("voidFlash"), rg = $("voidRing");
  if (fl) fl.classList.remove("on");
  if (rg) rg.classList.remove("on");
  document.body.classList.remove("void-shake");
  $("voidH").textContent = "You reached the void. This is what happens here:";
  const va = $("voidActions"); if (va) va.classList.remove("show");
  const vn = $("voidNext"); if (vn) vn.textContent = "Watch: the 404 is about to slam in.";
  $("scene").classList.add("dim");
  $("scene").style.transform = ""; $("scene").style.opacity = "";
  holeActive = true;
  rainTarget = REDUCED ? 0 : 0.2;
  lampTarget = 1;
  placeNao(0, 0, -16.5, Math.PI); // in front of the station, under the hole
  camPos.set(2.4, 2.1, -12.5);
  camLook.set(0, 4, -22);
  $("voidPath").textContent = BROKEN_PATH;
  AudioSys.setScoreMood("lost");
  caption(""); // the ending plays in pictures and sound — the slam says it
  goal("");
  refreshChromeLabels();
}
function updateVoid(dt, t){
  voidT += dt;
  camPos.lerp(_va.set(1.2, 3.4, -15.5), 1 - Math.exp(-dt * 0.55));
  camera.position.copy(camPos);
  camLook.lerp(_vb.set(0, 9.2, -23.5), 1 - Math.exp(-dt * 1.4));
  camera.lookAt(camLook);
  animateNao(dt, t, 0, false, "idle");
  if (voidT > 1.2 && !voidShown){
    voidShown = true;
    document.body.classList.remove("letterboxed");
    caption("");
    $("voidOverlay").classList.add("open");
    AudioSys.whoosh();
  }
  /* THE moment of the whole experience: after the dark and the falling
     letters, the giant 404 SLAMS in — impact scale, screen shake, a
     burst of amber light, an expanding ring, and a deep boom — the
     first time the number is ever shown in full. */
  if (voidShown && !voidSlammed && voidT > 2.0){
    voidSlammed = true;
    const v = $("void404");
    if (v){
      v.classList.remove("pre");
      if (!REDUCED){
        v.classList.add("slam");
        const fl = $("voidFlash"), rg = $("voidRing");
        if (fl){ void fl.offsetWidth; fl.classList.add("on"); }
        if (rg){ void rg.offsetWidth; rg.classList.add("on"); }
        document.body.classList.add("void-shake");
        setTimeout(()=> document.body.classList.remove("void-shake"), 700);
      }
    }
    $("voidH").textContent = "404 — NOT FOUND. That is the page you asked for.";
    const vn2 = $("voidNext"); if (vn2) vn2.textContent = "Now watch it flip…";
    AudioSys.boom();
  }
  // …and then, held in the light, it flips to FOUND / HOME
  if (voidSlammed && !voidFlipped && voidT > 4.0){
    voidFlipped = true;
    const v = $("void404");
    if (v){
      v.classList.add("flipping");
      setTimeout(()=>{
        v.innerHTML = "F<span>O</span>UND";
        v.classList.add("found"); // phosphor green: the signal moment, the one place green ever appears
        $("voidH").textContent = "FOUND — you fixed the address. The town is home again.";
        const vn3 = $("voidNext"); if (vn3) vn3.textContent = "You are not lost anymore. Here is the way home:";
        const va2 = $("voidActions"); if (va2) va2.classList.add("show");
        const hb = $("voidHomeBtn"); if (hb) hb.focus();
        AudioSys.setCheerful(true); // FOUND = the cheerful sound world from this moment: "Hymn to the Dawn" (MusicSys)
      }, 480);
    }
  }
}
function leaveVoid(){
  $("voidOverlay").classList.remove("open");
  $("scene").classList.remove("dim");
}

/* =====================================================================
   DID-YOU-MEAN — from the broken path, the moment the visitor lands:
   a near miss for Home (/hme, /hom, /hmoe — one letter out) is named
   on the title card, with a direct link home. Nothing is stored and
   nothing is sent anywhere; the guess is computed in the page, and
   the broken path itself is only ever written with textContent.
   ===================================================================== */
const SITE_INDEX = [
  { path: "home", title: "Home", body: "The front gate of the site. Where Nao was always trying to get to." },
  { path: "the-gate", title: "The Gate", body: "A vermilion torii at the north end of the street. Its sign reads 404 until the letter comes home." },
  { path: "the-mailbox", title: "The Mailbox", body: "By the shrine stair. Its plate reads HOM_ — one letter short of an address." },
  { path: "the-great-tree", title: "The Great Tree", body: "West side of the street. Something amber glows in its branches." },
  { path: "the-shrine-stair", title: "The Shrine Stair", body: "Stone steps, stone lanterns, and a grey cat with one bell who will not help you." },
  { path: "about-this-street", title: "About This Street", body: "A page that only exists because someone looked for it. A 404 is not nothing — it is a place someone was trying to reach." }
];
function editDist(a, b){
  const m = a.length, n = b.length, d = Array.from({length: m+1}, (_,i)=> [i, ...Array(n).fill(0)]);
  for (let j=0;j<=n;j++) d[0][j] = j;
  for (let i=1;i<=m;i++) for (let j=1;j<=n;j++)
    d[i][j] = Math.min(d[i-1][j]+1, d[i][j-1]+1, d[i-1][j-1] + (a[i-1]===b[j-1] ? 0 : 1));
  return d[m][n];
}
function brokenSlug(){
  let p = (BROKEN_PATH || "/").split("/").filter(Boolean).pop() || "";
  p = p.replace(/\.(html?|php|aspx?|jsp)$/i, "");
  try { p = decodeURIComponent(p); } catch(e){}
  return p.slice(0, 40);
}
function guessPage(raw){
  const q = (raw || "").toLowerCase().replace(/[^a-z]/g, "");
  if (!q) return null;
  let best = null, bestScore = 99;
  SITE_INDEX.forEach(p => {
    const cand = [p.path.replace(/-/g, ""), p.title.toLowerCase().replace(/[^a-z]/g, "")];
    cand.forEach(c => {
      let d = editDist(q, c);
      // a transposed pair (hmoe -> home) is one mistake, not two
      if (q.length === c.length && q.split("").sort().join("") === c.split("").sort().join("")) d = Math.min(d, 1);
      if (c.includes(q) || q.includes(c)) d = Math.min(d, 1);
      if (d < bestScore){ bestScore = d; best = p; }
    });
  });
  return bestScore <= 2 ? best : null;
}
function prefillHelp(){
  const slug = brokenSlug();
  const guess = guessPage(slug);
  const box = $("meanBox");
  if (!box) return;
  // built with DOM methods and textContent only — the broken path is
  // never inserted as markup, and the guess names an in-page constant
  box.textContent = "";
  const lead = document.createElement("span");
  const link = document.createElement("a");
  link.href = "./";
  link.style.cssText = "font-weight:800;color:#1d0508;background:var(--red);border:1.5px solid var(--red);padding:.3rem .8rem;text-decoration:none;display:inline-block;margin-left:.35rem";
  if (slug && guess){
    lead.textContent = "Did you mean " + guess.title + " (" + guess.path + ")? Your address was one small step away. ";
    link.textContent = "Go to " + guess.title;
    box.classList.add("on"); // a strong guess shows itself; the Did-you-mean button toggles it either way
    const mb = $("meanBtn"); if (mb) mb.setAttribute("aria-expanded", "true");
  } else {
    // no close spelling — the closest real pages are / and /home
    lead.textContent = "No page matches that spelling. The real pages here are Home — / and /home. ";
    link.textContent = "Go to Home";
  }
  box.appendChild(lead);
  box.appendChild(link);
}

/* =====================================================================
   INPUT + UI WIRING
   ===================================================================== */
const filmPar = { x: makeSpring(0), y: makeSpring(0) };
let filmPtr = { x: 0, y: 0 };
function bindInput(){
  /* NO MOUSE INPUT AT ALL. No pointermove parallax, no drag-look, no
     orbit, no wheel zoom: dragging on the street does nothing, by
     design. Direction is keyboard only (touch: the walk stick). */
  /* keys can never get stuck: they clear on keyup, on window blur, on
     tab-hide, and the moment focus moves into any field — and a key
     pressed while typing never reaches the game at all */
  const clearKeys = ()=>{
    Object.keys(keys).forEach(k => keys[k] = false);
    joyVec.x = 0; joyVec.y = 0; joyVec.active = false;
    touchRun = false;
    const rb = $("runBtn"); if (rb){ rb.classList.remove("on"); rb.setAttribute("aria-pressed", "false"); }
    const nub = $("joyNub"); if (nub) nub.style.transform = "";
  };
  addEventListener("keydown", e => {
    const tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target && e.target.isContentEditable)){ clearKeys(); return; }
    keys[e.code] = true;
    if (e.code === "Escape"){
      // keyboard-only escape hatch: Esc closes any open panel
      if (window.__escPause && window.__escPause()) return; // Esc in the walk opens the pause menu first
      setMap(false);
      ["homeOverlay", "textVersion"].forEach(id => { const el = $(id); if (el) el.classList.remove("open"); });
    }
    if (e.code === "KeyM"){ setMap(!mapOpen); } // M is the map — one button, one key, nothing else
    if (e.code === "KeyG"){ cycleSpeed(); } // G cycles game speed 1× → 2× → 4× → 1×, no mouse needed
    if (e.code === "KeyR" && state.mode === "explore"){
      // respawn at the Town Entrance if she gets stuck — the camera
      // keeps its fixed angle and glides after her, never snapping
      respawnNao();
    }
    if (["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Space"].includes(e.code) && state.mode === "explore") e.preventDefault();
  });
  addEventListener("keyup", e => { keys[e.code] = false; });
  addEventListener("blur", clearKeys);
  document.addEventListener("visibilitychange", ()=>{ if (document.hidden) clearKeys(); });
  document.addEventListener("focusin", e => {
    const tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") clearKeys();
  });
  // on-screen stick (touch only, shown in Explore)
  const joyBase = $("joyBase"), joyNub = $("joyNub");
  if (joyBase && joyNub){
    let joyPtr = null;
    const joyMove = e => {
      const rect = joyBase.getBoundingClientRect();
      let dx = e.clientX - (rect.left + rect.width/2), dy = e.clientY - (rect.top + rect.height/2);
      const d = Math.hypot(dx, dy), max = 46;
      if (d > max){ dx *= max/d; dy *= max/d; }
      joyNub.style.transform = "translate(" + dx + "px," + dy + "px)";
      joyVec.x = dx/max; joyVec.y = dy/max; joyVec.active = true;
    };
    joyBase.addEventListener("pointerdown", e => { joyPtr = e.pointerId; joyBase.setPointerCapture(e.pointerId); joyMove(e); e.preventDefault(); });
    joyBase.addEventListener("pointermove", e => { if (e.pointerId === joyPtr) joyMove(e); });
    const joyEnd = e => { if (e.pointerId !== joyPtr) return; joyPtr = null; joyVec.x = 0; joyVec.y = 0; joyVec.active = false; joyNub.style.transform = ""; };
    joyBase.addEventListener("pointerup", joyEnd);
    joyBase.addEventListener("pointercancel", joyEnd);
  }
  // hold-to-run button (touch): press and hold while steering the stick
  const runBtn = $("runBtn");
  if (runBtn){
    const runOn = e => { touchRun = true; runBtn.classList.add("on"); runBtn.setAttribute("aria-pressed", "true"); e.preventDefault(); };
    const runOff = () => { touchRun = false; runBtn.classList.remove("on"); runBtn.setAttribute("aria-pressed", "false"); };
    runBtn.addEventListener("pointerdown", runOn);
    runBtn.addEventListener("pointerup", runOff);
    runBtn.addEventListener("pointercancel", runOff);
    runBtn.addEventListener("pointerleave", runOff);
    runBtn.addEventListener("contextmenu", e => e.preventDefault());
  }
  addEventListener("resize", ()=>{
    if (!renderer) return;
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / Math.max(innerHeight, 1);
    camera.updateProjectionMatrix();
  });
}
/* title-card tilt springs (the card over the town answers the hand) */
const titlePtr = { x: 0, y: 0 };
const cardSprings = { rx: makeSpring(0), ry: makeSpring(0), lift: makeSpring(0) };
let cardHover = false;
function bindUI(){
  $("muteBtn").addEventListener("click", async ()=>{
    // sound only ever starts from a visitor's own choice — and this
    // click IS that choice: if the audio context does not exist yet,
    // this gesture creates it (the same pattern the pause menu's
    // Sound button already used), so Sound can be turned on from
    // the title screen too, where "Hiraeth" plays.
    const wantOn = AudioSys.muted;
    if (!AudioSys.ctx) await AudioSys.begin(false);
    AudioSys.setMuted(!wantOn);
  });
  $("speedBtn").addEventListener("click", ()=> cycleSpeed());
  $("volSlider").addEventListener("input", e => AudioSys.setVolume(e.target.value/100));
  $("mapBtn").addEventListener("click", ()=> setMap(!mapOpen));
  $("mapCloseBtn").addEventListener("click", ()=> setMap(false));
  $("mapCanvas").addEventListener("click", e => {
    // tap / click a place on the map to name it — touch included
    const mc = $("mapCanvas"), r = mc.getBoundingClientRect();
    const px = (e.clientX - r.left) * mc.width / r.width, py = (e.clientY - r.top) * mc.height / r.height;
    const wx = px / mc.width * 32 - 17, wz = py / mc.height * 40 - 23;
    let best = null, bd = 4.2;
    MAP_PLACES.forEach(p => { const d = Math.hypot(p.x - wx, p.z - wz); if (d < bd){ bd = d; best = p; } });
    if (best){
      mapPinned = best.letter
        ? best.name + " — the letter " + best.letter + (letterFoundOnMap(best.letter) ? " is FOUND. It is home." : " is still to find. In the town, follow the goal icon's arrow.")
        : best.name + " — drawn on the map above. Nao is the little lantern.";
    } else {
      mapPinned = "That is Hometown's streets and houses. Tap a named place — a letter badge or a label — to see what it is.";
    }
    drawMap(0);
  });
  $("voidCityBtn").addEventListener("click", ()=>{
    // after FOUND, the second clear step: step back into the town
    // and see the cheerful city itself — lit, alive, neighbours out
    leaveVoid();
    startExplore(false);
  });
  $("textBtn").addEventListener("click", ()=> $("textVersion").classList.add("open"));
  $("tvClose").addEventListener("click", ()=> $("textVersion").classList.remove("open"));
  $("tvClose2").addEventListener("click", ()=> $("textVersion").classList.remove("open"));
  $("keepExploringBtn").addEventListener("click", ()=> $("homeOverlay").classList.remove("open"));
  // the void has ONE way out — the big Take me home link (an <a>, no JS needed)
  $("watchAgainBtn").addEventListener("click", ()=>{ $("homeOverlay").classList.remove("open"); exploreStarted = false; startExplore(true); });
  const begin = async () => {
    await AudioSys.begin(!AudioSys.muted); // Begin never starts sound on its own — but a Sound choice the visitor already made (e.g. on the title screen) carries into the walk instead of being wiped
    state.started = true;
    $("titleScreen").style.display = "none";
    startExplore(true); // the one interaction: the walk itself
  };
  $("beginBtn").addEventListener("click", begin);
  /* SKIP GAME — from the title card: enter the (haunted) town and
     run the transformation at once. From the top bar during the
     hunt: transform where she stands. From the pause menu: close
     the menu first, then the same. */
  const skipFromTitle = async () => {
    if ($("beginBtn").disabled) return; // the town is still being drawn (or could not be drawn on this device)
    await AudioSys.begin(!AudioSys.muted);
    state.started = true;
    $("titleScreen").style.display = "none";
    startExplore(true); // always the haunted town first — resetTown, empty slots
    skipGame(); // …and then, in front of her, it turns happy
  };
  const stb = $("skipTitleBtn"); if (stb) stb.addEventListener("click", skipFromTitle);
  const skb = $("skipBtn"); if (skb) skb.addEventListener("click", ()=>{
    if (state.mode === "title") skipFromTitle();
    else if (state.mode === "explore") skipGame();
  });
  const psb = $("pauseSkipBtn"); if (psb) psb.addEventListener("click", ()=>{
    if (typeof setPaused === "function") setPaused(false);
    if (state.mode === "explore") skipGame();
  });
}

/* =====================================================================
   MAIN LOOP + BOOT
   ===================================================================== */
let lastT = 0, titleClock = 0;
/* ---------- GAME SPEED — 1× / 2× / 4×, default 1× on every visit
   (never saved). Speed is made of REPETITION, not bigger steps:
   the whole simulation — walking, the Eraser, the letters, the
   fly-over, the ending, caption timing — runs its normal update
   1, 2 or 4 times per frame, each time with the SAME capped dt it
   always used, on a virtual clock (simT) that advances by dt per
   substep. Collision and chase steps therefore stay exactly as
   fine-grained as at 1×: Nao cannot tunnel through a wall and the
   Eraser cannot leap past her at 4×. Rendering happens once per
   frame, and the audio system is updated once per frame with the
   REAL dt — music and sounds keep their normal speed and pitch. */
let gameSpeed = 1, simT = 0;
const GAME_SPEEDS = [1, 2, 4];
function cycleSpeed(){
  gameSpeed = GAME_SPEEDS[(GAME_SPEEDS.indexOf(gameSpeed) + 1) % GAME_SPEEDS.length];
  const b = $("speedBtn");
  if (b){
    b.textContent = "Speed: " + gameSpeed + "×";
    b.setAttribute("aria-label", "Game speed " + gameSpeed + "×. Activate to change speed");
  }
  const lr = $("liveRegion");
  if (lr) lr.textContent = "Game speed " + gameSpeed + "×.";
}
function loop(ts){
  requestAnimationFrame(loop);
  const dt = Math.min(((ts || 0) - lastT) / 1000 || 0.016, 0.05); // delta time, computed ONCE per frame, capped at 50ms — a hitched frame can never teleport anything, and every damp/spring step stays in its stable range
  lastT = ts || 0;
  const t = (ts || 0) / 1000;
  filmPar.x.set(REDUCED ? 0 : filmPtr.x); filmPar.y.set(REDUCED ? 0 : filmPtr.y);
  filmPar.x.update(dt); filmPar.y.update(dt);
  for (let sub = 0; sub < gameSpeed; sub++){
    simT += dt;
    if (state.mode === "explore") updateExplore(dt, simT);
    else if (state.mode === "void") updateVoid(dt, simT);
    else { // title: SLOW ORBITING INTRO CAMERA — the town turns gently
    // under the card before Begin, one full circle in ~75 seconds,
    // always easing on damped lerps. On Begin nothing is reset:
    // updateExplore takes the same camPos and glides it down into
    // the fixed-angle follow view.
    rainTarget = IS_HOME_PATH ? 0 : (REDUCED ? 0 : 0.85 * SEED_RAIN); // the weather is seeded from the wrong address too
    lampTarget = 0.8;
    /* the orbit is SLOW (a full circle in ~3.5 minutes) and starts
       due south, low, looking NORTH up the street — so the first
       frames anyone sees are the vista the town is judged by: the
       station, the Old Palace looming behind it with its spire and
       tower glows, and the blood moon over its roof. */
    /* the orbit runs on its OWN clock, started at zero when the loop
       starts — not on the absolute rAF timestamp, whose arbitrary
       starting value swung the camera on the first frames. And the
       collision push is applied to a copy and GLIDED into camPos:
       resolveCollisions teleports to the nearest face, so applying
       it raw every frame while the orbit crossed house footprints
       made the opening seconds judder in and out — the shake in the
       first 3–5 seconds. Glided, the push becomes a smooth drift. */
    titleClock += dt;
    const oa = titleClock * (REDUCED ? 0 : 0.03);
    camPos.lerp(_va.set(Math.sin(oa) * 11.5, 7.4 + Math.sin(titleClock * 0.05) * 0.5, -2 + Math.cos(oa) * 11.5), 1 - Math.exp(-dt * 2.2));
    _vc.copy(camPos); resolveCollisions(_vc, 1.1); // the title orbit never passes through a building either — but the push glides in
    camPos.lerp(_vc, 1 - Math.exp(-dt * 3));
    camera.position.copy(camPos);
    camLook.lerp(_vb.set(0, 3.4, -7), 1 - Math.exp(-dt * 2.2));
    camera.lookAt(camLook);
    animateNao(dt, simT, 0, false, "idle");
    // the title card sits straight and still — no mouse tilt
    }
    tickWorld(dt, simT);
  }
  if (mapOpen) drawMap(t); // the map is live: Nao and the Eraser move on it
  applyGrades(t, dt);
  $("filmFog").style.transform = "translate3d(" + (Math.sin(simT * 0.07) * 30 + Math.sin(simT * 0.043 + 2) * 22) + "px, " + (Math.sin(simT * 0.09 + 1) * 7) + "px, 50px)"; // the overlay fog drifts on two slow beating sines — always moving, never looping visibly
  $("filmFog").style.opacity = String(0.7 - beauty * 0.42);
  renderWorld();
  AudioSys.update(dt);
}
function boot(){
  document.body.dataset.touch = IS_TOUCH ? "1" : "";
  /* LOAD FIX: the title card above is plain HTML and paints on the
     first frame. The heavy 3D build is deferred until after that
     paint, behind the loading bar; Begin unlocks when it is ready. */
  const lf = $("loadFill"), bb = $("beginBtn");
  if (lf) lf.style.width = "45%";
  requestAnimationFrame(()=> requestAnimationFrame(()=> setTimeout(()=>{
  /* If WebGL or the world build fails, the plain HTML card above
     must still work on its own: every non-3D control is wired below
     either way, the loading bar says plainly that the town could
     not be drawn, Enter stays disabled, and Take me home / Go back
     / Did you mean / Text version all keep working. */
  let worldOK = true;
  try {
    buildWorld();
    /* START-SHAKE FIX — build the upgrade layer's helpers BEFORE the
       warm-up compile below. buildHelpers() adds a NEW PointLight
       (Nao's lantern) and buildScribble() a new ShaderMaterial; when
       they were built on the first animation frame, AFTER this
       compile, the light-count change forced three.js to recompile
       EVERY lit material on frame 1–2 — one long frozen frame right
       at the start. They now exist before the compile. */
    try { if (window.__warmStart) window.__warmStart(); } catch(e){}
    /* LAG FIX — shader warm-up: compile every material's program NOW,
       while the title screen is showing, including objects that start
       hidden (the neighbours, the dog, carried letters), so no shader
       compiles mid-walk the first time something new comes into view. */
    try {
      const hiddenObjs = [];
      scene3.traverse(o => { if (o.visible === false){ hiddenObjs.push(o); o.visible = true; } });
      renderer.compile(scene3, camera);
      hiddenObjs.forEach(o => { o.visible = false; });
      renderWorld();
    } catch(e){}
  } catch(e){ worldOK = false; }
  if (worldOK){
    if (lf) lf.style.width = "100%";
    setTimeout(()=>{ const lw = $("loadWrap"); if (lw) lw.style.display = "none"; if (bb) bb.disabled = false; const sk = $("skipTitleBtn"); if (sk) sk.disabled = false; }, 250);
  } else {
    const ll = document.querySelector("#loadWrap .lLabel");
    if (ll) ll.textContent = "THE TOWN COULD NOT BE DRAWN ON THIS DEVICE — THIS CARD STILL WORKS: TAKE ME HOME, GO BACK, OR THE TEXT VERSION.";
    if (lf) lf.style.width = "100%";
  }
  if (IS_HOME_PATH && worldOK){
    // the address done right: the living town, from the first frame
    document.body.classList.add("beautiful");
    applyBeautifulTown();
    const h = document.querySelector(".huge404");
    if (h) h.innerHTML = "H<span>O</span>ME";
    const nf = document.querySelector(".notfoundLine");
    if (nf) nf.textContent = "YOU ARE HOME";
    const lg = document.querySelector("#titleScreen .logline");
    if (lg) lg.textContent = "The same town on the day the address is right: warm windows, lit lamps, neighbours out, a dog underfoot. Walk as Nao around the fountain square — everyone here has a short word for a visitor.";
    const ch = $("cityHint");
    if (ch) ch.textContent = "This is the cheerful city — you are looking at it: warm lights, people, pets, everything alive, from the first frame. Press Enter the town and stroll in; walk up to anyone and they will greet Nao. Press M or the Map button any time to see the whole town.";
  }
  bindInput(); bindUI();
  prefillHelp();
  document.body.classList.add("mode-title");
  if (worldOK){
    placeNao(1.4, 0, 4, Math.PI * 0.92);
    /* the camera starts exactly ON the title orbit (angle 0), so the
       first rendered frame is already the settled vista — no swoop
       in from a parked position during the opening seconds */
    camPos.set(0, 7.4, 9.5);
    camLook.set(0, 3.4, -7);
    requestAnimationFrame(loop);
  }
  }, 30)));
}
boot();


/* =====================================================================
   UPGRADE PASS — lighting/camera/HUD/sound/performance layer.
   Hooks the existing game through its globals; changes nothing about
   the story, map, controls or text version.
   ===================================================================== */
(function(){
"use strict";
const U = { tier:0, fpsT:0, fpsN:0, fpsBad:0, last:0, rm:false, paused:false,
  intro:{active:false,t:0,dur:5.2,from:null}, tipT:-1, capT:0, hudT:0, fleeT:0, catHome:null,
  lullT:9, pan:null, panGain:null, rings:[], sparks:null, hat:null, smudge:null,
  naoLight:null, shadowN:null, shadowE:null, fogSprites:[], lastFound:0 };
const RM = ()=> REDUCED || U.rm;
const $id = id => document.getElementById(id);
function showCaption(txt, ms){
  const c = $id("soundCaption"); if (!c) return;
  c.textContent = txt; c.classList.add("on");
  clearTimeout(U.capT); U.capT = setTimeout(()=> c.classList.remove("on"), ms || 2600);
}
/* ---------- sound captions: removed with the sounds ---------- */
/* The captioned one-shots (bell, thunder, stinger, whoosh, moan, crow)
   were part of the layered stack and no longer exist — one recorded
   track at a time needs no captions. */
/* ---------- sound preference: remembered (try/catch), still silent on load ---------- */
try {
  const raw = localStorage.getItem("tlv-sound");
  if (raw){ const p = JSON.parse(raw);
    if (typeof p.v === "number"){ AudioSys.volume = p.v; const s = $id("volSlider"); if (s) s.value = Math.round(p.v*100); const s2 = $id("pauseVol"); if (s2) s2.value = Math.round(p.v*100); } }
} catch(e){}
function savePref(){ try { localStorage.setItem("tlv-sound", JSON.stringify({ m: AudioSys.muted, v: AudioSys.volume })); } catch(e){} }
document.addEventListener("click", e => { if (e.target && e.target.id === "muteBtn") setTimeout(savePref, 0); });
/* UI click: REMOVED — it was a 1450Hz sine tick on every button press,
   one more little "ti" stacked on the music. Buttons are silent now;
   one sound at a time. */
/* ---------- pause menu (Esc) ---------- */
window.__paused = false;
function setPaused(on){
  U.paused = on; window.__paused = on;
  const ov = $id("pauseOverlay"); if (ov) ov.classList.toggle("open", on);
  if (on){ const b = $id("pauseSoundBtn"); if (b) b.textContent = AudioSys.muted ? "Sound: off" : "Sound: on";
    const pv = $id("pauseVol"); if (pv) pv.value = Math.round(AudioSys.volume * 100); }
}
window.__escPause = function(){
  if (U.paused){ setPaused(false); return true; }
  if (mapOpen || $id("textVersion").classList.contains("open") || $id("homeOverlay").classList.contains("open")) return false;
  if (state.mode === "explore"){ setPaused(true); return true; }
  return false;
};
function wirePause(){
  const rb = $id("resumeBtn"); if (rb) rb.addEventListener("click", ()=> setPaused(false));
  const pb = $id("pauseBtn"); if (pb) pb.addEventListener("click", ()=> { if (state.mode === "explore") setPaused(true); });
  const sb = $id("pauseSoundBtn"); if (sb) sb.addEventListener("click", async ()=>{
    if (!AudioSys.ctx){ await AudioSys.begin(false); AudioSys.setMuted(false); }
    else AudioSys.setMuted(!AudioSys.muted);
    sb.textContent = AudioSys.muted ? "Sound: off" : "Sound: on"; savePref();
  });
  const pv = $id("pauseVol"); if (pv) pv.addEventListener("input", e => {
    AudioSys.setVolume(e.target.value/100); const s = $id("volSlider"); if (s) s.value = e.target.value; savePref(); });
  const rm = $id("pauseRmBtn"); if (rm) rm.addEventListener("click", ()=>{
    U.rm = !U.rm; document.body.classList.toggle("force-rm", U.rm);
    rm.textContent = "Reduced motion: " + (U.rm ? "on" : "off"); rm.setAttribute("aria-pressed", String(U.rm)); });
  const mb = $id("pauseMapBtn"); if (mb) mb.addEventListener("click", ()=>{ setPaused(false); setMap(true); });
}
wirePause();
/* ---------- intro fly-over + occlusion + chase FOV (called from updateExplore) ---------- */
/* ---------- the Begin glide: HIGH OVER THE TOWN, DOWN THE STREET ----------
   The fly-over never starts where the title orbit happened to
   leave the camera (low, among the roofs, sometimes right above
   Nao with a roof edge in the frame), and it never dips low
   between the walls. Its path is fixed and always clear:
     1. RISE first — from wherever the camera is, up to a high
        point over the south end of town (y 15.5, above every roof
        in town: tallest house roof ~6.6, great-tree crown ~8.8,
        clock-tower spire ~7.7), so the flight OPENS with the whole
        town below, not a roof slab;
     2. glide NORTH down the open main street at y 13 (x = 0 — the
        street is 7.4 wide and every house face is at |x| >= 6.4,
        so the lane is always open, and 13 is still above every
        roof on the route);
     3. turn back SOUTH along the same lane and descend only over
        the street centre, settling behind Nao at follow height.
   With the camera near plane at 0.3 and a path that never comes
   within ~2 units of any geometry, nothing can clip. */
const GLIDE_CRUISE_Y = 13;
window.__beginIntro = function(){
  if (RM()){ U.intro.active = false; return; }
  U.intro.active = true; U.intro.t = 0; U.intro.dur = 7.2;
  U.intro.from = camPos.clone();
  // the landing spot: directly behind Nao, at follow distance/height
  U.intro.to = { x: 0.8, y: 4.4, z: 21.6 };
  try {
    if (typeof naoRefs !== "undefined" && naoRefs.group){
      const np = naoRefs.group.position;
      U.intro.to = { x: np.x - Math.sin(Math.PI) * 8.6, y: 4.4, z: np.z - Math.cos(Math.PI) * 8.6 };
    }
  } catch(e){}
};
window.__introOn = function(){ return !!U.intro.active; };
const _glideA = { x: 0, y: 15.5, z: 27 };            // the rise: high over the south end of town
const _glideB = { x: 0, y: GLIDE_CRUISE_Y, z: -6 };  // cruise out: up the street, still high
function glideSeg(cp, a, b, s){
  const e = smooth(clamp(s, 0, 1));
  cp.x = lerp(a.x, b.x, e); cp.y = lerp(a.y, b.y, e); cp.z = lerp(a.z, b.z, e);
}
window.__introCam = function(cp, p, dt){
  if (!U.intro.active || !U.intro.from) return;
  U.intro.t += dt;
  const t01 = clamp(U.intro.t / U.intro.dur, 0, 1);
  if (t01 < 0.26) glideSeg(cp, U.intro.from, _glideA, t01 / 0.26);
  else if (t01 < 0.60) glideSeg(cp, _glideA, _glideB, (t01 - 0.26) / 0.34);
  else glideSeg(cp, _glideB, U.intro.to, (t01 - 0.60) / 0.40); // descent only over the street centre, x stays ~0 until the landing
  if (U.intro.t >= U.intro.dur) U.intro.active = false;
};
addEventListener("keydown", ()=>{ U.intro.active = false; }, true);
/* ---------- camera occlusion, on a spring with delays ----------
   The old fixer TELEPORTED the camera to just in front of any wall
   crossing the camera->Nao line, and teleported it back out the
   moment the line cleared — walking between houses, the distance
   jumped in and out every frame: the shake. Now the desired
   distance is only a TARGET:
     · the camera pulls in only after the line has been blocked
       continuously for a while;
     · it moves back out only after the line has been clear
       continuously for a while;
     · and the distance itself rides a spring, so even a real
       pull-in is a glide, never a jump.
   GAP-SHAKE FIX (the spring alone was not enough): threading a
   narrow between-house gap, the camera->Nao line sweeps across the
   corners of BOTH houses, so the raw hit distance bestT jumps
   wildly frame to frame (0.2 -> 0.85 -> 0.35) — feeding it straight
   into the target made the spring pump the camera distance in and
   out: the shake Abrar kept reporting. Three changes:
     · the raw hit distance is SMOOTHED (tSm) before it may become
       the target, so corner flicker averages out;
     · the blocked/clear timers DECAY on opposite frames instead of
       resetting to zero, so a single flicker frame at a gap mouth
       can neither engage nor release the pull-in;
     · the spring is critically damped: it glides to the target
       with no overshoot and no oscillation of its own.
   CAMERA-SNAP FIX (the smoothing alone was still too eager): in a
   narrow gap the line can stay blocked for a second or more while
   she walks and the follow camera swings — long enough for the old
   0.15 s engage delay and the fast (6/s) target chase to drag the
   camera to HALF distance in the frames right after she moves,
   houses and roofs filling the frame, then let it spring back out
   when she stops and the line clears. A transient blockage must
   never get that far. Now:
     · the engage delay is 0.5 s of CONTINUOUS blockage — a corner
       sweeping the line while she walks or turns cannot start a
       pull-in at all;
     · the smoothed target may only CLOSE at 0.26 of the full
       distance per second (a hard rate limit, not a damp): even a
       genuinely blocked line needs ~2.5 s of unbroken blockage to
       dolly from full distance to a close view, by which time she
       has either left the gap or truly settled behind the wall —
       and then the close view arrives as one slow glide. If the
       hit point retreats while still blocked, the target recovers
       faster (damped at 3/s), so a deepening-then-shallowing sweep
       nets out near full distance;
     · the release delay is 0.45 s and the spring is much softer
       (stiffness 16, damping 8.2, ratio ~1.0): the return to full
       distance is the same kind of slow glide as the way in;
     · the applied scale has an absolute floor (4.7 units while
       blockage is fresh, easing to 2.4 once blockage has been
       unbroken for 3 s — see SETTLED FLOOR below), so the
       multiplicative pull-in can never collapse the camera
       onto her when the follow stage hands it a short segment.
       The floor itself GLIDES between 4.7 and 2.4 (rate-limited
       in floorSm): an earlier version flipped it at the 3 s mark
       and the applied scale jumped in a single frame — the exact
       settled-view snap this stage must never produce.
   The Eraser is NOT an occluder here and never was: he adds no
   collider, so this raycast (buildings and large props only, the
   >= 1.6 size filter keeps out sign posts, pillars and stones)
   cannot see him. His habit of standing between the camera and
   Nao in a settled view is handled where his opacity is set — see
   eraserCorridorFade in tickEraser. */
U.occ = { spr: makeSpring(1, 16, 8.2), blockedT: 0, clearT: 0, target: 1, tSm: 1, floorSm: 4.7 };
window.__occFix = function(cp, p, dt){
  let bestT = 1;
  for (let i = 0; i < colliders.length; i++){
    const c = colliders[i];
    if ((c.maxX - c.minX) < 1.6 || (c.maxZ - c.minZ) < 1.6) continue;
    const dx = cp.x - p.x, dz = cp.z - p.z;
    let t0 = 0, t1 = 1, ok = true;
    if (Math.abs(dx) < 1e-6){ if (p.x < c.minX || p.x > c.maxX) ok = false; }
    else { let a = (c.minX - p.x)/dx, b = (c.maxX - p.x)/dx; if (a > b){ const q = a; a = b; b = q; } t0 = Math.max(t0, a); t1 = Math.min(t1, b); }
    if (ok){ if (Math.abs(dz) < 1e-6){ if (p.z < c.minZ || p.z > c.maxZ) ok = false; }
      else { let a = (c.minZ - p.z)/dz, b = (c.maxZ - p.z)/dz; if (a > b){ const q = a; a = b; b = q; } t0 = Math.max(t0, a); t1 = Math.min(t1, b); } }
    if (ok && t0 < t1 && t0 > 0.02 && t0 < bestT) bestT = t0;
  }
  const step = Math.min(Math.max(dt || 0.016, 0), 0.05), O = U.occ;
  if (bestT < 1){
    O.blockedT += step; O.clearT = Math.max(0, O.clearT - step * 2); // decay, not reset: one clear flicker frame must not release the pull-in
    if (O.blockedT >= 0.5){
      // CAMERA-SNAP FIX: the target follows tSm, and tSm may only
      // CLOSE at 0.26/s (see the header above) — never the raw hit
      // distance, never a fast damp. A hit point that retreats while
      // the line is still blocked recovers at 3/s, so a corner sweep
      // that deepens then shallows leaves the camera near full
      // distance instead of dragged halfway in.
      const goal = clamp(bestT - 0.06, 0.12, 1);
      O.tSm = goal < O.tSm ? Math.max(goal, O.tSm - 0.26 * step) : dampF(O.tSm, goal, 3, step);
      O.target = O.tSm;
    }
  } else {
    O.clearT += step; O.blockedT = Math.max(0, O.blockedT - step * 2); // decay, not reset: one blocked flicker frame must not re-engage it
    if (O.clearT >= 0.45){ O.target = 1; } // the soft spring glides the distance back out; tSm keeps its value, so a quick re-block resumes the slow close from where it left off instead of restarting deep
  }
  O.spr.set(O.target);
  let k = O.spr.update(step);
  /* SETTLED FLOOR GLIDE: the floor's TARGET is still binary —
     4.7 while blockage is fresh, 2.4 once blockedT reaches 3 s —
     but the floor that is actually applied (O.floorSm) may only
     MOVE toward that target at 0.75 units per second, in either
     direction. The full 4.7 -> 2.4 descent therefore takes ~3.1 s
     of continuous glide starting at the 3 s mark, and the climb
     back to 4.7 when blockage ends is the same slow glide in
     reverse. Because floorSm changes by at most 0.75 * step per
     frame, the scale it forces (floorSm / ocD) can never jump in
     a single frame at the threshold — or at any other settled-
     view transition — no matter how blockedT flickers. */
  const floorWant = O.blockedT >= 3 ? 2.4 : 4.7;
  if (typeof O.floorSm !== "number") O.floorSm = 4.7;
  const fMaxStep = 0.75 * step;
  O.floorSm += clamp(floorWant - O.floorSm, -fMaxStep, fMaxStep);
  if (k < 0.999){
    /* SETTLED FLOOR (camera-snap fix, occlusion stage): the pull-in
       scales whatever distance the follow stage handed over — and
       in a narrow gap that distance is itself short and shrinking
       (the collision glide parks the camera on a house face a few
       units from her, the follow damp then drags it along the
       segment), so a multiplicative scale fed back on its own
       output collapsed the camera all the way onto her (measured:
       0.2 units — inside her near plane, she vanished) in a settled
       view behind a house. The scale therefore has an absolute
       floor: it may never leave the camera closer than the
       gliding floor (floorSm, updated above) — 4.7 units while
       blockage is fresh, easing down to no closer than 2.4 units
       after 3 s of unbroken blockage (a genuinely settled view in
       front of the wall — close, but she is framed and visible,
       and the way back out is the same slow glide). The floor is
       read from floorSm, never from the binary blockedT >= 3
       test, so nothing about this stage changes discontinuously
       at the 3 s mark. */
    const ocDx = cp.x - p.x, ocDz = cp.z - p.z, ocD = Math.hypot(ocDx, ocDz);
    const floorD = O.floorSm;
    if (ocD > 1e-4 && ocD * k < floorD) k = Math.min(1, floorD / ocD);
    if (k < 0.999){
      cp.x = p.x + ocDx * k; cp.z = p.z + ocDz * k;
      /* the height eases by the same factor, toward her head
         height (1.35, the look target's height): a purely
         horizontal pull-in at the full follow height parks the
         camera inside the occluding house's roof, looking down
         over its roof slab — the slab fills the frame and she is
         hidden BELOW it even though no wall is on the line.
         Easing down as it dollies in puts the sightline under the
         roof and on her; as k returns to 1 the height comes back
         with it, the same glide in reverse. */
      cp.y = 1.35 + (cp.y - 1.35) * k;
    }
  }
};
/* ---------- letter pickup: sparks + fly-to-HUD + rising chime caption ---------- */
window.__onLetter = function(k){
  const slots = document.querySelectorAll("#letterSlots .slot");
  const idx = LETTER_ORDER.indexOf(k);
  let sx = innerWidth/2, sy = innerHeight/2;
  try {
    const L = letters3D[k];
    if (L && L.world && camera){ const v = new THREE.Vector3(); L.world.getWorldPosition(v); v.y += 1.6; v.project(camera);
      sx = (v.x * 0.5 + 0.5) * innerWidth; sy = (-v.y * 0.5 + 0.5) * innerHeight; }
  } catch(e){}
  if (!RM()){
    const chip = document.createElement("div"); chip.className = "flyLetter"; chip.textContent = k.toUpperCase();
    chip.style.left = sx + "px"; chip.style.top = sy + "px"; document.body.appendChild(chip);
    const slot = slots[idx];
    requestAnimationFrame(()=>{ requestAnimationFrame(()=>{
      if (slot){ const r = slot.getBoundingClientRect(); chip.style.left = (r.left + r.width/2) + "px"; chip.style.top = (r.top + r.height/2) + "px"; }
      chip.style.transform = "scale(.4) rotate(340deg)";
    });});
    setTimeout(()=>{ chip.remove(); if (slot){ slot.classList.add("filled","pop"); setTimeout(()=> slot.classList.remove("pop"), 500); } }, 780);
  } else if (slots[idx]) slots[idx].classList.add("filled");
  spawnSparks(sx, sy);
  showCaption("[a soft tone — the letter " + k.toUpperCase() + " is found]", 2400);
};
window.__onPlace = function(){
  U.tipT = 0;
  showCaption("[the letters click into the sign, one by one]", 3200);
  AudioSys.letterChime(1); // one soft tone as they settle — then the ending track takes over
};
/* ---------- 3D helpers built once the world exists ---------- */
function ringPool(){
  for (let i = 0; i < 10; i++){
    const m = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.24, 20),
      new THREE.MeshBasicMaterial({ color: 0xbfe3ea, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
    m.rotation.x = -Math.PI/2; m.position.y = 0.05; m.visible = false; scene3.add(m);
    U.rings.push({ m, t: 1e9 });
  }
}
function spawnRing(x, z, col){
  if (RM()) return;
  const r = U.rings.find(r2 => r2.t > 0.7); if (!r) return;
  r.t = 0; r.m.visible = true; r.m.position.x = x; r.m.position.z = z;
  if (col) r.m.material.color.setHex(col);
}
function spawnSparks(sx, sy){
  if (RM() || !scene3 || !naoRefs.group) return;
  try {
    const p = naoRefs.group.position, N = 14, pos = new Float32Array(N * 3), vel = [];
    for (let i = 0; i < N; i++){ pos[i*3] = p.x; pos[i*3+1] = 1.7; pos[i*3+2] = p.z;
      vel.push([(Math.random()-0.5)*1.6, 1 + Math.random()*1.4, (Math.random()-0.5)*1.6]); }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffc9a8, size: 0.14, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending }));
    scene3.add(pts); U.sparks = { pts, vel, t: 0 };
  } catch(e){}
}
function buildHelpers(){
  if (!scene3) return;
  /* the floating nameplate sprites are removed from the 3D view (they
     clipped at the screen edges): names live on the in-world canvas
     signs, and one clean label shows at bottom centre near a landmark */
  try { nameplates.forEach(n => { if (n.sp) n.sp.visible = false; }); } catch(e){}
  ringPool();
  /* soft blob shadows under Nao and the Eraser */
  const mkShadow = s => { const m = new THREE.Mesh(new THREE.CircleGeometry(s, 18),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.42, depthWrite: false }));
    m.rotation.x = -Math.PI/2; m.position.y = 0.04; scene3.add(m); return m; };
  U.shadowN = mkShadow(0.55); U.shadowE = mkShadow(0.8);
  /* the Eraser's smudge: the ground looks erased where he stands */
  U.smudge = new THREE.Mesh(new THREE.CircleGeometry(1.5, 22),
    new THREE.MeshBasicMaterial({ color: 0xd8cfc4, transparent: true, opacity: 0.10, depthWrite: false }));
  U.smudge.rotation.x = -Math.PI/2; U.smudge.position.y = 0.045; U.smudge.scale.y = 0.6; scene3.add(U.smudge);
  /* Nao's lantern: a real warm light that swings and flickers */
  U.naoLight = new THREE.PointLight(0xffb37a, 0.85, 7.5); scene3.add(U.naoLight);
  /* low height-fog banks: thick at the ground, teal in the night town */
  for (let i = 0; i < 6; i++){
    const sp = glowSprite(26, 0.10); sp.material.color.setHex(0x8fc6d4);
    sp.scale.set(26, 5.5, 1); sp.position.set((Math.random()-0.5)*22, 1.1, 14 - i * 6.5);
    scene3.add(sp); U.fogSprites.push(sp);
  }
  /* the lamplighter's hat — settles onto the Eraser as he turns gentle */
  U.hat = new THREE.Group();
  const hm = new THREE.MeshStandardMaterial({ color: 0x2a1a20, roughness: 0.8 });
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.05, 14), hm); U.hat.add(brim);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.3, 0.42, 14), hm); top.position.y = 0.23; U.hat.add(top);
  U.hat.visible = false; scene3.add(U.hat);
  /* the lamplighter's lantern — a framed, lit lantern that rises
     in his right hand as he transforms (posed by lampRaiseSm) */
  U.lamp = new THREE.Group();
  const lframe = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.42, 0.3), hm); U.lamp.add(lframe);
  const lcore = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.3, 0.2),
    new THREE.MeshStandardMaterial({ color: 0xffc98a, emissive: 0xffa050, emissiveIntensity: 2.2 }));
  U.lamp.add(lcore);
  const ltop = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.18, 4), hm); ltop.position.y = 0.3; U.lamp.add(ltop);
  U.lampLight = new THREE.PointLight(0xffb37a, 0, 9); U.lampLight.position.y = 0.1; U.lamp.add(U.lampLight);
  U.lampGlow = glowSprite(2.6, 0); U.lamp.add(U.lampGlow);
  U.lamp.visible = false; scene3.add(U.lamp);
}
buildHelpers();
/* ---------- the hand-drawn ink map (SVG on paper) ----------
   Not a diagram: little ink houses along the real streets, the
   five landmarks as small ink drawings (station, clock tower, post
   office, great tree, fountain), a compass rose, and every part of
   town Nao hasn't walked yet drawn faded — cells she has visited
   (tracked live in tickSvgMap) ink in fully. Found letters get a
   RED FOUND stamp; Nao is a small lantern icon; the Eraser is a
   grey smudge. Labels carry data-lm keys so the language switch
   renames them in the game's current language. */
const MAP_VIEW = { w: 680, h: 600, x0: -19, x1: 17, z0: -24, z1: 19 };
const mapVX = x => (x - MAP_VIEW.x0) / (MAP_VIEW.x1 - MAP_VIEW.x0) * MAP_VIEW.w;
const mapVY = z => (z - MAP_VIEW.z0) / (MAP_VIEW.z1 - MAP_VIEW.z0) * MAP_VIEW.h;
const mapCell = (x, z)=> Math.floor((x - MAP_VIEW.x0) / 4) + "," + Math.floor((z - MAP_VIEW.z0) / 4);
window.__mapVisited = window.__mapVisited || new Set();
function buildSvgMap(){
  const wrap = $id("mapSvgWrap"); if (!wrap) return;
  const X = mapVX, Y = mapVY, INK = "#43301e";
  /* the title is built from the visitor's own path: escape it for
     HTML before it goes anywhere near innerHTML (defence in depth
     on top of the slug sanitiser that produces TOWN_SLUG) */
  const escHtml = s2 => String(s2).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const townTitle = escHtml("WELCOME TO /" + (typeof TOWN_SLUG !== "undefined" ? TOWN_SLUG.toUpperCase() : "HOMETOWN"));
  const mh = $id("mapH"); if (mh) mh.textContent = "Map of /" + (typeof TOWN_SLUG !== "undefined" ? TOWN_SLUG : "hometown");
  let s = '<svg viewBox="0 0 680 600" role="img" aria-label="Hand-drawn ink map of the town">';
  s += '<rect x="0" y="0" width="680" height="600" fill="#eadfc2"/>';
  for (let i = 0; i < 300; i++){ const px = (i * 137.5 + 13) % 680, py = (i * 89.3 + 7) % 600;
    s += '<circle cx="' + px.toFixed(0) + '" cy="' + py.toFixed(0) + '" r="' + (0.6 + (i % 5) * 0.35).toFixed(1) + '" fill="#d9c69c" opacity="0.5"/>'; }
  // a wobbled, hand-ruled double border
  const wob = (x1, y1, x2, y2, inset)=>{
    let pts = "";
    const n = 14;
    for (let i = 0; i <= n; i++){ const t = i / n;
      const jx = (i === 0 || i === n) ? 0 : Math.sin(i * 12.9898 + inset) * 1.6;
      const jy = (i === 0 || i === n) ? 0 : Math.cos(i * 7.233 + inset) * 1.6;
      pts += (x1 + (x2 - x1) * t + jx).toFixed(1) + "," + (y1 + (y2 - y1) * t + jy).toFixed(1) + " "; }
    return '<polyline points="' + pts + '" fill="none" stroke="' + INK + '" stroke-width="1.6" opacity="0.75"/>'; };
  s += wob(12, 12, 668, 12, 1) + wob(668, 12, 668, 588, 2) + wob(668, 588, 12, 588, 3) + wob(12, 588, 12, 12, 4);
  s += wob(20, 20, 660, 20, 5) + wob(660, 20, 660, 580, 6) + wob(660, 580, 20, 580, 7) + wob(20, 580, 20, 20, 8);
  /* streets: a soft wide wash, then a dashed ink centre line */
  const road = (pts, w)=>{
    const line = pts.map(p2 => X(p2[0]).toFixed(1) + "," + Y(p2[1]).toFixed(1)).join(" ");
    return '<polyline points="' + line + '" fill="none" stroke="#b39b6d" stroke-width="' + w + '" stroke-linecap="round" stroke-linejoin="round" opacity="0.5"/>' +
      '<polyline points="' + line + '" fill="none" stroke="' + INK + '" stroke-width="1.1" stroke-dasharray="5 6" opacity="0.45"/>'; };
  s += road([[0, 17.5], [0.3, 6], [-0.3, -6], [0, -22]], 26);            // the main street
  s += road([[-15.5, 0.5], [-6, 0.8], [0, 0.5], [7, 0.2], [15, 0.5]], 18); // the cross road
  s += road([[0, 6], [-7, 6.1], [-16.5, 6]], 15);                          // west alley
  s += road([[0, -2], [7, -2.1], [15.5, -2]], 15);                         // east market lane
  s += road([[0, -14], [7, -13.9], [15.5, -14]], 15);                      // east shrine lane
  s += road([[-14, -12], [-7, -12.1], [0, -14]], 15);                      // north cross-street
  s += road([[0, 15], [0.4, 17], [1.2, 18.8]], 13);                        // the exit road
  /* little ink houses along the real streets (the world's own
     house positions), each one faded until Nao has walked its cell */
  const HOUSES = [[-8.1, 13.5], [8.3, 12.5], [-8, 8], [8.1, 7], [-8.35, 2.5], [8.05, 1.5], [-8.1, -3], [8.25, -4.5],
    [-8.05, -8.5], [8.15, -10], [-8.3, -13.5], [8.1, -15.5], [-8.1, -18.5], [8.2, -20],
    [-8.5, 1.8], [-12.5, 1.8], [-12.8, 10.4], [-13.5, -2.8], [16.5, -9.8], [12.8, -6.6], [9, 2.2], [14, 2.2],
    [9, -18.4], [13.5, -18.4], [9, -9.8], [-8.5, -16.5], [-12.5, -16.5], [-8.5, -8]];
  const houseGlyph = (hx, hz, i)=>{
    const cx = X(hx), cy = Y(hz), w = 15 + (i % 3) * 2.5, h = 10 + (i % 4);
    return '<g class="fadeable" data-cell="' + mapCell(hx, hz) + '" opacity="0.38">' +
      '<rect x="' + (cx - w / 2) + '" y="' + (cy - h / 2 + 3) + '" width="' + w + '" height="' + h + '" fill="#e2d2a8" stroke="' + INK + '" stroke-width="1.5"/>' +
      '<polyline points="' + (cx - w / 2 - 2.5) + ',' + (cy - h / 2 + 3) + ' ' + cx + ',' + (cy - h / 2 - 4.5) + ' ' + (cx + w / 2 + 2.5) + ',' + (cy - h / 2 + 3) + '" fill="none" stroke="' + INK + '" stroke-width="1.7" stroke-linecap="round"/>' +
      '<rect x="' + (cx - 1.8) + '" y="' + (cy + h / 2 - 3.4) + '" width="3.6" height="5.4" fill="' + INK + '" opacity="0.75"/></g>'; };
  HOUSES.forEach((hh, i)=>{ s += houseGlyph(hh[0], hh[1], i); });
  /* the landmarks, drawn in ink */
  const label = (x, y, key, en, anchor)=> '<text x="' + x + '" y="' + y + '" text-anchor="' + (anchor || "middle") + '" font-size="12.5" fill="' + INK + '" font-family="Georgia,serif" font-style="italic" data-lm="' + key + '">' + en + '</text>';
  const badge = (cx, cy, L)=> '<circle cx="' + cx + '" cy="' + cy + '" r="10.5" fill="#f6ecd2" stroke="#a52a30" stroke-width="2"/><text x="' + cx + '" y="' + (cy + 4.5) + '" text-anchor="middle" font-size="12" font-weight="700" fill="#a52a30" font-family="Georgia,serif">' + L + '</text>';
  const stamp = (cx, cy, L)=> '<g class="stamp" data-letter="' + L + '" opacity="0"><g transform="translate(' + cx + ',' + cy + ') rotate(-11)"><rect x="-27" y="-10" width="54" height="20" fill="none" stroke="#b3312c" stroke-width="2.2"/><text x="0" y="5" text-anchor="middle" font-size="11" font-weight="700" fill="#b3312c" font-family="monospace" letter-spacing="1">FOUND</text></g></g>';
  const fadeG = (x, z, inner)=> '<g class="fadeable" data-cell="' + mapCell(x, z) + '" opacity="0.38">' + inner + '</g>';
  // Railway Station — a long hall, a pitched roof, rails running out
  { const cx = X(0), cy = Y(-19.6);
    s += fadeG(0, -19.6,
      '<rect x="' + (cx - 52) + '" y="' + (cy - 8) + '" width="104" height="17" fill="#e2d2a8" stroke="' + INK + '" stroke-width="1.8"/>' +
      '<polyline points="' + (cx - 58) + ',' + (cy - 8) + ' ' + cx + ',' + (cy - 24) + ' ' + (cx + 58) + ',' + (cy - 8) + '" fill="none" stroke="' + INK + '" stroke-width="2" stroke-linecap="round"/>' +
      '<line x1="' + (cx - 62) + '" y1="' + (cy + 15) + '" x2="' + (cx + 62) + '" y2="' + (cy + 15) + '" stroke="' + INK + '" stroke-width="1.4"/>' +
      '<line x1="' + (cx - 62) + '" y1="' + (cy + 19) + '" x2="' + (cx + 62) + '" y2="' + (cy + 19) + '" stroke="' + INK + '" stroke-width="1.4"/>') +
      badge(cx + 64, cy + 4, "H") + stamp(cx, cy - 34, "H") + label(cx, cy + 34, "station", "Railway Station"); }
  // Clock Tower — tall shaft, spire, and a clock face with hands
  { const cx = X(-12.5), cy = Y(-6);
    s += fadeG(-12.5, -6,
      '<rect x="' + (cx - 8) + '" y="' + (cy - 20) + '" width="16" height="40" fill="#e2d2a8" stroke="' + INK + '" stroke-width="1.8"/>' +
      '<polyline points="' + (cx - 12) + ',' + (cy - 20) + ' ' + cx + ',' + (cy - 33) + ' ' + (cx + 12) + ',' + (cy - 20) + '" fill="none" stroke="' + INK + '" stroke-width="2" stroke-linecap="round"/>' +
      '<circle cx="' + cx + '" cy="' + (cy - 9) + '" r="6.4" fill="#f6ecd2" stroke="' + INK + '" stroke-width="1.6"/>' +
      '<line x1="' + cx + '" y1="' + (cy - 9) + '" x2="' + cx + '" y2="' + (cy - 13.6) + '" stroke="' + INK + '" stroke-width="1.4"/>' +
      '<line x1="' + cx + '" y1="' + (cy - 9) + '" x2="' + (cx + 3.8) + '" y2="' + (cy - 7.6) + '" stroke="' + INK + '" stroke-width="1.4"/>') +
      badge(cx + 22, cy - 22, "O") + stamp(cx, cy - 44, "O") + label(cx, cy + 32, "tower", "Clock Tower"); }
  // Post Office — a house with an envelope on its front
  { const cx = X(6.2), cy = Y(-4.5);
    s += fadeG(6.2, -4.5,
      '<rect x="' + (cx - 17) + '" y="' + (cy - 7) + '" width="34" height="19" fill="#e2d2a8" stroke="' + INK + '" stroke-width="1.8"/>' +
      '<polyline points="' + (cx - 21) + ',' + (cy - 7) + ' ' + cx + ',' + (cy - 19) + ' ' + (cx + 21) + ',' + (cy - 7) + '" fill="none" stroke="' + INK + '" stroke-width="2" stroke-linecap="round"/>' +
      '<rect x="' + (cx - 8) + '" y="' + (cy - 2) + '" width="16" height="10" fill="#f6ecd2" stroke="' + INK + '" stroke-width="1.4"/>' +
      '<polyline points="' + (cx - 8) + ',' + (cy - 2) + ' ' + cx + ',' + (cy + 3.6) + ' ' + (cx + 8) + ',' + (cy - 2) + '" fill="none" stroke="' + INK + '" stroke-width="1.3"/>') +
      badge(cx + 30, cy - 14, "M") + stamp(cx, cy - 30, "M") + label(cx, cy + 26, "post", "Post Office"); }
  // Great Tree — a trunk and a scribbled crown
  { const cx = X(11.5), cy = Y(8.5);
    let crown = "";
    [[0, -20, 15], [-13, -13, 10.5], [13, -14, 11], [-6, -25, 9], [8, -26, 8.5], [0, -13, 10]].forEach(c2 => {
      crown += '<circle cx="' + (cx + c2[0]) + '" cy="' + (cy + c2[1]) + '" r="' + c2[2] + '" fill="none" stroke="' + INK + '" stroke-width="1.5" opacity="0.85"/>'; });
    s += fadeG(11.5, 8.5,
      '<path d="M' + (cx - 3) + ' ' + (cy + 14) + ' Q ' + cx + ' ' + (cy + 2) + ' ' + (cx + 2) + ' ' + (cy - 10) + '" fill="none" stroke="' + INK + '" stroke-width="3"/>' +
      '<path d="M' + (cx - 8) + ' ' + (cy + 15) + ' Q ' + (cx - 2) + ' ' + (cy + 10) + ' ' + (cx + 8) + ' ' + (cy + 15) + '" fill="none" stroke="' + INK + '" stroke-width="1.8"/>' + crown) +
      badge(cx + 30, cy - 24, "E") + stamp(cx, cy - 46, "E") + label(cx, cy + 27, "tree", "Great Tree"); }
  // Fountain Square — concentric rings and a spout
  { const cx = X(0), cy = Y(0.5);
    s += fadeG(0, 0.5,
      '<circle cx="' + cx + '" cy="' + cy + '" r="21" fill="none" stroke="' + INK + '" stroke-width="1.8"/>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="13.5" fill="none" stroke="' + INK + '" stroke-width="1.3" opacity="0.8"/>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="3.4" fill="' + INK + '"/>' +
      '<path d="M' + cx + ' ' + (cy - 3) + ' q -5 -7 -9 -8 M' + cx + ' ' + (cy - 3) + ' q 5 -7 9 -8" fill="none" stroke="' + INK + '" stroke-width="1.2" opacity="0.8"/>') +
      label(cx, cy + 34, "fountain", "Fountain Square"); }
  // Town Entrance — the stone arch
  { const cx = X(-8), cy = Y(13.5);
    s += fadeG(-8, 13.5,
      '<rect x="' + (cx - 24) + '" y="' + (cy - 12) + '" width="7" height="26" fill="#e2d2a8" stroke="' + INK + '" stroke-width="1.7"/>' +
      '<rect x="' + (cx + 17) + '" y="' + (cy - 12) + '" width="7" height="26" fill="#e2d2a8" stroke="' + INK + '" stroke-width="1.7"/>' +
      '<rect x="' + (cx - 27) + '" y="' + (cy - 17) + '" width="54" height="7" fill="#e2d2a8" stroke="' + INK + '" stroke-width="1.7"/>') +
      label(cx, cy + 27, "entrance", "Town Entrance"); }
  // Exit Road
  { const cx = X(1.2), cy = Y(18.2);
    s += '<path d="M' + cx + ' ' + (cy - 12) + ' L' + cx + ' ' + (cy + 6) + ' M' + (cx - 5) + ' ' + (cy + 1) + ' L' + cx + ' ' + (cy + 8) + ' L' + (cx + 5) + ' ' + (cy + 1) + '" fill="none" stroke="' + INK + '" stroke-width="2" stroke-linecap="round"/>' +
      label(cx + 8, cy + 20, "exit", "Exit Road — To the Outside", "middle"); }
  /* the compass rose */
  s += '<g transform="translate(622,72)"><circle r="27" fill="none" stroke="' + INK + '" stroke-width="1.5" opacity="0.8"/>' +
    '<polygon points="0,-24 5,-5 24,0 5,5 0,24 -5,5 -24,0 -5,-5" fill="#e2d2a8" stroke="' + INK + '" stroke-width="1.5"/>' +
    '<polygon points="0,-24 3,-3 0,0 -3,-3" fill="#a52a30"/>' +
    '<text x="0" y="-33" text-anchor="middle" font-size="14" font-weight="700" fill="' + INK + '" font-family="Georgia,serif">N</text>' +
    '<text x="0" y="44" text-anchor="middle" font-size="11" fill="' + INK + '" font-family="Georgia,serif">S</text>' +
    '<text x="36" y="4" text-anchor="middle" font-size="11" fill="' + INK + '" font-family="Georgia,serif">E</text>' +
    '<text x="-36" y="4" text-anchor="middle" font-size="11" fill="' + INK + '" font-family="Georgia,serif">W</text></g>';
  /* the Eraser — a grey smudge, never a neat marker: BIGGER and
     DARKER now, a rubbed-out stain you can spot at a glance */
  s += '<g id="svgEraser" opacity="0.88"><ellipse rx="27" ry="13" fill="#4c463f"/><ellipse rx="18" ry="8.5" fill="#37332d"/><ellipse cx="-13" cy="4" rx="13" ry="5" fill="#5a544b"/><ellipse cx="12" cy="-4" rx="10" ry="4.4" fill="#403b34"/><text x="34" y="4" font-size="11.5" fill="#403b34" font-family="Georgia,serif" font-style="italic" data-lm="eraser">the Eraser</text></g>';
  /* the dotted path: from Nao, out to the main street, along it,
     and in to the next letter — updated live in tickSvgMap */
  s += '<polyline id="svgPath" points="" fill="none" stroke="#e0524d" stroke-width="3.6" stroke-linecap="round" stroke-dasharray="0.1 8" opacity="0"/>';
  /* the goal ring */
  s += '<g id="svgGoal" opacity="0"><circle r="20" fill="none" stroke="#a52a30" stroke-width="2.4"/><circle r="13" fill="none" stroke="#a52a30" stroke-width="1.2" opacity="0.6"/></g>';
  /* Nao — a small lantern: handle, cage, warm flame */
  s += '<g id="svgNao"><path id="svgNaoArrow" d="M0 -15 L4.5 -6 L-4.5 -6 Z" fill="#a52a30"/>' +
    '<path d="M-4 -5 Q 0 -10 4 -5" fill="none" stroke="' + INK + '" stroke-width="1.8"/>' +
    '<rect x="-5.5" y="-5" width="11" height="13" rx="2.5" fill="#f6ecd2" stroke="' + INK + '" stroke-width="1.8"/>' +
    '<circle r="3.1" cy="1.5" fill="#e8a33d"/>' +
    '<text x="11" y="5" font-size="11.5" fill="' + INK + '" font-family="Georgia,serif" font-style="italic" data-lm="nao">Nao · her lantern</text></g>';
  s += '<text x="330" y="33" text-anchor="middle" font-size="16.5" letter-spacing="2.5" fill="' + INK + '" font-family="Georgia,serif">' + townTitle + '</text>';
  /* YOU ARE HERE — drawn LAST, on top of everything else on the
     map: a big coral ring around Nao, a small arrow showing which
     way she is facing, and the label. The ring breathes with a
     slow, gentle pulse (a CSS animation on the outer circle);
     under reduced motion the global rules stop every animation,
     so the ring simply sits still. */
  s += '<g id="svgYou"><circle class="youPulse" r="31" fill="none" stroke="#ff5c61" stroke-width="2"/><circle r="24" fill="rgba(255,92,97,0.10)" stroke="#ff5c61" stroke-width="4"/><g id="svgYouArrow"><path d="M0 -37 L6.5 -25.5 L-6.5 -25.5 Z" fill="#ff5c61"/></g><text x="34" y="5" font-size="13.5" font-weight="700" fill="#b3312c" stroke="#eadfc2" stroke-width="3.5" paint-order="stroke" font-family="Georgia,serif" data-lm="you">You are here</text></g>';
  s += '</svg>';
  wrap.innerHTML = s; wrap.style.display = "block";
  wrap.addEventListener("click", e => {
    const r = wrap.querySelector("svg").getBoundingClientRect();
    const wx = (e.clientX - r.left) / r.width * (MAP_VIEW.x1 - MAP_VIEW.x0) + MAP_VIEW.x0;
    const wz = (e.clientY - r.top) / r.height * (MAP_VIEW.z1 - MAP_VIEW.z0) + MAP_VIEW.z0;
    let best = null, bd = 4.2;
    MAP_PLACES.forEach(p2 => { const d = Math.hypot(p2.x - wx, p2.z - wz); if (d < bd){ bd = d; best = p2; } });
    mapPinned = best ? (best.letter ? best.name + " — the letter " + best.letter + (letterFoundOnMap(best.letter) ? " is FOUND. It is home." : " is still to find. In the town, follow the goal icon's arrow.") : best.name + " — drawn on the map above. Nao is the little lantern.")
      : "That is the town's streets and houses, drawn in ink. Tap a named place to see what it is.";
    drawMap(0);
  });
}
buildSvgMap();
function tickSvgMap(){
  if (!mapOpen) return;
  const X = mapVX, Y = mapVY;
  const n = $id("svgNao"), er = $id("svgEraser"), gl = $id("svgGoal"), ar = $id("svgNaoArrow");
  const you = $id("svgYou"), youAr = $id("svgYouArrow"), path = $id("svgPath");
  if (n && naoRefs.group){ const p = naoRefs.group.position;
    n.setAttribute("transform", "translate(" + X(p.x) + "," + Y(p.z) + ")");
    if (ar) ar.setAttribute("transform", "rotate(" + (-naoHeading * 180 / Math.PI + 180) + ")");
    /* YOU ARE HERE rides on top of the lantern icon: same spot,
       its arrow turned to her facing */
    if (you){ you.setAttribute("transform", "translate(" + X(p.x) + "," + Y(p.z) + ")"); you.setAttribute("opacity", "1"); }
    if (youAr) youAr.setAttribute("transform", "rotate(" + (-naoHeading * 180 / Math.PI + 180) + ")");
    /* walking inks the map in: her cell and its neighbours count as
       walked; everything else stays faded */
    const cc = mapCell(p.x, p.z).split(","), gx = +cc[0], gz = +cc[1];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) window.__mapVisited.add((gx + a) + "," + (gz + b));
    document.querySelectorAll("#mapSvgWrap .fadeable").forEach(el => {
      const c2 = (el.getAttribute("data-cell") || "").split(","), ex = +c2[0], ez = +c2[1];
      let seen = false;
      for (let a = -1; a <= 1 && !seen; a++) for (let b = -1; b <= 1; b++)
        if (window.__mapVisited.has((ex + a) + "," + (ez + b))){ seen = true; break; }
      el.setAttribute("opacity", seen ? "1" : "0.38");
    });
  }
  if (er){ if (eraser && !quest.home && !IS_HOME_PATH){ const p = eraser.position;
      er.setAttribute("transform", "translate(" + X(p.x) + "," + Y(p.z) + ")"); er.setAttribute("opacity", "0.88"); }
    else er.setAttribute("opacity", "0"); }
  if (gl){ const tp = targetPlace(); const show = !quest.home && !IS_HOME_PATH;
    gl.setAttribute("opacity", show ? "1" : "0");
    if (show) gl.setAttribute("transform", "translate(" + X(tp.x) + "," + Y(tp.z) + ")");
    /* the dotted path to the next letter: out of wherever she is
       to the main street, along the street, and in to the letter */
    if (path){
      if (show && naoRefs.group){ const p = naoRefs.group.position;
        path.setAttribute("points",
          X(p.x) + "," + Y(p.z) + " " + X(0) + "," + Y(p.z) + " " + X(0) + "," + Y(tp.z) + " " + X(tp.x) + "," + Y(tp.z));
        path.setAttribute("opacity", "0.9");
      } else path.setAttribute("opacity", "0");
    } }
  document.querySelectorAll("#mapSvgWrap .stamp").forEach(st => {
    st.setAttribute("opacity", letterFoundOnMap(st.getAttribute("data-letter")) ? "1" : "0"); });
}
/* ---------- Eraser scratch, 3D-positioned (HRTF panner) ---------- */
function ensurePanner(){
  return; // REMOVED — the Eraser's looped scratch noise was one more sound stacked on the music; one sound at a time now, so the panner is never built and U.pan stays null
  if (U.pan || !AudioSys.ctx) return;
  try { const ctx = AudioSys.ctx;
    const src = ctx.createBufferSource(); src.buffer = AudioSys.noiseBuffer(1.3); src.loop = true; src.playbackRate.value = 0.65;
    const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 1750; f.Q.value = 1.4;
    const g = ctx.createGain(); g.gain.value = 0;
    const pn = ctx.createPanner(); pn.panningModel = "HRTF"; pn.distanceModel = "inverse"; pn.refDistance = 4; pn.maxDistance = 42;
    src.connect(f); f.connect(g); g.connect(pn); pn.connect(AudioSys.master); src.start();
    U.pan = pn; U.panGain = g;
  } catch(e){}
}
/* ---------- pause rendering while the tab is hidden ---------- */
if (typeof renderWorld === "function"){
  const origRender = renderWorld;
  renderWorld = function(){ if (!document.hidden) origRender(); };
}
/* ---------- main upgrade loop ---------- */
let stepSide = 1;
const _edgeV = new THREE.Vector3(); // shared temp: the edge arrow used to allocate a Vector3 every frame
const _nlV = new THREE.Vector3();   // shared temp: the sprint lantern lerp did the same
function uLoop(ts){
  requestAnimationFrame(uLoop);
  /* the world now builds after first paint (load fix): if the
     helpers ran before it existed, build them as soon as it does */
  if (scene3 && !U.shadowN){ try { buildHelpers(); } catch(e){} }
  if (eraser && scene3 && typeof B1 !== "undefined" && !B1.scrib){ try { buildScribble(); } catch(e){} }
  const now = (ts || 0) / 1000, dt = Math.min(now - (U.last || now), 0.05); U.last = now;
  /* FPS auto-quality: under 45fps for 2s -> step down, twice max.
     LAG FIX: it only ever steps DOWN (never back up, so it cannot
     oscillate), and after a step it waits at least 5 seconds before
     stepping again — no more quality yo-yo hitches. */
  if (dt > 0){ U.fpsT += dt; U.fpsN++;
    if (U.fpsT >= 0.5){ const fps = U.fpsN / U.fpsT; U.fpsT = 0; U.fpsN = 0;
      /* START-SHAKE FIX — opening grace: for the first 6 seconds, and
         for the whole Begin fly-over, FPS samples are DISCARDED and
         no tier step may fire. The opening frames are the heaviest
         of the session (first renders, whole town in view), so the
         old code reliably read <45fps, hit fpsBad>=2 at ~2s and
         called setPixelRatio(1) MID-FLY-OVER — resizing the canvas
         backing store under the moving camera, a hard visible jolt
         inside exactly the first 3–4 seconds reported in testing. After
         the grace the step-down logic works as before (down only,
         >=5s between steps). */
      if (!U.bootT) U.bootT = now;
      const qGrace = (now - U.bootT < 6) || (window.__introOn && window.__introOn());
      if (qGrace) U.fpsBad = 0;
      else if (fps < 45 && state.mode !== "void"){ U.fpsBad += 0.5; } else U.fpsBad = 0;
      if (!qGrace && U.fpsBad >= 2 && U.tier < 2 && now - (U.qT || -99) >= 5){ U.tier++; U.fpsBad = 0; U.qT = now;
        if (renderer){ if (U.tier === 1) renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1));
          if (U.tier === 2){ if (driftPts) driftPts.visible = false; fogBanks.forEach(b => b.visible = false); if (rainPts) rainPts.visible = false; } }
      } } }
  if (!scene3 || !naoRefs.group) return;
  const p = naoRefs.group.position, t = now;
  const haunted = !IS_HOME_PATH && !quest.home && beauty < 0.9;
  /* blob shadows + smudge follow */
  if (U.shadowN){ U.shadowN.position.x = p.x; U.shadowN.position.z = p.z; U.shadowN.material.opacity = 0.3 + beauty * 0.12; }
  if (eraser){ if (U.shadowE){ U.shadowE.position.x = eraser.position.x; U.shadowE.position.z = eraser.position.z; U.shadowE.material.opacity = haunted ? 0.4 : 0.15; }
    if (U.smudge){ U.smudge.position.x = eraser.position.x; U.smudge.position.z = eraser.position.z;
      U.smudge.material.opacity = haunted ? 0.08 + huntMenace * 0.1 : 0.02; } }
  /* lantern light: swings with her stride, flickers slowly */
  if (U.naoLight){ const sw = Math.sin(bobPhase * 2) * 0.14;
    U.naoLight.position.set(p.x + Math.sin(naoHeading) * 0.42 + Math.cos(naoHeading) * sw, 1.15, p.z + Math.cos(naoHeading) * 0.42 - Math.sin(naoHeading) * sw);
    U.naoLight.intensity = (0.55 + beauty * 0.5) * (RM() ? 1 : 0.92 + 0.06 * Math.sin(t * 9.7) + 0.04 * Math.sin(t * 23.1 + 1.3)); }
  /* height-fog banks drift, thicken with menace, lift with beauty */
  U.fogSprites.forEach((sp, i)=>{ sp.position.x += Math.sin(t * 0.05 + i * 2.1) * dt * 0.14;
    sp.material.opacity = (0.05 + huntMenace * 0.05) * (1 - beauty * 0.85); });
  /* footstep splashes on the wet road */
  if (!RM() && speedSm > 0.4 && beauty < 0.7){
    const ph = Math.sin(bobPhase * 2);
    if ((ph > 0.92 && stepSide === 1) || (ph < -0.92 && stepSide === -1)){ stepSide = -stepSide;
      spawnRing(p.x + Math.cos(naoHeading) * stepSide * 0.16, p.z - Math.sin(naoHeading) * stepSide * 0.16); }
  }
  U.rings.forEach(r => { if (r.t <= 0.7){ r.t += dt; const s = 1 + r.t * 3.2; r.m.scale.set(s, s, 1);
    r.m.material.opacity = 0.5 * (1 - r.t / 0.7); if (r.t > 0.7) r.m.visible = false; } });
  /* pickup sparks */
  if (U.sparks){ const S = U.sparks; S.t += dt;
    const pos = S.pts.geometry.attributes.position;
    for (let i = 0; i < S.vel.length; i++){ pos.array[i*3] += S.vel[i][0] * dt; pos.array[i*3+1] += S.vel[i][1] * dt; pos.array[i*3+2] += S.vel[i][2] * dt; S.vel[i][1] -= dt * 1.6; }
    pos.needsUpdate = true; S.pts.material.opacity = Math.max(0, 0.95 - S.t * 1.1);
    if (S.t > 0.9){ scene3.remove(S.pts); U.sparks = null; } }
  /* Eraser flinch: faced, he partly dissolves */
  if (eraser && eraserMats[0] && haunted){
    const dx = eraser.position.x - p.x, dz = eraser.position.z - p.z, d = Math.hypot(dx, dz) || 1;
    const facing = (Math.sin(naoHeading) * dx + Math.cos(naoHeading) * dz) / d;
    const target = (facing > 0.55 && d < 11) ? 0.42 : 0.8;
    eraserMats.forEach(m => { m.opacity = lerp(m.opacity, target, 1 - Math.exp(-dt * 3)); });
  }
  /* the lamplighter: the hat does not pop in — as beauty crosses
     the halfway mark it settles DOWN onto his head and grows to
     full size, then tips once it has landed. The lantern rises
     with his right arm, from his side to high beside his head,
     its light growing with lampRaiseSm. All of it is gradual —
     the transformation is something you watch happen to him. */
  if (U.hat && eraser){
    const hsrc = (quest.home || IS_HOME_PATH) ? beauty : beauty * 0.45; // the hat lands only once HOME is placed — during the hunt he merely softens, hatless
    const hs = clamp((hsrc - 0.45) / 0.3, 0, 1), he = hs * hs * (3 - 2 * hs);
    U.hat.visible = he > 0.02;
    if (U.hat.visible){ U.hat.position.set(eraser.position.x, 3.28 + (1 - he) * 0.85, eraser.position.z); U.hat.rotation.y = eraserHeading;
      const hsc = 0.35 + 0.65 * he; U.hat.scale.set(hsc, hsc, hsc);
      if (he > 0.9 && U.tipT < 0 && !U.tipDone && typeof quest !== "undefined" && quest.home){ U.tipT = 0; U.tipDone = true; }
      if (U.tipT >= 0 && he > 0.9){ U.tipT += dt; U.hat.rotation.x = Math.sin(clamp(U.tipT / 2.4, 0, 1) * Math.PI) * 0.55; if (U.tipT > 2.6) U.tipT = -1; }
      else if (U.tipT < 0) U.hat.rotation.x = 0; }
    if (U.lamp){
      const lr3 = (typeof lampRaiseSm !== "undefined") ? lampRaiseSm : 0;
      const le = lr3 * lr3 * (3 - 2 * lr3);
      U.lamp.visible = le > 0.02 && eraserMats[0] && eraserMats[0].opacity > 0.03;
      if (U.lamp.visible){
        try {
          eraser.updateMatrixWorld();
          const hv = new THREE.Vector3(0.62, 0.55, 0.25).lerp(new THREE.Vector3(0.55, 3.6, 1.7), le);
          U.lamp.position.copy(eraser.localToWorld(hv));
        } catch(e){}
        U.lamp.scale.setScalar(0.4 + 0.6 * le);
        if (U.lampLight) U.lampLight.intensity = le * (1.6 + 0.25 * Math.sin(t * 9.3));
        if (U.lampGlow) U.lampGlow.material.opacity = le * 0.5;
      }
    }
  }
  /* the cat bolts when she gets close */
  if (cat){ if (!U.catHome) U.catHome = cat.position.clone();
    const cd = Math.hypot(cat.position.x - p.x, cat.position.z - p.z);
    if (cd < 2.4 && U.fleeT <= 0) U.fleeT = 1.1;
    if (U.fleeT > 0){ U.fleeT -= dt; const a = Math.atan2(cat.position.x - p.x, cat.position.z - p.z);
      cat.position.x += Math.sin(a) * dt * 3.2; cat.position.z += Math.cos(a) * dt * 3.2; cat.rotation.y = a; }
    else if (cd > 9) cat.position.lerp(U.catHome, 1 - Math.exp(-dt * 0.5)); }
  /* chase vignette: gentle, slow pulse only */
  const cv = $id("chaseVig");
  if (cv) cv.style.opacity = String(haunted ? huntMenace * (RM() ? 0.6 : 0.5 + 0.14 * Math.sin(t * 1.5)) : 0);
  /* Eraser panner (sound on only) */
  if (AudioSys.ctx && !AudioSys.muted){
    ensurePanner();
    if (U.pan && eraser){ const dx = eraser.position.x - p.x, dz = eraser.position.z - p.z;
      const cs = Math.cos(followYaw), sn = Math.sin(followYaw);
      try { U.pan.positionX.setTargetAtTime(dx * cs - dz * sn, AudioSys.ctx.currentTime, 0.12);
        U.pan.positionZ.setTargetAtTime(-(dx * sn + dz * cs), AudioSys.ctx.currentTime, 0.12);
        U.panGain.gain.setTargetAtTime(haunted ? clamp(huntMenace * 0.5, 0, 0.4) : 0, AudioSys.ctx.currentTime, 0.3); } catch(e){} }
  } else if (U.panGain && AudioSys.ctx){ try { U.panGain.gain.setTargetAtTime(0, AudioSys.ctx.currentTime, 0.3); } catch(e){} }
  /* HUD: slots, objective, edge arrow, landmark label (4x / second) */
  U.hudT -= dt;
  if (U.hudT <= 0){ U.hudT = 0.25;
    const slots = document.querySelectorAll("#letterSlots .slot");
    LETTER_ORDER.forEach((k, i)=>{ if (slots[i]) slots[i].classList.toggle("filled", quest.found.includes(k) || IS_HOME_PATH || quest.home); });
    const obj = $id("objectiveLine");
    if (obj){ if (IS_HOME_PATH || quest.home) obj.textContent = quest.home ? "HOME is restored — the town is alive again." : "";
      else if (allFound()) obj.textContent = "Carry H·O·M·E to the Town Entrance";
      else { const k = currentLetter(); const where = { h: "the Railway Station", o: "the Clock Tower", m: "the Post Office", e: "the Great Tree" }[k];
        obj.textContent = "Find " + k.toUpperCase() + " at " + where; } }
    const lab = $id("landmarkLabel");
    if (lab){ let best = null, bd = 6.5;
      MAP_PLACES.forEach(pl => { const d = Math.hypot(pl.x - p.x, pl.z - p.z); if (d < bd){ bd = d; best = pl; } });
      if (best && state.mode === "explore"){ lab.innerHTML = best.name.toUpperCase().replace(" — PLACE THE LETTERS HERE", "") +
          (best.letter ? " · <b>" + best.letter + (letterFoundOnMap(best.letter) ? " FOUND" : " — THE LETTER IS HERE") + "</b>" : "");
        lab.classList.add("on"); }
      else lab.classList.remove("on"); }
    tickSvgMap();
  }
  /* edge arrow: points to the current target when it is off-screen */
  const ea = $id("edgeArrow");
  if (ea && camera && state.mode === "explore" && !quest.home && !IS_HOME_PATH){
    const tp = targetPlace(), v = _edgeV.set(tp.x, 2.2, tp.z).project(camera);
    const off = v.z > 1 || Math.abs(v.x) > 0.9 || Math.abs(v.y) > 0.85;
    if (off){ const ang = Math.atan2(v.y, v.x);
      /* on phones the header stack (404 tag, button rows, letter
         slots, objective) fills the top ~150px, and the arrow's
         usual top clamp landed it right on the letter slots —
         there, keep it below the stack; its triangle still points
         the true way */
      const eyMax = innerWidth <= 640 ? Math.min(0.82, 1 - 352 / Math.max(innerHeight, 1)) : 0.82;
      const ex = clamp(v.x, -0.88, 0.88), ey = clamp(v.y, -0.82, eyMax);
      ea.style.display = "flex";
      ea.style.left = ((ex * 0.5 + 0.5) * innerWidth) + "px";
      ea.style.top = ((-ey * 0.5 + 0.5) * innerHeight) + "px";
      const tri = ea.querySelector("svg"); if (tri) tri.style.transform = "rotate(" + (90 - ang * 180 / Math.PI) + "deg)";
      const lt = ea.querySelector(".eLetter"); if (lt) lt.textContent = (currentLetter() || "⌂").toUpperCase();
    } else ea.style.display = "none";
  } else if (ea) ea.style.display = "none";
}
requestAnimationFrame(uLoop);
/* =====================================================================
   STEP 1B LAYER — scribble Eraser, ink outlines on the others,
   footprints, head look-at, scared/sprint/crouch/reach states.
   GPU-first: boil + scribbles animate in shaders; the CPU only
   damps a handful of scalars per frame. Nothing is rebuilt.
   ===================================================================== */
const B1 = { scrib: null, scribU: null, scribTime: 0, prints: [], printSide: 1, printPh: 0,
  streaks: [], streakT: 0, crouchT: -1, reachT: -1, lookYaw: 0, lookPitch: 0, paper: null };
/* --- the Eraser as a living pencil scribble: ONE LineSegments ---
   ~700 short strokes wrapped around his limbs, jittered in the
   vertex shader. uUnravel scatters them when he is faced; uTidy
   (beauty) calms them into clean lines as he becomes the
   lamplighter. A few pale construction lines show through. */
function buildScribble(){
  if (!eraser || !scene3) return;
  const limbs = [ // [x, yTop, yBot, rTop, rBot, weight] in eraser-local space
    [0, 2.95, 0.15, 0.10, 0.62, 5],   // the cloak / torso cone
    [-0.52, 2.5, 0.35, 0.07, 0.05, 2], [0.52, 2.5, 0.35, 0.07, 0.05, 2], // arms past his knees
    [0.05, 3.25, 2.78, 0.16, 0.19, 1]  // the small tilted head
  ];
  const totalW = limbs.reduce((s, l) => s + l[5], 0);
  const N = 700, pos = new Float32Array(N * 2 * 3), seed = new Float32Array(N * 2), end = new Float32Array(N * 2);
  for (let i = 0; i < N; i++){
    let pick = Math.random() * totalW, L = limbs[0];
    for (const l of limbs){ if (pick < l[5]){ L = l; break; } pick -= l[5]; }
    const tt = Math.random(), ang = Math.random() * Math.PI * 2;
    const r = lerp(L[4], L[3], tt) * (0.92 + Math.random() * 0.22);
    const cx = L[0] + Math.cos(ang) * r, cy = lerp(L[2], L[1], tt), cz = Math.sin(ang) * r;
    const sl = 0.05 + Math.random() * 0.11, sa = Math.random() * Math.PI * 2;
    const sd = Math.random() * 100;
    pos.set([cx, cy, cz], i * 6); seed[i * 2] = sd; end[i * 2] = 0;
    pos.set([cx + Math.cos(sa) * sl, cy + (Math.random() - 0.5) * sl * 0.7, cz + Math.sin(sa) * sl], i * 6 + 3);
    seed[i * 2 + 1] = sd; end[i * 2 + 1] = 1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
  geo.setAttribute("aEnd", new THREE.BufferAttribute(end, 1));
  B1.scribU = { uTime: { value: 0 }, uUnravel: { value: 0 }, uTidy: { value: 0 } };
  const mat = new THREE.ShaderMaterial({
    uniforms: B1.scribU, transparent: true, depthWrite: false,
    vertexShader: [
      "attribute float aSeed; attribute float aEnd;",
      "uniform float uTime; uniform float uUnravel; uniform float uTidy;",
      "varying float vA;",
      "void main(){",
      " vec3 p = position;",
      " float calm = 1.0 - uTidy * 0.85;",
      " p.x += sin(uTime * 2.7 + aSeed * 1.7) * 0.022 * calm;",
      " p.y += sin(uTime * 3.4 + aSeed * 2.3) * 0.018 * calm;",
      " p.z += cos(uTime * 2.2 + aSeed * 1.3) * 0.022 * calm;",
      " vec3 outDir = normalize(vec3(sin(aSeed * 3.1), cos(aSeed * 1.9) * 0.4, cos(aSeed * 2.7)));",
      " p += outDir * uUnravel * (0.35 + fract(aSeed * 0.37) * 0.65);", // faced: strokes fly outward and fray
      " vA = 0.55 + fract(aSeed * 0.61) * 0.45;",
      " gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }"
    ].join("\n"),
    fragmentShader: "uniform float uTidy; varying float vA;\nvoid main(){ vec3 ink = mix(vec3(0.05,0.05,0.07), vec3(0.30,0.20,0.14), uTidy); gl_FragColor = vec4(ink, vA * 0.85); }"
  });
  B1.scrib = new THREE.LineSegments(geo, mat);
  B1.scrib.frustumCulled = false;
  eraser.add(B1.scrib);
  /* construction lines — the unfinished sketch showing through */
  const cg = new THREE.BufferGeometry();
  const cp = [];
  [[0, 3.6, 0, 0, -0.4, 0], [-1.1, 2.6, 0, 1.1, 2.6, 0], [-0.9, 0.4, 0.3, 0.9, 0.4, -0.3], [0, 3.3, -0.5, 0, 3.3, 0.5]].forEach(l => cp.push(l[0], l[1], l[2], l[3], l[4], l[5]));
  cg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(cp), 3));
  const cl = new THREE.LineSegments(cg, new THREE.LineBasicMaterial({ color: 0x9fb6bd, transparent: true, opacity: 0.35 }));
  eraser.add(cl); B1.construct = cl;
  /* the world fades toward blank paper near him: a pale disc that
     travels with him (radius/strength driven by menace) */
  B1.paper = new THREE.Mesh(new THREE.CircleGeometry(3.4, 26),
    new THREE.MeshBasicMaterial({ color: 0xe8e0cc, transparent: true, opacity: 0, depthWrite: false }));
  B1.paper.rotation.x = -Math.PI / 2; B1.paper.position.y = 0.055; scene3.add(B1.paper);
  /* erased streaks his fingers leave behind as he moves */
  for (let i = 0; i < 14; i++){
    const sm = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 1.1),
      new THREE.MeshBasicMaterial({ color: 0xe8e0cc, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    sm.rotation.x = -Math.PI / 2; sm.position.y = 0.05; sm.visible = false; scene3.add(sm);
    B1.streaks.push({ m: sm, t: 1e9 });
  }
  /* Nao's footprints on the wet road: a small fading pool */
  for (let i = 0; i < 22; i++){
    const fp = new THREE.Mesh(new THREE.CircleGeometry(0.075, 10),
      new THREE.MeshBasicMaterial({ color: 0x05090b, transparent: true, opacity: 0, depthWrite: false }));
    fp.rotation.x = -Math.PI / 2; fp.scale.set(0.8, 1.35, 1); fp.position.y = 0.048; fp.visible = false; scene3.add(fp);
    B1.prints.push({ m: fp, t: 1e9 });
  }
  /* ink outlines on the others — cat, neighbours, dog, the letters
     and key props — same toon/ink language, tiny geometry */
  try {
    /* Collect the target meshes FIRST and add the outlines only after
       each traversal has finished. Mutating the graph mid-traverse is
       what caused the infinite outline recursion (see addInkOutline). */
    const collectInk = (root, test) => { const out = []; if (root) root.traverse(o => { if (o.isMesh && !(o.userData && o.userData.isInkOutline) && test(o)) out.push(o); }); return out; };
    collectInk(cat, () => true).forEach(m => addInkOutline(m, 0.012));
    npcs.forEach(n => collectInk(n.group, o => o.geometry && o.geometry.type !== "CircleGeometry").forEach(m => addInkOutline(m, 0.014)));
    for (const k in letters3D){ const L = letters3D[k]; if (L && L.world) collectInk(L.world, o => o.geometry && o.geometry.type === "BoxGeometry").forEach(m => addInkOutline(m, 0.03)); }
  } catch(e){}
  /* crouch when she takes a letter down; reach up when she places */
  const prevLetter = window.__onLetter, prevPlace = window.__onPlace;
  window.__onLetter = function(k){ B1.crouchT = 0; if (prevLetter) prevLetter(k); };
  window.__onPlace = function(){ B1.reachT = 0; if (prevPlace) prevPlace(); };
}
buildScribble();
/* START-SHAKE FIX: boot() calls this after buildWorld() and BEFORE
   renderer.compile(), so the lantern PointLight and the scribble
   shader already exist when programs are warmed — no light-count
   recompile on the first live frames. The per-frame guards in
   uLoop/loop1B then simply find everything already built. */
window.__warmStart = function(){
  if (scene3 && !U.shadowN){ try { buildHelpers(); } catch(e){} }
  if (eraser && scene3 && typeof B1 !== "undefined" && !B1.scrib){ try { buildScribble(); } catch(e){} }
};
let b1Last = 0;
function loop1B(ts){
  requestAnimationFrame(loop1B);
  const now = (ts || 0) / 1000;
  // this layer rides the game speed too (crouch, shiver, look-at):
  // its dt is scaled by the same 1/2/4 factor — it integrates only
  // damped scalars, so a scaled dt here cannot tunnel anything
  const dt = Math.min(now - (b1Last || now), 0.05) * (typeof gameSpeed !== "undefined" ? gameSpeed : 1); b1Last = now;
  const t = now;
  /* line boil: the outline shader time steps at ~10Hz — hand-drawn,
     never smooth — and freezes entirely under reduced motion */
  const boilStep = REDUCED ? 0 : Math.floor(t * 10) / 10;
  for (let i = 0; i < _boilMats.length; i++) _boilMats[i].uTime.value = boilStep;
  if (!B1.scrib && eraser && scene3){ try { buildScribble(); } catch(e){} }
  if (!naoRefs.group) return;
  const p = naoRefs.group.position, R = naoRefs;
  const haunted = !IS_HOME_PATH && !quest.home && beauty < 0.9;
  /* --- Eraser scribble state: frozen while seen (his time steps in
     stiff 8fps stop-motion when unseen), unravels when faced, knits
     back slowly, tidies into clean lines with beauty --- */
  if (B1.scribU && eraser){
    const seen = eraserSeen > 0.45;
    if (!seen && !REDUCED) B1.scribTime = Math.floor((B1.scribTime + dt) * 8) / 8;
    B1.scribU.uTime.value = B1.scribTime;
    const unTarget = (seen && haunted) ? clamp(eraserSeen, 0, 1) : 0;
    B1.scribU.uUnravel.value = lerp(B1.scribU.uUnravel.value, unTarget, 1 - Math.exp(-dt * (unTarget > B1.scribU.uUnravel.value ? 2.2 : 0.55)));
    B1.scribU.uTidy.value = beauty;
    if (B1.construct) B1.construct.material.opacity = 0.35 * (1 - beauty);
    if (B1.paper){
      B1.paper.position.x = eraser.position.x; B1.paper.position.z = eraser.position.z;
      B1.paper.material.opacity = haunted ? 0.05 + huntMenace * 0.13 : beauty * 0.04;
      const ps = 0.7 + huntMenace * 0.6; B1.paper.scale.set(ps, ps, 1);
    }
    /* finger-drag streaks while he moves through the haunted town */
    B1.streakT -= dt;
    if (haunted && B1.streakT <= 0 && eraserSpdSm > 0.25){
      B1.streakT = 0.5 + Math.random() * 0.5;
      const s = B1.streaks.find(s2 => s2.t > 3);
      if (s){ s.t = 0; s.m.visible = true;
        s.m.position.x = eraser.position.x + (Math.random() - 0.5) * 1.6;
        s.m.position.z = eraser.position.z + (Math.random() - 0.5) * 1.2;
        s.m.rotation.z = Math.random() * 3; }
    }
  }
  B1.streaks.forEach(s => { if (s.t <= 3){ s.t += dt; s.m.material.opacity = 0.34 * (1 - s.t / 3) * (haunted ? 1 : 0.3); if (s.t > 3) s.m.visible = false; } });
  /* --- Nao: eyes blink --- */
  if (R.eyes && !REDUCED){
    const bl = (t % 3.7) < 0.11 ? 0.12 : 1;
    R.eyes.forEach(e => e.scale.y = bl);
  }
  /* hood tip answers her motion on its own lag (secondary spring) */
  if (R.hoodTip) R.hoodTip.rotation.x = -0.5 + Math.sin(bobPhase * 2) * 0.06 * naoBobSm + clamp(speedSm * 0.08, 0, 0.2);
  /* --- head look-at: nearest letter first, the Eraser when he is
     close — damped, small, human --- */
  if (R.head && state.mode === "explore"){
    let tx = 0, ty2 = Math.sin(t * 0.43) * 0.06 * (1 - naoBobSm); // idle looking around (animateNao adds its own; this layer steers)
    const tp = targetPlace();
    const dxL = tp.x - p.x, dzL = tp.z - p.z, dL = Math.hypot(dxL, dzL);
    if (dL < 7 && !allFound()){ const rel = angDelta(naoHeading, Math.atan2(dxL, dzL)); tx = clamp(rel, -0.55, 0.55) * 0.8; }
    if (eraser && haunted){
      const dxE = eraser.position.x - p.x, dzE = eraser.position.z - p.z, dE = Math.hypot(dxE, dzE);
      if (dE < 9){ const relE = angDelta(naoHeading, Math.atan2(dxE, dzE)); tx = clamp(relE, -0.7, 0.7); ty2 = 0.05; }
      /* scared walk: hunched, glancing back over her shoulder */
      if (huntMenace > 0.45 && R.inner){
        R.inner.rotation.x += huntMenace * 0.13;
        if (Math.sin(t * 0.9) > 0.72) tx = clamp(angDelta(naoHeading, Math.atan2(-dxE, -dzE)), -0.9, 0.9) * -0.6;
      }
      /* shivering when he is close — small, fast, only then */
      if (huntMenace > 0.6 && !REDUCED && R.inner) R.inner.position.x += Math.sin(t * 31) * 0.006 * huntMenace;
    }
    B1.lookYaw = lerp(B1.lookYaw, tx, 1 - Math.exp(-dt * 4));
    R.head.rotation.y += B1.lookYaw * 0.6;
  }
  /* sprint: she leans in and holds the lantern close (its light
     pulls in toward her chest) */
  if (U.naoLight && walk.running) U.naoLight.position.lerp(_nlV.set(p.x, 1.0, p.z), 0.35);
  /* crouch to pick up / reach up to place — one-shot body dips */
  if (R.inner){
    if (B1.crouchT >= 0){ B1.crouchT += dt; const k = Math.sin(clamp(B1.crouchT / 0.9, 0, 1) * Math.PI);
      R.inner.position.y -= k * 0.22; R.inner.rotation.x += k * 0.3; if (B1.crouchT > 0.95) B1.crouchT = -1; }
    if (B1.reachT >= 0){ B1.reachT += dt; const k = Math.sin(clamp(B1.reachT / 1.2, 0, 1) * Math.PI);
      R.inner.position.y += k * 0.06; R.head.rotation.x -= k * 0.25; if (B1.reachT > 1.25) B1.reachT = -1; }
  }
  /* --- footprints: planted at each stride's contact, fading on
     the wet road (none under reduced motion) --- */
  if (!REDUCED && speedSm > 0.35 && state.mode === "explore"){
    const ph = Math.sin(bobPhase * 2);
    if ((ph > 0.9 && B1.printSide === 1) || (ph < -0.9 && B1.printSide === -1)){
      B1.printSide = -B1.printSide;
      const f = B1.prints.find(f2 => f2.t > 4);
      if (f){ f.t = 0; f.m.visible = true;
        f.m.position.x = p.x + Math.cos(naoHeading) * B1.printSide * 0.07;
        f.m.position.z = p.z - Math.sin(naoHeading) * B1.printSide * 0.07;
        f.m.rotation.z = -naoHeading; f.m.material.opacity = 0.4; }
    }
  }
  B1.prints.forEach(f => { if (f.t <= 4){ f.t += dt; f.m.material.opacity = 0.4 * (1 - f.t / 4); if (f.t > 4) f.m.visible = false; } });
}
requestAnimationFrame(loop1B);
/* phones: cap pixel ratio at 1 */
try { if (renderer && (IS_TOUCH || Math.min(innerWidth, innerHeight) < 500)) renderer.setPixelRatio(1); } catch(e){}
})();


/* =====================================================================
   FINAL PASS — the instant-404 card's own behaviour: the four
   languages, the Go back / Did-you-mean / Text-version buttons, the
   tab title the Eraser eats letter by letter, the smudging favicon,
   the address bar repairing itself at the ending, and the hidden
   H-O-M-E dog. Plain DOM only — all of it runs even if the 3D town
   failed to build.
   ===================================================================== */
(function(){
"use strict";
const $id = id => document.getElementById(id);
const PATH_TXT = (typeof BROKEN_PATH !== "undefined" && BROKEN_PATH) ? BROKEN_PATH : "/";
/* the 404 tag and the letter HUD must NEVER be dimmed by the map or
   the pause menu: they were nested inside #stage, whose stacking
   context (z-index 5) sits below the overlays (z-index 70), so the
   overlay wash dimmed them despite their own z-index of 96. Moved
   to body level, they render above the overlays — the tag and the
   way home stay at full strength, always. (Home itself lives in
   the top bar, z-index 90, already above every overlay.) */
["hudTag", "letterHud"].forEach(id => { const el = $id(id); if (el) document.body.appendChild(el); });
/* ---------- languages: the card's help text, four ways ---------- */
const I18N = {
  en: { lang: "en", nf: "PAGE NOT FOUND", noPage: "There's no page at ",
    logline: "A town that only exists because its address was typed wrong — and something tall is erasing it. Walk as Nao, find the four lost letters of HOME, and bring the town back.",
    home: "Take me home", back: "Go back", mean: "Did you mean…?", text: "Text version", enter: "Enter the town",
    howto: "How to play",
    city: "Where is the cheerful city? It is this same town, whole — warm lights, neighbours, the dog — but it only comes back once HOME is restored. The game always starts haunted, on every address: find H, O, M, E, place them at the Town Entrance, and the cheerful city comes back in front of you. Press <span class=\"kbd\">M</span> or the Map button any time to see the whole town.",
    keys: "Keyboard only — no mouse needed. <span class=\"kbd\">W</span> walks away from the camera, <span class=\"kbd\">S</span> toward it, <span class=\"kbd\">A</span>/<span class=\"kbd\">D</span> strafe — Nao turns smoothly to face the way she moves, and the camera swings round behind her, so whatever she walks toward is in front of you on screen. Walk to the station, turn back, and home is ahead of you, not behind. And he is hunting you: the Eraser stalks and chases through the fog — keep moving, face him to slow him, find letters to drive him back. He never touches you. <span class=\"kbd\">R</span> respawns at the Town Entrance if you get stuck, <span class=\"kbd\">M</span> opens the map of Hometown — every landmark, the letters, Nao, and the Eraser. Sound starts off; turn it on any time with the Sound button in the top bar. On touch screens, steer with the walk stick at the bottom left — push it to its edge to run, or hold the RUN button at the bottom right." },
  hi: { lang: "hi", nf: "पेज नहीं मिला", noPage: "इस पते पर कोई पेज नहीं है: ",
    logline: "एक कस्बा जो सिर्फ़ इसलिए है क्योंकि उसका पता ग़लत लिखा गया था — और कोई लंबी चीज़ उसे मिटा रही है। नाओ बनकर चलिए, HOME के चार खोए अक्षर खोजिए, और कस्बे को वापस लाइए।",
    home: "मुझे घर ले चलो", back: "वापस जाएँ", mean: "क्या आपका मतलब था…?", text: "टेक्स्ट संस्करण", enter: "कस्बे में प्रवेश करें",
    howto: "कैसे खेलें",
    city: "खुशहाल शहर कहाँ है? यह वही कस्बा है, पूरा का पूरा — गर्म रोशनी, पड़ोसी, कुत्ता — लेकिन यह तभी लौटता है जब HOME बहाल हो जाए। खेल हर पते पर हमेशा भुतहा ही शुरू होता है: H, O, M, E खोजिए, उन्हें कस्बे के प्रवेश द्वार पर लगाइए, और खुशहाल शहर आपके सामने लौट आएगा। पूरा कस्बा देखने के लिए कभी भी <span class=\"kbd\">M</span> या Map बटन दबाइए।",
    keys: "केवल कीबोर्ड — माउस की ज़रूरत नहीं। <span class=\"kbd\">W</span> कैमरे से दूर चलता है, <span class=\"kbd\">S</span> उसकी ओर, <span class=\"kbd\">A</span>/<span class=\"kbd\">D</span> बगल में — नाओ सहजता से अपनी चाल की दिशा में मुड़ती है, और कैमरा उसके पीछे घूम आता है, ताकि वह जिस ओर चले वह आपके सामने हो। स्टेशन तक चलिए, पीछे मुड़िए, और घर आपके पीछे नहीं, सामने होगा। और वह आपका शिकार कर रहा है: इरेज़र कोहरे में पीछा करता है और दौड़ता है — चलते रहिए, उसका सामना कीजिए तो वह धीमा होगा, अक्षर खोजिए तो वह पीछे हटेगा। वह आपको कभी छूता नहीं। फँस जाएँ तो <span class=\"kbd\">R</span> आपको कस्बे के प्रवेश द्वार पर वापस ले जाता है, <span class=\"kbd\">M</span> Hometown का नक्शा खोलता है — हर पहचान-चिह्न, अक्षर, नाओ और इरेज़र। ध्वनि बंद से शुरू होती है; ऊपर की पट्टी में Sound बटन से कभी भी चालू कीजिए। टच स्क्रीन पर केवल वॉक स्टिक का उपयोग कीजिए।" },
  id: { lang: "id", nf: "HALAMAN TIDAK DITEMUKAN", noPage: "Tidak ada halaman di ",
    logline: "Sebuah kota yang ada hanya karena alamatnya salah ketik — dan sesuatu yang tinggi sedang menghapusnya. Berjalanlah sebagai Nao, temukan empat huruf HOME yang hilang, dan bawa kota itu kembali.",
    home: "Bawa saya pulang", back: "Kembali", mean: "Maksud Anda…?", text: "Versi teks", enter: "Masuk ke kota",
    howto: "Cara bermain",
    city: "Di mana kota yang ceria itu? Ini kota yang sama, utuh — lampu hangat, tetangga, si anjing — tetapi kota ini hanya kembali setelah HOME dipulihkan. Permainan selalu dimulai berhantu, di alamat mana pun: temukan H, O, M, E, pasang di Pintu Masuk Kota, dan kota yang ceria akan kembali di hadapan Anda. Tekan <span class=\"kbd\">M</span> atau tombol Map kapan saja untuk melihat seluruh kota.",
    keys: "Hanya keyboard — tanpa mouse. <span class=\"kbd\">W</span> berjalan menjauhi kamera, <span class=\"kbd\">S</span> mendekatinya, <span class=\"kbd\">A</span>/<span class=\"kbd\">D</span> menyamping — Nao berbalik dengan mulus menghadap arah langkahnya, dan kamera berayun ke belakangnya, jadi apa pun yang ia tuju ada di depan Anda di layar. Berjalanlah ke stasiun, berbaliklah, dan rumah ada di depan Anda, bukan di belakang. Dan dia memburu Anda: Sang Penghapus mengintai dan mengejar menembus kabut — teruslah bergerak, hadapi dia untuk memperlambatnya, temukan huruf untuk mengusirnya mundur. Dia tidak pernah menyentuh Anda. <span class=\"kbd\">R</span> mengembalikan Anda ke Pintu Masuk Kota jika terjebak, <span class=\"kbd\">M</span> membuka peta Hometown — setiap penanda, huruf-hurufnya, Nao, dan Sang Penghapus. Suara mulai dalam keadaan mati; nyalakan kapan saja dengan tombol Sound di bilah atas. Di layar sentuh, gunakan hanya stik jalan." },
  bn: { lang: "bn", nf: "পৃষ্ঠা পাওয়া যায়নি", noPage: "এই ঠিকানায় কোনো পৃষ্ঠা নেই: ",
    logline: "একটি শহর যা শুধু এই কারণেই আছে যে তার ঠিকানা ভুল লেখা হয়েছিল — আর লম্বা কিছু একটা তা মুছে দিচ্ছে। নাও হয়ে হাঁটুন, HOME-এর হারানো চারটি অক্ষর খুঁজুন, আর শহরটাকে ফিরিয়ে আনুন।",
    home: "আমাকে বাড়ি নিয়ে যাও", back: "ফিরে যাও", mean: "আপনি কি বোঝাতে চেয়েছেন…?", text: "টেক্সট সংস্করণ", enter: "শহরে প্রবেশ করুন",
    howto: "কীভাবে খেলবেন",
    city: "প্রাণবন্ত শহরটা কোথায়? এটাই সেই শহর, পুরোটা — উষ্ণ আলো, প্রতিবেশী, কুকুরটা — কিন্তু এটি ফিরে আসে শুধু HOME পুনরুদ্ধার হলেই। খেলা সব ঠিকানাতেই সবসময় ভুতুড়ে অবস্থায় শুরু হয়: H, O, M, E খুঁজুন, শহরের প্রবেশদ্বারে বসান, আর প্রাণবন্ত শহর আপনার সামনে ফিরে আসবে। পুরো শহর দেখতে যেকোনো সময় <span class=\"kbd\">M</span> অথবা Map বোতাম চাপুন।",
    keys: "শুধু কীবোর্ড — মাউস লাগবে না। <span class=\"kbd\">W</span> ক্যামেরা থেকে দূরে হাঁটে, <span class=\"kbd\">S</span> তার দিকে, <span class=\"kbd\">A</span>/<span class=\"kbd\">D</span> পাশে — নাও মসৃণভাবে তার চলার দিকে ঘোরে, আর ক্যামেরা তার পেছনে ঘুরে আসে, তাই সে যেদিকে হাঁটে তা আপনার সামনে পর্দায় থাকে। স্টেশন পর্যন্ত হাঁটুন, ফিরে তাকান, আর বাড়ি আপনার পেছনে নয়, সামনে থাকবে। আর সে আপনার শিকার করছে: ইরেজার কুয়াশার ভেতর দিয়ে তাড়া করে — চলতে থাকুন, তার মুখোমুখি হলে সে ধীর হয়, অক্ষর খুঁজলে সে পিছু হটে। সে আপনাকে কখনো ছোঁয় না। আটকে গেলে <span class=\"kbd\">R</span> আপনাকে শহরের প্রবেশদ্বারে ফিরিয়ে নেয়, <span class=\"kbd\">M</span> Hometown-এর মানচিত্র খোলে — প্রতিটি ল্যান্ডমার্ক, অক্ষরগুলো, নাও আর ইরেজার। শব্দ বন্ধ থেকে শুরু হয়; উপরের বারে Sound বোতাম দিয়ে যেকোনো সময় চালু করুন। টাচ স্ক্রিনে শুধু ওয়াক স্টিক ব্যবহার করুন।" }
};
function setNoPage(d){
  const el = $id("noPageLine"); if (!el) return;
  el.textContent = "";
  el.appendChild(document.createTextNode(d.noPage));
  const sp = document.createElement("span");
  sp.className = "mono"; sp.id = "typedPathTitle"; sp.textContent = PATH_TXT;
  el.appendChild(sp);
  el.appendChild(document.createTextNode("."));
}
function applyLang(key){
  const d = I18N[key] || I18N.en;
  document.documentElement.lang = d.lang;
  const onHome = (typeof IS_HOME_PATH !== "undefined" && IS_HOME_PATH);
  const nf = $id("notfoundLine"); if (nf && !onHome) nf.textContent = d.nf;
  const hs = $id("howtoSummary"); if (hs) hs.textContent = d.howto;
  if (!onHome){
    const ch = $id("cityHint"); if (ch) ch.innerHTML = d.city;
    const kn = $id("kbdNote"); if (kn) kn.innerHTML = d.keys;
  }
  setNoPage(d);
  const lg = $id("logline");
  if (lg && !(typeof IS_HOME_PATH !== "undefined" && IS_HOME_PATH)) lg.textContent = d.logline;
  const hb = $id("cardHomeBtn"); if (hb) hb.textContent = d.home;
  const bb = $id("backBtn"); if (bb) bb.textContent = d.back;
  const mb = $id("meanBtn"); if (mb) mb.textContent = d.mean;
  const tb = $id("cardTextBtn"); if (tb) tb.textContent = d.text;
  const eb = $id("beginBtn"); if (eb) eb.textContent = d.enter;
  /* the map speaks the game's language too: every ink label on the
     hand-drawn map carries a data-lm key and is renamed here */
  const MAPL = {
    en: { station: "Railway Station", tower: "Clock Tower", post: "Post Office", tree: "Great Tree", fountain: "Fountain Square", entrance: "Town Entrance", exit: "Exit Road — To the Outside", nao: "Nao · her lantern", eraser: "the Eraser", you: "You are here" },
    hi: { station: "रेलवे स्टेशन", tower: "घड़ी मीनार", post: "डाकघर", tree: "महान पेड़", fountain: "फव्वारा चौक", entrance: "कस्बा प्रवेश द्वार", exit: "बाहर का रास्ता", nao: "नाओ · उसकी लालटेन", eraser: "इरेज़र", you: "आप यहाँ हैं" },
    id: { station: "Stasiun Kereta", tower: "Menara Jam", post: "Kantor Pos", tree: "Pohon Besar", fountain: "Lapangan Air Mancur", entrance: "Pintu Masuk Kota", exit: "Jalan Keluar — Ke Luar", nao: "Nao · lenteranya", eraser: "Sang Penghapus", you: "Kamu di sini" },
    bn: { station: "রেলওয়ে স্টেশন", tower: "ঘড়ি মিনার", post: "ডাকঘর", tree: "মহাগাছ", fountain: "ফোয়ারা চত্বর", entrance: "শহরের প্রবেশদ্বার", exit: "বাইরের রাস্তা", nao: "নাও · তার লণ্ঠন", eraser: "ইরেজার", you: "আপনি এখানে আছেন" }
  };
  const ml = MAPL[key] || MAPL.en;
  document.querySelectorAll("[data-lm]").forEach(el => { const k = el.getAttribute("data-lm"); if (ml[k]) el.textContent = ml[k]; });
  document.querySelectorAll(".langRow button").forEach(b => b.setAttribute("aria-pressed", String(b.getAttribute("data-lang") === key)));
}
document.querySelectorAll(".langRow button").forEach(b => b.addEventListener("click", ()=> applyLang(b.getAttribute("data-lang"))));
/* ---------- the card's own buttons ---------- */
const backBtn = $id("backBtn");
if (backBtn) backBtn.addEventListener("click", ()=>{ if (history.length > 1) history.back(); else location.href = "./"; });
const meanBtn = $id("meanBtn");
if (meanBtn) meanBtn.addEventListener("click", ()=>{
  const box = $id("meanBox"); if (!box) return;
  const on = box.classList.toggle("on");
  meanBtn.setAttribute("aria-expanded", String(on));
});
const ctb = $id("cardTextBtn");
if (ctb) ctb.addEventListener("click", ()=>{ const tv = $id("textVersion"); if (tv) tv.classList.add("open"); });
/* ---------- the Eraser eats the tab title; the favicon smudges ----------
   Only the words after "404 · " are ever erased — the 404 itself is
   never touched, and neither are the Home or Back controls. */
const BASE_TITLE = document.title;
const WORD = "Page not found";
let favLink = document.querySelector("link[rel='icon']");
if (!favLink){ favLink = document.createElement("link"); favLink.rel = "icon"; document.head.appendChild(favLink); }
function faviconURL(stage, found){
  const c = document.createElement("canvas"); c.width = 32; c.height = 32;
  const g = c.getContext("2d");
  g.fillStyle = "#12090c"; g.fillRect(0, 0, 32, 32);
  g.font = "900 10px Georgia, serif"; g.textAlign = "center"; g.textBaseline = "middle";
  if (found){ g.fillStyle = "#9dff7a"; g.fillText("HOME", 16, 17); return c.toDataURL("image/png"); }
  const keep = [1, 0.66, 0.36, 0.1][stage] || 1;
  g.fillStyle = "#f1e6d6"; g.globalAlpha = keep; g.fillText("404", 16, 13);
  g.globalAlpha = 1; g.fillStyle = "#ff5c61"; g.beginPath(); g.arc(16, 25, 3, 0, 7); g.fill();
  if (stage > 0){ // the smudge: pale streaks rubbed across the digits
    g.fillStyle = "rgba(232,224,204,0.85)";
    for (let i = 0; i < stage * 2; i++) g.fillRect(3 + i * 4, 8 + (i % 3) * 3, 15, 2);
  }
  return c.toDataURL("image/png");
}
let curTitle = null, curFav = -1, curFound = null;
function tickTab(){
  let amount = 0, found = false;
  try {
    found = (typeof quest !== "undefined" && !!quest.home) ||
      (typeof IS_HOME_PATH !== "undefined" && IS_HOME_PATH && typeof state !== "undefined" && state.mode !== "title");
    if (!found && typeof state !== "undefined" && state.mode === "explore" && typeof huntMenace !== "undefined")
      amount = clamp((huntMenace - 0.3) / 0.6, 0, 1);
  } catch(e){}
  let title;
  if (found) title = "Home";
  else if (amount > 0){
    const cut = Math.floor(amount * WORD.length);
    title = "404 · " + WORD.slice(0, WORD.length - cut) + "_";
  } else title = BASE_TITLE;
  if (title !== curTitle){ curTitle = title; document.title = title; }
  const stage = Math.round(amount * 3);
  if (stage !== curFav || found !== curFound){
    curFav = stage; curFound = found;
    try { favLink.href = faviconURL(stage, found); } catch(e){}
  }
}
setInterval(tickTab, 240);
/* ---------- the ending: the address bar repairs itself, letter by
   letter, into the home address (history.replaceState), and the tab
   title becomes "Home". The music tracks are force-loaded first, so
   a path change can never strand a not-yet-loaded track. ---------- */
let repaired = false;
window.__finishHome = function(){
  curTitle = "Home"; document.title = "Home";
  try {
    if (typeof MusicSys !== "undefined" && typeof AudioSys !== "undefined" && AudioSys.ctx && !AudioSys.muted){
      MusicSys.ensure();
      ["title", "haunted", "lurking", "ending"].forEach(k => MusicSys.loadTrack(k));
    }
  } catch(e){}
  if (repaired) return; repaired = true;
  const from = PATH_TXT, to = "/home";
  if (from === to || from === "/") return;
  const frames = [];
  for (let k = 0; k <= to.length; k++) frames.push(to.slice(0, k) + from.slice(k));
  for (let k = to.length + 1; k <= from.length; k++) frames.push(to + from.slice(k));
  let i = 0;
  const iv = setInterval(()=>{
    if (i >= frames.length){ clearInterval(iv); try { history.replaceState(null, "", to); } catch(e){} return; }
    try { history.replaceState(null, "", frames[i]); } catch(e){ clearInterval(iv); }
    i++;
  }, 110);
};
/* ---------- the secret: type H-O-M-E and the dog comes ---------- */
let dogSecret = false, dogTarget = null, dogPhase = 0;
const seq = [];
addEventListener("keydown", e => {
  const tag = e.target && e.target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if (["KeyH", "KeyO", "KeyM", "KeyE"].indexOf(e.code) < 0) return;
  seq.push(e.code); if (seq.length > 4) seq.shift();
  if (seq.join() === "KeyH,KeyO,KeyM,KeyE"){
    seq.length = 0;
    try {
      if (typeof state === "undefined" || state.mode !== "explore" || typeof npcs === "undefined") return;
      const dog = npcs.find(n => n.kind === "dog");
      if (!dog) return;
      if (typeof setMap === "function") setMap(false); // the M in HOME opened the map — close it again
      dogSecret = true; dog.group.visible = true;
      dogTarget = { x: 2.5, z: 15.8 }; // the exit road, south
      const lr = $id("liveRegion");
      if (lr) lr.textContent = "A dog appears from behind the houses and trots toward the exit road.";
    } catch(e){}
  }
});
let dogLast = 0;
function tickDog(ts){
  requestAnimationFrame(tickDog);
  const now = (ts || 0) / 1000, dt = Math.min(now - (dogLast || now), 0.05) * (typeof gameSpeed !== "undefined" ? gameSpeed : 1); dogLast = now;
  if (!dogSecret || !dogTarget) return;
  try {
    const dog = npcs.find(n => n.kind === "dog"); if (!dog) return;
    const p = dog.group.position;
    const dx = dogTarget.x - p.x, dz = dogTarget.z - p.z, d = Math.hypot(dx, dz);
    if (d > 0.4){
      const sp = 1.7;
      p.x += dx / d * sp * dt; p.z += dz / d * sp * dt;
      let dd = Math.atan2(dx, dz) - dog.group.rotation.y;
      while (dd > Math.PI) dd -= Math.PI * 2;
      while (dd < -Math.PI) dd += Math.PI * 2;
      dog.group.rotation.y += dd * (1 - Math.exp(-dt * 6));
      dogPhase += dt * 11;
      if (dog.legs) dog.legs.forEach((lp, li)=>{ lp.rotation.x = Math.sin(dogPhase + ((li === 0 || li === 3) ? 0 : Math.PI)) * 0.55; });
      if (dog.inner) dog.inner.position.y = Math.abs(Math.sin(dogPhase)) * 0.03;
    }
    if (dog.tail) dog.tail.rotation.y = Math.sin(now * 10) * 0.55;
  } catch(e){}
}
requestAnimationFrame(tickDog);
/* ---------- THE OPENING: a sheet of paper over the town, rubbed
   away by an unseen eraser ----------
   The paper is drawn on a 2D canvas that sits over the 3D view.
   At ~1s the eraser starts: rough horizontal strokes stamped with
   destination-out, so the dark night town shows through the holes —
   it was behind the page all along. Dabs that cross the "0" use a
   much lower alpha, so the digit is rubbed into a graphite smudge
   but all three digits stay readable. After ~4s most of the paper
   is gone and THE LAST VISITOR fades in (the .revealed class). The
   "There's no page at…" line and Take me home are HTML above the
   canvas and stay visible the whole time. Reduced motion: the
   final state is shown straight away, no rubbing. */
(function paperOpening(){
  const ts = $id("titleScreen"), pc = $id("paperCanvas");
  if (!ts || !pc) return;
  const ctx = pc.getContext("2d");
  if (!ctx){ ts.classList.add("revealed"); return; }
  const onHome = (typeof IS_HOME_PATH !== "undefined" && IS_HOME_PATH);
  const WORD = onHome ? "HOME" : "404";
  let W = 0, H = 0, zeroBox = null, dabs = [], stamped = 0, done = false;
  let wordFS = 0, wordCX = 0, wordCY = 0, wordTW = 0;
  function drawPaper(){
    W = window.innerWidth; H = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    pc.width = Math.round(W * dpr); pc.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, "#efe8d6"); grad.addColorStop(0.6, "#ece5d2"); grad.addColorStop(1, "#e3dac2");
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
    // paper fibres and specks — deterministic, no per-frame cost
    ctx.fillStyle = "rgba(120,105,80,0.16)";
    for (let i = 0; i < 240; i++){
      const px = (i * 137.5 + 31) % W, py = (i * 89.3 + 17) % H;
      ctx.fillRect(px, py, 1 + (i % 3), 1);
    }
    ctx.strokeStyle = "rgba(90,80,64,0.25)"; ctx.lineWidth = 2;
    ctx.strokeRect(10, 10, W - 20, H - 20);
    // the word, drawn in pencil: several jittered passes, grey lead.
    // Its band is the layout's own spacer (the first item of the
    // title column), measured live — so the digits sit exactly in
    // the column at any viewport, laptop or phone.
    const fs = Math.max(62, Math.min(W * 0.19, H * 0.20, 200));
    ctx.font = "700 " + fs + "px Georgia, 'Times New Roman', serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const cx = W / 2;
    let cy = H * 0.24;
    const spEl = ts.querySelector(".paperSpacer");
    if (spEl){ const sr = spEl.getBoundingClientRect(); if (sr.height > 10) cy = sr.top + sr.height / 2; }
    wordFS = fs; wordCX = cx; wordCY = cy;
    const offs = [[-1.3, -0.7, 0.34], [1.1, 0.6, 0.3], [0, 0, 0.55], [-0.6, 1.2, 0.26], [0.8, -1.1, 0.26]];
    offs.forEach(o => {
      ctx.fillStyle = "rgba(56,51,44," + o[2] + ")";
      ctx.fillText(WORD, cx + o[0], cy + o[1]);
    });
    ctx.strokeStyle = "rgba(56,51,44,0.35)"; ctx.lineWidth = 1.2;
    ctx.strokeText(WORD, cx, cy);
    // a sketchy pencil underline
    ctx.strokeStyle = "rgba(56,51,44,0.4)"; ctx.lineWidth = 2;
    ctx.beginPath();
    const tw = ctx.measureText(WORD).width;
    wordTW = tw;
    ctx.moveTo(cx - tw / 2, cy + fs * 0.62);
    ctx.lineTo(cx + tw / 2, cy + fs * 0.60);
    ctx.stroke();
    // where the "0" sits (second character of 404) — dabs crossing
    // it rub gently, so it smudges instead of disappearing
    if (!onHome){
      const w4 = ctx.measureText("4").width, w0 = ctx.measureText("0").width;
      const zcx = cx - tw / 2 + w4 + w0 / 2;
      zeroBox = { x: zcx - w0 * 0.66, y: cy - fs * 0.58, w: w0 * 1.32, h: fs * 1.16 };
    } else zeroBox = null;
    // pre-build the eraser strokes: rough bands across the whole
    // sheet, two passes, plus extra passes over the digits
    dabs = []; stamped = 0;
    let rng = 1234567;
    const rnd = ()=>{ rng = (rng * 1103515245 + 12345) & 0x7fffffff; return rng / 0x7fffffff; };
    const band = (yBase, step)=>{
      for (let x = -60; x < W + 60; x += step){
        dabs.push({ x: x + (rnd() - 0.5) * 26, y: yBase + (rnd() - 0.5) * 20,
          rot: (rnd() - 0.5) * 0.5, w: 104 + rnd() * 56, h: 54 + rnd() * 24 });
      }
    };
    for (let y = H * 0.02; y < H * 1.03; y += H * 0.040){ band(y, 50); }
    for (let y = H * 0.045; y < H * 1.03; y += H * 0.058){ band(y, 62); }
    for (let y = H * 0.03; y < H * 1.03; y += H * 0.083){ band(y, 74); }
    if (zeroBox) for (let i = 0; i < 26; i++){
      dabs.push({ x: zeroBox.x + rnd() * zeroBox.w, y: zeroBox.y + rnd() * zeroBox.h,
        rot: (rnd() - 0.5) * 0.4, w: 70 + rnd() * 40, h: 26 + rnd() * 10 });
    }
  }
  function inZero(d){
    return zeroBox && d.x > zeroBox.x - 20 && d.x < zeroBox.x + zeroBox.w + 20 &&
      d.y > zeroBox.y - 14 && d.y < zeroBox.y + zeroBox.h + 14;
  }
  function inWord(d){
    return d.x > wordCX - wordTW / 2 - 16 && d.x < wordCX + wordTW / 2 + 16 &&
      d.y > wordCY - wordFS * 0.62 && d.y < wordCY + wordFS * 0.66;
  }
  function stamp(d){
    ctx.save();
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "#000"; // destination-out erases by ALPHA: the fill colour's own alpha multiplies in, so it must be fully opaque or the rub barely lifts the paper
    ctx.globalAlpha = inZero(d) ? 0.13 : (inWord(d) ? 0.2 : 0.6); // the digits are rubbed gently, never removed — they stay readable through the whole rub
    ctx.translate(d.x, d.y); ctx.rotate(d.rot);
    ctx.beginPath(); ctx.ellipse(0, 0, d.w / 2, d.h / 2, 0, 0, 7); ctx.fill();
    ctx.restore();
  }
  function tornPath(dx, dy, x0, y0, x1, y1){
    /* a torn edge: straight runs with deterministic jitter, like
       paper ripped by hand around the digits */
    ctx.beginPath();
    const seg = (ax, ay, bx, by, n)=>{
      for (let i = 0; i <= n; i++){
        const t = i / n, px = ax + (bx - ax) * t, py = ay + (by - ay) * t;
        const j = (i === 0 || i === n) ? 0 : Math.sin((ax + bx) * 0.7 + i * 12.9898) * 5 + Math.cos((ay + by) * 0.5 + i * 7.31) * 3;
        const jx = (Math.abs(bx - ax) > Math.abs(by - ay)) ? 0 : j, jy = (Math.abs(bx - ax) > Math.abs(by - ay)) ? j : 0;
        if (i === 0 && ax === x0 && ay === y0) ctx.moveTo(px + dx, py + dy); else ctx.lineTo(px + dx + jx, py + dy + jy);
      }
    };
    seg(x0, y0, x1, y0, 9); seg(x1, y0, x1, y1, 5); seg(x1, y1, x0, y1, 9); seg(x0, y1, x0, y0, 5);
    ctx.closePath();
  }
  function drawResidue(){
    /* the final state: the sheet is gone, but a TORN SCRAP of it —
       the piece under the digits — is one the eraser never takes.
       Cream paper with a soft dark shadow behind it, the word in
       full-strength pencil on top, and the "0" smeared sideways by
       the last strokes: the 404 stays clearly readable over the
       dark town for the whole visit. (The old residue drew the
       digits in dark graphite straight onto the town — dark grey
       on dark streets, almost unreadable.) */
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    const x0 = wordCX - wordTW / 2 - wordFS * 0.30, x1 = wordCX + wordTW / 2 + wordFS * 0.30;
    const y0 = wordCY - wordFS * 0.74, y1 = wordCY + wordFS * 0.80;
    tornPath(7, 10, x0, y0, x1, y1);
    ctx.fillStyle = "rgba(4,2,3,0.6)"; ctx.fill(); // the soft dark shadow
    tornPath(0, 0, x0, y0, x1, y1);
    const pg2 = ctx.createLinearGradient(0, y0, 0, y1);
    pg2.addColorStop(0, "#f1ead9"); pg2.addColorStop(1, "#e0d5ba");
    ctx.fillStyle = pg2; ctx.fill();
    ctx.strokeStyle = "rgba(110,95,70,0.4)"; ctx.lineWidth = 1; ctx.stroke();
    ctx.font = "700 " + wordFS + "px Georgia, 'Times New Roman', serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    [[-1.3, -0.7, 0.55], [1.1, 0.6, 0.45], [0, 0, 0.8], [-0.6, 1.2, 0.4]].forEach(o => {
      ctx.fillStyle = "rgba(52,47,40," + o[2] + ")";
      ctx.fillText(WORD, wordCX + o[0], wordCY + o[1]);
    });
    ctx.strokeStyle = "rgba(52,47,40,0.45)"; ctx.lineWidth = 1.4;
    ctx.strokeText(WORD, wordCX, wordCY);
    ctx.strokeStyle = "rgba(52,47,40,0.45)"; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(wordCX - wordTW / 2, wordCY + wordFS * 0.62);
    ctx.lineTo(wordCX + wordTW / 2, wordCY + wordFS * 0.60);
    ctx.stroke();
    if (zeroBox){
      for (let i = 0; i < 8; i++){
        ctx.fillStyle = "rgba(52,47,40," + (0.05 + (i % 3) * 0.028) + ")";
        ctx.beginPath();
        ctx.ellipse(zeroBox.x + zeroBox.w * (0.16 + i * 0.115), zeroBox.y + zeroBox.h * (0.36 + (i % 4) * 0.09),
          zeroBox.w * 0.36, zeroBox.h * 0.105, -0.1, 0, 7);
        ctx.fill();
      }
    }
    ctx.restore();
  }
  function finish(){
    if (done) return; done = true;
    while (stamped < dabs.length) stamp(dabs[stamped++]);
    // lift the last of the paper in one pass — most of it is gone —
    // then lay the graphite residue back down
    ctx.save();
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "#000";
    ctx.globalAlpha = 0.94; ctx.fillRect(0, 0, W, H);
    ctx.restore();
    drawResidue();
    ts.classList.add("revealed");
  }
  drawPaper();
  const RMQ = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (RMQ || (typeof REDUCED !== "undefined" && REDUCED)){ finish(); return; }
  const T0 = performance.now() + 1000, DUR = 3200; // rub starts ~1s in, most of the paper gone by ~4.2s
  (function rub(now){
    if (done) return;
    if (document.hidden){ requestAnimationFrame(rub); return; }
    const p = Math.min(Math.max((now - T0) / DUR, 0), 1);
    if (p > 0){
      const target = Math.floor(dabs.length * (1 - Math.pow(1 - p, 2.2)));
      while (stamped < target) stamp(dabs[stamped++]);
    }
    if (p >= 1){ finish(); return; }
    requestAnimationFrame(rub);
  })(performance.now());
  let rzT = 0;
  window.addEventListener("resize", ()=>{
    clearTimeout(rzT);
    rzT = setTimeout(()=>{ if (!done){ dabs = []; drawPaper(); stamped = 0; } }, 220);
  });
})();
})();

