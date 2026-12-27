import { resolveTrack, type MusicStationId, type MusicTrack } from '@superfocus/core';
import {
  BROWN_NOISE_GAIN_RAMP_SECONDS,
  BROWN_NOISE_HIGHPASS_HZ,
  BROWN_NOISE_LOWPASS_HZ,
  generateBrownNoiseData,
} from './brownNoise';

export interface StationContext {
  ctx: AudioContext;
  destination: AudioNode;
  station: MusicStationId;
  track: MusicTrack;
}

export interface StationHandle {
  start(): void;
  stop(): void;
}

interface ToneSpec {
  type: OscillatorType;
  frequency: number;
  startTime: number;
  duration: number;
  gain: number;
  attack?: number;
  release?: number;
  detune?: number;
  filterFrequency?: number;
  filterQ?: number;
}

function playTone(ctx: AudioContext, destination: AudioNode, spec: ToneSpec): void {
  const oscillator = ctx.createOscillator();
  const envelope = ctx.createGain();
  oscillator.type = spec.type;
  oscillator.frequency.setValueAtTime(spec.frequency, spec.startTime);
  if (spec.detune) oscillator.detune.setValueAtTime(spec.detune, spec.startTime);
  const attack = spec.attack ?? 0.01;
  const release = spec.release ?? 0.15;
  const end = spec.startTime + spec.duration;
  envelope.gain.setValueAtTime(0.0001, spec.startTime);
  envelope.gain.linearRampToValueAtTime(spec.gain, spec.startTime + Math.min(attack, spec.duration / 2));
  envelope.gain.setValueAtTime(spec.gain, Math.max(spec.startTime + attack, end - release));
  envelope.gain.linearRampToValueAtTime(0.0001, end);
  let tail: AudioNode = envelope;
  if (spec.filterFrequency) {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(spec.filterFrequency, spec.startTime);
    filter.Q.setValueAtTime(spec.filterQ ?? 0.7, spec.startTime);
    oscillator.connect(filter);
    filter.connect(envelope);
    tail = envelope;
    oscillator.onended = () => {
      oscillator.disconnect();
      filter.disconnect();
      envelope.disconnect();
    };
  } else {
    oscillator.connect(envelope);
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
    };
  }
  tail.connect(destination);
  oscillator.start(spec.startTime);
  oscillator.stop(end + 0.02);
}

function makeNoiseBuffer(ctx: AudioContext, seconds = 2): AudioBuffer {
  const length = Math.max(1, Math.round(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < length; index += 1) data[index] = Math.random() * 2 - 1;
  return buffer;
}

function playNoise(
  ctx: AudioContext,
  destination: AudioNode,
  options: {
    startTime: number;
    duration: number;
    gain: number;
    filterType: BiquadFilterType;
    frequency: number;
    q?: number;
    buffer?: AudioBuffer;
  },
): void {
  const buffer = options.buffer ?? makeNoiseBuffer(ctx, Math.max(0.05, options.duration));
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = options.filterType;
  filter.frequency.setValueAtTime(options.frequency, options.startTime);
  filter.Q.setValueAtTime(options.q ?? 0.8, options.startTime);
  const envelope = ctx.createGain();
  envelope.gain.setValueAtTime(options.gain, options.startTime);
  envelope.gain.exponentialRampToValueAtTime(0.0001, options.startTime + options.duration);
  source.connect(filter);
  filter.connect(envelope);
  envelope.connect(destination);
  source.start(options.startTime);
  source.stop(options.startTime + options.duration + 0.02);
  source.onended = () => {
    source.disconnect();
    filter.disconnect();
    envelope.disconnect();
  };
}

function playKick(ctx: AudioContext, destination: AudioNode, startTime: number, gain = 0.45): void {
  const oscillator = ctx.createOscillator();
  const envelope = ctx.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(130, startTime);
  oscillator.frequency.exponentialRampToValueAtTime(45, startTime + 0.12);
  envelope.gain.setValueAtTime(gain, startTime);
  envelope.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.24);
  oscillator.connect(envelope);
  envelope.connect(destination);
  oscillator.start(startTime);
  oscillator.stop(startTime + 0.26);
  oscillator.onended = () => {
    oscillator.disconnect();
    envelope.disconnect();
  };
}

function playHat(ctx: AudioContext, destination: AudioNode, startTime: number, gain = 0.05): void {
  playNoise(ctx, destination, {
    startTime,
    duration: 0.04,
    gain,
    filterType: 'highpass',
    frequency: 7000,
  });
}

function playSnare(ctx: AudioContext, destination: AudioNode, startTime: number, gain = 0.12): void {
  playNoise(ctx, destination, {
    startTime,
    duration: 0.12,
    gain,
    filterType: 'bandpass',
    frequency: 1800,
    q: 0.9,
  });
  playTone(ctx, destination, {
    type: 'triangle',
    frequency: 180,
    startTime,
    duration: 0.1,
    gain: gain * 0.6,
  });
}

function startLoop(intervalMs: number, fn: (step: number) => void): () => void {
  let step = 0;
  fn(step);
  step += 1;
  const timer = setInterval(() => {
    fn(step);
    step += 1;
  }, intervalMs);
  return () => clearInterval(timer);
}

function stepMsForBpm(bpm: number, subdivision: number): number {
  return 60_000 / bpm / subdivision;
}

const LOFI_CHORDS: Record<string, readonly (readonly number[])[]> = {
  dusty: [
    [130.81, 164.81, 196.0, 246.94],
    [110.0, 130.81, 164.81, 196.0],
    [87.31, 110.0, 130.81, 164.81],
    [98.0, 123.47, 146.83, 174.61],
  ],
  jazzhop: [
    [146.83, 174.61, 220.0, 261.63],
    [98.0, 123.47, 146.83, 174.61],
    [130.81, 164.81, 196.0, 246.94],
    [110.0, 130.81, 164.81, 196.0],
  ],
  midnight: [
    [110.0, 130.81, 164.81, 196.0],
    [87.31, 110.0, 130.81, 164.81],
    [146.83, 174.61, 220.0, 261.63],
    [82.41, 98.0, 123.47, 146.83],
  ],
  sunday: [
    [87.31, 110.0, 130.81, 164.81],
    [130.81, 164.81, 196.0, 246.94],
    [146.83, 174.61, 220.0, 261.63],
    [98.0, 123.47, 146.83, 174.61],
  ],
};

function createLofi({ ctx, destination, track }: StationContext): StationHandle {
  const bpm = track.bpm ?? 75;
  const stepMs = stepMsForBpm(bpm, 2);
  const chords = LOFI_CHORDS[track.id] ?? LOFI_CHORDS.dusty!;
  let stopLoop: (() => void) | null = null;
  let vinyl: AudioBufferSourceNode | null = null;
  let vinylGain: GainNode | null = null;

  return {
    start() {
      const buffer = makeNoiseBuffer(ctx, 2);
      vinyl = ctx.createBufferSource();
      vinyl.buffer = buffer;
      vinyl.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1200, ctx.currentTime);
      vinylGain = ctx.createGain();
      vinylGain.gain.setValueAtTime(0.012, ctx.currentTime);
      vinyl.connect(filter);
      filter.connect(vinylGain);
      vinylGain.connect(destination);
      vinyl.start();

      stopLoop = startLoop(stepMs, (step) => {
        const now = ctx.currentTime + 0.05;
        const chord = chords[Math.floor(step / 8) % chords.length]!;
        const position = step % 8;
        if (position === 0) {
          for (const frequency of chord) {
            playTone(ctx, destination, {
              type: 'triangle',
              frequency,
              startTime: now,
              duration: 1.4,
              gain: 0.035,
              attack: 0.08,
              release: 0.4,
              filterFrequency: 1200,
            });
          }
        }
        if (position === 0 || position === 4) playKick(ctx, destination, now, 0.32);
        if (position === 2 || position === 6) playSnare(ctx, destination, now, 0.07);
        if (position % 2 === 1) playHat(ctx, destination, now, 0.025);
        if (position % 2 === 0) {
          playTone(ctx, destination, {
            type: 'sine',
            frequency: chord[(step / 2) % chord.length | 0] ?? chord[0]!,
            startTime: now,
            duration: 0.5,
            gain: 0.05,
            attack: 0.02,
            release: 0.2,
          });
        }
      });
    },
    stop() {
      stopLoop?.();
      stopLoop = null;
      try {
        vinyl?.stop();
      } catch {
        // already stopped
      }
      vinyl?.disconnect();
      vinyl = null;
      vinylGain?.disconnect();
      vinylGain = null;
    },
  };
}

const ELECTRONIC_ROOTS: Record<string, number> = {
  pulse: 110.0,
  drift: 130.81,
  surge: 73.42,
  cascade: 87.31,
};

function createElectronic({ ctx, destination, track }: StationContext): StationHandle {
  const bpm = track.bpm ?? 120;
  const stepMs = stepMsForBpm(bpm, 4);
  const root = ELECTRONIC_ROOTS[track.id] ?? 110.0;
  let stopLoop: (() => void) | null = null;
  return {
    start() {
      stopLoop = startLoop(stepMs, (step) => {
        const now = ctx.currentTime + 0.04;
        const position = step % 16;
        if (position % 4 === 0) playKick(ctx, destination, now, 0.4);
        if (position % 4 === 2) playHat(ctx, destination, now, 0.04);
        if (position % 2 === 0) {
          const bassFrequency = position % 8 === 6 ? root * 1.5 : root;
          playTone(ctx, destination, {
            type: 'sawtooth',
            frequency: bassFrequency,
            startTime: now,
            duration: 0.16,
            gain: 0.08,
            attack: 0.005,
            release: 0.06,
            filterFrequency: 520,
          });
        }
        const arp = [root * 2, root * 3, root * 4, root * 3][position % 4] ?? root * 2;
        playTone(ctx, destination, {
          type: 'square',
          frequency: arp,
          startTime: now,
          duration: 0.11,
          gain: 0.035,
          attack: 0.005,
          release: 0.05,
          filterFrequency: 1800,
        });
      });
    },
    stop() {
      stopLoop?.();
      stopLoop = null;
    },
  };
}

const SYNTHWAVE_ROOTS: Record<string, number> = {
  sunset: 110.0,
  'midnight-drive': 87.31,
  chrome: 130.81,
  outrun: 82.41,
};

function createSynthwave({ ctx, destination, track }: StationContext): StationHandle {
  const bpm = track.bpm ?? 98;
  const stepMs = stepMsForBpm(bpm, 4);
  const root = SYNTHWAVE_ROOTS[track.id] ?? 110.0;
  const chord = [root, root * 1.2, root * 1.5, root * 2];
  let stopLoop: (() => void) | null = null;
  return {
    start() {
      stopLoop = startLoop(stepMs, (step) => {
        const now = ctx.currentTime + 0.04;
        const position = step % 16;
        if (position === 0) {
          for (const frequency of chord) {
            playTone(ctx, destination, {
              type: 'sawtooth',
              frequency,
              startTime: now,
              duration: 3.2,
              gain: 0.03,
              attack: 0.6,
              release: 0.8,
              detune: 7,
              filterFrequency: 900,
            });
            playTone(ctx, destination, {
              type: 'sawtooth',
              frequency,
              startTime: now,
              duration: 3.2,
              gain: 0.03,
              attack: 0.6,
              release: 0.8,
              detune: -7,
              filterFrequency: 900,
            });
          }
        }
        if (position === 0 || position === 8) playKick(ctx, destination, now, 0.36);
        if (position === 4 || position === 12) playSnare(ctx, destination, now, 0.09);
        const arp = chord[position % chord.length] ?? root;
        playTone(ctx, destination, {
          type: 'triangle',
          frequency: arp * 2,
          startTime: now,
          duration: 0.14,
          gain: 0.04,
          attack: 0.005,
          release: 0.06,
        });
        if (position % 8 === 0) {
          playTone(ctx, destination, {
            type: 'sawtooth',
            frequency: root,
            startTime: now,
            duration: 0.4,
            gain: 0.07,
            filterFrequency: 420,
          });
        }
      });
    },
    stop() {
      stopLoop?.();
      stopLoop = null;
    },
  };
}

const CINEMATIC_ROOTS: Record<string, number> = {
  fellowship: 98.0,
  shire: 130.81,
  riders: 110.0,
  glen: 146.83,
};

function createCinematic({ ctx, destination, track }: StationContext): StationHandle {
  const bpm = track.bpm ?? 80;
  const stepMs = stepMsForBpm(bpm, 2);
  const root = CINEMATIC_ROOTS[track.id] ?? 98.0;
  const epic = track.mood === 'epic';
  const scale = [root * 2, root * 2.25, root * 2.5, root * 3, root * 3.375];
  let stopLoop: (() => void) | null = null;
  return {
    start() {
      stopLoop = startLoop(stepMs, (step) => {
        const now = ctx.currentTime + 0.05;
        const position = step % 8;
        if (epic) {
          if (position === 0) {
            playTone(ctx, destination, {
              type: 'sawtooth',
              frequency: root / 2,
              startTime: now,
              duration: 2.4,
              gain: 0.06,
              attack: 0.4,
              release: 0.8,
              filterFrequency: 380,
            });
            playTone(ctx, destination, {
              type: 'sine',
              frequency: 65.41,
              startTime: now,
              duration: 0.5,
              gain: 0.22,
              attack: 0.005,
              release: 0.35,
            });
          }
          if (position === 0 || position === 4) {
            for (const ratio of [1, 1.5, 2]) {
              playTone(ctx, destination, {
                type: 'sawtooth',
                frequency: root * ratio,
                startTime: now,
                duration: 1.8,
                gain: 0.04,
                attack: 0.25,
                release: 0.6,
                filterFrequency: 700,
              });
            }
          }
        } else {
          if (position === 0) {
            for (const ratio of [1, 1.25, 1.5]) {
              playTone(ctx, destination, {
                type: 'triangle',
                frequency: root * ratio,
                startTime: now,
                duration: 2.2,
                gain: 0.035,
                attack: 0.5,
                release: 0.8,
                filterFrequency: 900,
              });
            }
          }
          if (position % 2 === 0) {
            const note = scale[(step / 2) % scale.length | 0] ?? scale[0]!;
            playTone(ctx, destination, {
              type: 'sine',
              frequency: note,
              startTime: now,
              duration: 0.7,
              gain: 0.045,
              attack: 0.08,
              release: 0.25,
            });
          }
        }
      });
    },
    stop() {
      stopLoop?.();
      stopLoop = null;
    },
  };
}

const AMBIENT_PADS: Record<string, readonly (readonly number[])[]> = {
  stratus: [
    [130.81, 196.0, 261.63, 311.13],
    [155.56, 233.08, 311.13, 392.0],
    [103.83, 155.56, 207.65, 261.63],
    [174.61, 261.63, 349.23, 415.3],
  ],
  nimbus: [
    [130.81, 196.0, 233.08, 311.13],
    [103.83, 155.56, 196.0, 261.63],
    [87.31, 130.81, 174.61, 233.08],
    [98.0, 146.83, 196.0, 233.08],
  ],
  aurora: [
    [261.63, 392.0, 466.16, 587.33],
    [311.13, 392.0, 466.16, 622.25],
    [207.65, 311.13, 523.25, 783.99],
    [349.23, 440.0, 523.25, 698.46],
  ],
};
const AMBIENT_BELLS = [523.25, 622.25, 783.99, 880.0, 932.33, 1046.5, 1244.51];

function createAmbient({ ctx, destination, track }: StationContext): StationHandle {
  const pads = AMBIENT_PADS[track.id] ?? AMBIENT_PADS.stratus!;
  let stopPad: (() => void) | null = null;
  let stopBell: (() => void) | null = null;
  let sub: OscillatorNode | null = null;
  let subGain: GainNode | null = null;
  return {
    start() {
      sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(65.41, ctx.currentTime);
      subGain = ctx.createGain();
      subGain.gain.setValueAtTime(0.05, ctx.currentTime);
      sub.connect(subGain);
      subGain.connect(destination);
      sub.start();

      stopPad = startLoop(8000, (step) => {
        const now = ctx.currentTime + 0.1;
        const chord = pads[step % pads.length]!;
        for (const frequency of chord) {
          playTone(ctx, destination, {
            type: 'sine',
            frequency,
            startTime: now,
            duration: 7,
            gain: 0.04,
            attack: 2,
            release: 2,
            filterFrequency: 600,
          });
        }
      });
      stopBell = startLoop(4000, () => {
        if (Math.random() > 0.6) return;
        const frequency = AMBIENT_BELLS[Math.floor(Math.random() * AMBIENT_BELLS.length)] ?? 880;
        playTone(ctx, destination, {
          type: 'sine',
          frequency,
          startTime: ctx.currentTime + 0.1,
          duration: 2.4,
          gain: 0.05,
          attack: 0.01,
          release: 1.6,
        });
      });
    },
    stop() {
      stopPad?.();
      stopPad = null;
      stopBell?.();
      stopBell = null;
      try {
        sub?.stop();
      } catch {
        // already stopped
      }
      sub?.disconnect();
      sub = null;
      subGain?.disconnect();
      subGain = null;
    },
  };
}

function createOffice({ ctx, destination }: StationContext): StationHandle {
  let chatter: AudioBufferSourceNode | null = null;
  let chatterGain: GainNode | null = null;
  let chatterFilter: BiquadFilterNode | null = null;
  let stopClicks: (() => void) | null = null;
  let stopSwell: (() => void) | null = null;
  return {
    start() {
      const buffer = makeNoiseBuffer(ctx, 3);
      chatter = ctx.createBufferSource();
      chatter.buffer = buffer;
      chatter.loop = true;
      chatterFilter = ctx.createBiquadFilter();
      chatterFilter.type = 'bandpass';
      chatterFilter.frequency.setValueAtTime(480, ctx.currentTime);
      chatterFilter.Q.setValueAtTime(0.7, ctx.currentTime);
      chatterGain = ctx.createGain();
      chatterGain.gain.setValueAtTime(0.05, ctx.currentTime);
      chatter.connect(chatterFilter);
      chatterFilter.connect(chatterGain);
      chatterGain.connect(destination);
      chatter.start();

      stopSwell = startLoop(1500, (step) => {
        if (!chatterGain) return;
        const now = ctx.currentTime;
        const level = step % 2 === 0 ? 0.07 : 0.035;
        chatterGain.gain.linearRampToValueAtTime(level, now + 1.2);
      });
      stopClicks = startLoop(320, () => {
        if (Math.random() > 0.55) return;
        playNoise(ctx, destination, {
          startTime: ctx.currentTime + 0.02,
          duration: 0.025,
          gain: 0.035,
          filterType: 'highpass',
          frequency: 2400,
        });
      });
    },
    stop() {
      stopClicks?.();
      stopClicks = null;
      stopSwell?.();
      stopSwell = null;
      try {
        chatter?.stop();
      } catch {
        // already stopped
      }
      chatter?.disconnect();
      chatter = null;
      chatterFilter?.disconnect();
      chatterFilter = null;
      chatterGain?.disconnect();
      chatterGain = null;
    },
  };
}

function createDeepFocus({ ctx, destination }: StationContext): StationHandle {
  let source: AudioBufferSourceNode | null = null;
  let gain: GainNode | null = null;
  let highpass: BiquadFilterNode | null = null;
  let lowpass: BiquadFilterNode | null = null;
  return {
    start() {
      const seconds = 4;
      const data = generateBrownNoiseData({ sampleRate: ctx.sampleRate, seconds });
      const buffer = ctx.createBuffer(2, data.left.length, ctx.sampleRate);
      buffer.getChannelData(0).set(data.left);
      buffer.getChannelData(1).set(data.right);
      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.setValueAtTime(BROWN_NOISE_HIGHPASS_HZ, ctx.currentTime);
      lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.setValueAtTime(BROWN_NOISE_LOWPASS_HZ, ctx.currentTime);
      gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(1, ctx.currentTime + BROWN_NOISE_GAIN_RAMP_SECONDS);
      source.connect(highpass);
      highpass.connect(lowpass);
      lowpass.connect(gain);
      gain.connect(destination);
      source.start();
    },
    stop() {
      try {
        source?.stop();
      } catch {
        // already stopped
      }
      source?.disconnect();
      source = null;
      highpass?.disconnect();
      highpass = null;
      lowpass?.disconnect();
      lowpass = null;
      gain?.disconnect();
      gain = null;
    },
  };
}

const BUILDERS: Record<MusicStationId, (context: StationContext) => StationHandle> = {
  lofi: createLofi,
  electronic: createElectronic,
  synthwave: createSynthwave,
  cinematic: createCinematic,
  ambient: createAmbient,
  office: createOffice,
  'deep-focus': createDeepFocus,
};

export function createStationHandle(context: StationContext): StationHandle {
  const builder = BUILDERS[context.station];
  return builder(context);
}

export function resolveStationTrack(station: MusicStationId, trackId: string | null): MusicTrack {
  return resolveTrack(station, trackId);
}
