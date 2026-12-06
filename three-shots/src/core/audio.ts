// Звуковые заглушки на WebAudio: короткие синтезированные сигналы без файлов.

let ctx: AudioContext | null = null;
let master: GainNode | null = null;

function ac(): AudioContext | null {
  if (!ctx) {
    try {
      ctx = new AudioContext();
      master = ctx.createGain();
      master.gain.value = 0.35;
      master.connect(ctx.destination);
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function tone(freq: number, dur: number, type: OscillatorType, vol = 0.5, freqEnd?: number, delay = 0) {
  const c = ac();
  if (!c || !master) return;
  const t = c.currentTime + delay;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur: number, vol: number, lowpass: number) {
  const c = ac();
  if (!c || !master) return;
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = lowpass;
  const g = c.createGain();
  g.gain.value = vol;
  src.connect(f).connect(g).connect(master);
  src.start();
}

/** Мелодии свиста различаются по типу приказа — их и «разгадывают» бандиты. */
const WHISTLE_TUNES: Record<string, number[]> = {
  move: [1400, 1900],
  attack: [1900, 1300, 1900],
  wait: [1600],
  cover: [1300, 1700],
  ability: [2100, 1500],
  signal: [1800, 1800],
};

export const sfx = {
  unlock() { ac(); },
  shot() { noise(0.25, 0.9, 2500); tone(120, 0.15, 'square', 0.3, 50); },
  bow() { tone(300, 0.08, 'triangle', 0.15, 120); },
  explosion() { noise(1.2, 1.2, 600); tone(70, 0.8, 'sine', 0.6, 30); },
  whistle(kind: string) {
    const tune = WHISTLE_TUNES[kind] ?? WHISTLE_TUNES.signal;
    tune.forEach((f, i) => tone(f, 0.18, 'sine', 0.25, f * 1.05, i * 0.2));
  },
  shout() { tone(220, 0.35, 'sawtooth', 0.25, 180); },
  gesture() { tone(900, 0.05, 'sine', 0.1); },
  confirm() { tone(660, 0.07, 'triangle', 0.2); tone(990, 0.09, 'triangle', 0.2, undefined, 0.08); },
  fail() { tone(180, 0.25, 'square', 0.18, 140); },
  alert() { tone(520, 0.12, 'square', 0.15); tone(780, 0.2, 'square', 0.15, undefined, 0.12); },
  hit() { noise(0.08, 0.5, 1200); },
  melee() { noise(0.1, 0.6, 800); },
  click() { tone(1200, 0.03, 'square', 0.08); },
  win() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.3, 'triangle', 0.25, undefined, i * 0.15)); },
  lose() { [392, 330, 262].forEach((f, i) => tone(f, 0.4, 'sawtooth', 0.15, undefined, i * 0.25)); },
};
