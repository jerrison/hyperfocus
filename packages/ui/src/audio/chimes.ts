import type { ChimePhase } from '@superfocus/core';

type ChimeStyle = 'chime' | 'bowl' | 'wood' | 'kalimba' | 'glass' | 'digital';

interface ToneOptions {
  type: OscillatorType;
  frequency: number;
  startTime: number;
  duration: number;
  gain: number;
  attack?: number;
  detune?: number;
}

function tone(ctx: AudioContext, destination: AudioNode, options: ToneOptions): void {
  const oscillator = ctx.createOscillator();
  const envelope = ctx.createGain();
  oscillator.type = options.type;
  oscillator.frequency.setValueAtTime(options.frequency, options.startTime);
  if (options.detune) oscillator.detune.setValueAtTime(options.detune, options.startTime);
  const attack = options.attack ?? 0.005;
  envelope.gain.setValueAtTime(0.0001, options.startTime);
  envelope.gain.linearRampToValueAtTime(options.gain, options.startTime + attack);
  envelope.gain.exponentialRampToValueAtTime(0.0001, options.startTime + options.duration);
  oscillator.connect(envelope);
  envelope.connect(destination);
  oscillator.start(options.startTime);
  oscillator.stop(options.startTime + options.duration + 0.02);
  oscillator.onended = () => {
    oscillator.disconnect();
    envelope.disconnect();
  };
}

function noiseBurst(
  ctx: AudioContext,
  destination: AudioNode,
  options: { startTime: number; duration: number; gain: number; frequency: number; q: number },
): void {
  const length = Math.max(1, Math.round(ctx.sampleRate * options.duration));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < length; index += 1) data[index] = Math.random() * 2 - 1;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(options.frequency, options.startTime);
  filter.Q.setValueAtTime(options.q, options.startTime);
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

const SEQUENCES: Record<ChimeStyle, Record<ChimePhase, readonly number[]>> = {
  chime: { 'focus-end': [659.25, 523.25], 'break-end': [523.25, 659.25, 783.99] },
  bowl: { 'focus-end': [196, 293.66], 'break-end': [261.63, 392] },
  wood: { 'focus-end': [440], 'break-end': [392, 440] },
  kalimba: { 'focus-end': [523.25, 392], 'break-end': [392, 523.25, 659.25] },
  glass: { 'focus-end': [880, 1318.51], 'break-end': [987.77, 1318.51] },
  digital: { 'focus-end': [880, 880], 'break-end': [660, 880, 990] },
};

export function playChime(
  ctx: AudioContext,
  destination: AudioNode,
  style: ChimeStyle,
  phase: ChimePhase,
): void {
  const notes = SEQUENCES[style][phase];
  const now = ctx.currentTime + 0.02;
  notes.forEach((frequency, index) => {
    const startTime = now + index * (style === 'digital' ? 0.12 : 0.28);
    switch (style) {
      case 'chime':
        tone(ctx, destination, { type: 'sine', frequency, startTime, duration: 1.1, gain: 0.22 });
        tone(ctx, destination, { type: 'triangle', frequency: frequency * 2, startTime, duration: 0.6, gain: 0.06 });
        break;
      case 'bowl':
        tone(ctx, destination, { type: 'sine', frequency, startTime, duration: 2.6, gain: 0.24, attack: 0.02 });
        tone(ctx, destination, { type: 'sine', frequency: frequency * 1.003, startTime, duration: 2.6, gain: 0.14, attack: 0.02 });
        break;
      case 'wood':
        noiseBurst(ctx, destination, { startTime, duration: 0.12, gain: 0.3, frequency: frequency * 2, q: 6 });
        tone(ctx, destination, { type: 'sine', frequency, startTime, duration: 0.16, gain: 0.16 });
        break;
      case 'kalimba':
        tone(ctx, destination, { type: 'triangle', frequency, startTime, duration: 0.7, gain: 0.24 });
        tone(ctx, destination, { type: 'sine', frequency: frequency * 2, startTime, duration: 0.35, gain: 0.08 });
        break;
      case 'glass':
        tone(ctx, destination, { type: 'sine', frequency, startTime, duration: 1.4, gain: 0.16, attack: 0.01 });
        tone(ctx, destination, { type: 'sine', frequency: frequency * 1.5, startTime, duration: 1.1, gain: 0.08, attack: 0.01 });
        break;
      case 'digital':
        tone(ctx, destination, { type: 'square', frequency, startTime, duration: 0.09, gain: 0.1 });
        break;
    }
  });
}
