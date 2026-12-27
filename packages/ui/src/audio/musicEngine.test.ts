import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHIME_STYLES, MUSIC_STATION_IDS, musicStation } from '@superfocus/core';
import {
  BROWN_NOISE_DRIVE,
  BROWN_NOISE_LEAK_HZ,
  BROWN_NOISE_LIMIT_KNEE,
  generateBrownNoiseData,
  softLimit,
} from './brownNoise';
import { MusicEngine } from './musicEngine';

class FakeParam {
  value = 0;
  calls: { method: string; value: number; time: number }[] = [];
  setValueAtTime(value: number, time: number) {
    this.value = value;
    this.calls.push({ method: 'setValueAtTime', value, time });
    return this;
  }
  linearRampToValueAtTime(value: number, time: number) {
    this.value = value;
    this.calls.push({ method: 'linearRampToValueAtTime', value, time });
    return this;
  }
  exponentialRampToValueAtTime(value: number, time: number) {
    this.value = value;
    this.calls.push({ method: 'exponentialRampToValueAtTime', value, time });
    return this;
  }
  cancelScheduledValues(time: number) {
    this.calls.push({ method: 'cancelScheduledValues', value: 0, time });
    return this;
  }
}

class FakeNode {
  connections: FakeNode[] = [];
  connect(destination: FakeNode) {
    this.connections.push(destination);
    return destination;
  }
  disconnect() {
    this.connections = [];
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
}

class FakeOscillator extends FakeNode {
  type = 'sine';
  frequency = new FakeParam();
  detune = new FakeParam();
  started = false;
  stopped = false;
  onended: (() => void) | null = null;
  start() {
    this.started = true;
  }
  stop() {
    this.stopped = true;
  }
}

class FakeFilter extends FakeNode {
  type = 'lowpass';
  frequency = new FakeParam();
  Q = new FakeParam();
}

class FakeBuffer {
  readonly channels: Float32Array[];
  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(channel: number) {
    return this.channels[channel]!;
  }
}

class FakeBufferSource extends FakeNode {
  buffer: FakeBuffer | null = null;
  loop = false;
  started = false;
  stopped = false;
  onended: (() => void) | null = null;
  start() {
    this.started = true;
  }
  stop() {
    this.stopped = true;
  }
}

class FakeAudioContext {
  currentTime = 0;
  sampleRate = 44_100;
  state: 'running' | 'suspended' | 'closed' = 'running';
  destination = new FakeNode();
  oscillators: FakeOscillator[] = [];
  gains: FakeGain[] = [];
  filters: FakeFilter[] = [];
  sources: FakeBufferSource[] = [];
  buffers: FakeBuffer[] = [];
  createGain() {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }
  createOscillator() {
    const oscillator = new FakeOscillator();
    this.oscillators.push(oscillator);
    return oscillator;
  }
  createBiquadFilter() {
    const filter = new FakeFilter();
    this.filters.push(filter);
    return filter;
  }
  createBufferSource() {
    const source = new FakeBufferSource();
    this.sources.push(source);
    return source;
  }
  createBuffer(channels: number, length: number, sampleRate: number) {
    const buffer = new FakeBuffer(channels, length, sampleRate);
    this.buffers.push(buffer);
    return buffer;
  }
  resume() {
    this.state = 'running';
    return Promise.resolve();
  }
  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
}

function setup() {
  const contexts: FakeAudioContext[] = [];
  const engine = new MusicEngine({
    createContext: () => {
      const ctx = new FakeAudioContext();
      contexts.push(ctx);
      return ctx as unknown as AudioContext;
    },
  });
  return { engine, contexts };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('brown noise generator', () => {
  it('matches the original worklet constants and stays within the soft limit', () => {
    expect(BROWN_NOISE_LEAK_HZ).toBe(30);
    expect(BROWN_NOISE_DRIVE).toBe(0.023);
    expect(BROWN_NOISE_LIMIT_KNEE).toBe(0.7);
    expect(softLimit(0.5)).toBe(0.5);
    expect(softLimit(2)).toBeGreaterThan(0.7);
    expect(softLimit(2)).toBeLessThan(1);
    expect(softLimit(-2)).toBeLessThan(-0.7);
    expect(softLimit(-2)).toBeGreaterThan(-1);

    let seed = 42;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const data = generateBrownNoiseData({ sampleRate: 8_000, seconds: 0.5, random });
    expect(data.left).toHaveLength(4_000);
    expect(data.right).toHaveLength(4_000);
    expect(data.left.some((value) => value !== 0)).toBe(true);
    expect(data.left.every((value) => Math.abs(value) <= 1)).toBe(true);
    expect(data.right.every((value) => Math.abs(value) <= 1)).toBe(true);
    expect(Array.from(data.left)).not.toEqual(Array.from(data.right));
  });
});

describe('MusicEngine', () => {
  it('defaults to 30 percent volume and creates the audio context lazily', () => {
    const { engine, contexts } = setup();
    expect(engine.getState()).toEqual({ station: null, track: null, playing: false, volume: 30 });
    expect(contexts).toHaveLength(0);
    engine.setState({ station: 'lofi', playing: false });
    expect(contexts).toHaveLength(0);
    engine.setState({ playing: true });
    expect(contexts).toHaveLength(1);
    const ctx = contexts[0]!;
    expect(ctx.gains[0]?.gain.value).toBeCloseTo(0.3);
    expect(ctx.gains[0]?.connections).toContain(ctx.destination);
  });

  it('ramps the master volume when volume changes', () => {
    const { engine, contexts } = setup();
    engine.setState({ station: 'ambient', playing: true });
    const ctx = contexts[0]!;
    const master = ctx.gains[0]!;
    engine.setVolume(55);
    expect(master.gain.value).toBeCloseTo(0.55);
    expect(master.gain.calls.some((call) => call.method === 'linearRampToValueAtTime' && call.value === 0.55)).toBe(true);
    engine.setVolume(500);
    expect(engine.getState().volume).toBe(100);
  });

  it('starts and stops every station, including the brown noise chain', () => {
    vi.useFakeTimers();
    for (const station of MUSIC_STATION_IDS) {
      const { engine, contexts } = setup();
      const track = musicStation(station).tracks[0]!;
      engine.setState({ station, track: track.id, playing: true });
      const ctx = contexts[0]!;
      expect(ctx.gains.length).toBeGreaterThan(0);
      vi.advanceTimersByTime(2_000);
      engine.setState({ playing: false });
      expect(vi.getTimerCount()).toBe(0);
      engine.dispose();
      expect(ctx.state).toBe('closed');
    }
  });

  it('builds the brown noise chain with the original filter and gain ramp', () => {
    const { engine, contexts } = setup();
    engine.setState({ station: 'deep-focus', playing: true });
    const ctx = contexts[0]!;
    const filters = ctx.filters;
    expect(filters.some((filter) => filter.type === 'highpass' && filter.frequency.value === 20)).toBe(true);
    expect(filters.some((filter) => filter.type === 'lowpass' && filter.frequency.value === 1000)).toBe(true);
    const ramp = ctx.gains.some((gain) =>
      gain.gain.calls.some((call) => call.method === 'linearRampToValueAtTime' && call.value === 1 && call.time === 2),
    );
    expect(ramp).toBe(true);
    const buffer = ctx.buffers.find((item) => item.numberOfChannels === 2);
    expect(buffer).toBeTruthy();
    expect(buffer?.length).toBe(4 * 44_100);
  });

  it('switches stations by stopping the previous handle and starting the new one', () => {
    vi.useFakeTimers();
    const { engine, contexts } = setup();
    engine.setState({ station: 'lofi', playing: true });
    const ctx = contexts[0]!;
    const firstSourceCount = ctx.sources.length;
    const firstOscillatorCount = ctx.oscillators.length;
    expect(firstSourceCount).toBeGreaterThan(0);
    engine.setState({ station: 'electronic' });
    expect(ctx.sources[0]?.stopped).toBe(true);
    expect(ctx.oscillators.length).toBeGreaterThan(firstOscillatorCount);
    engine.setState({ station: null });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retries creating the audio context after a failure', () => {
    let attempts = 0;
    const engine = new MusicEngine({
      createContext: () => {
        attempts += 1;
        if (attempts === 1) throw new Error('AudioContext blocked');
        return new FakeAudioContext() as unknown as AudioContext;
      },
    });
    expect(() => engine.setState({ station: 'lofi', playing: true })).not.toThrow();
    expect(attempts).toBe(1);
    expect(engine.playChime('chime', 'focus-end')).toBe(true);
    expect(attempts).toBe(2);
  });

  it('plays chimes for every style and phase, and skips off', () => {
    const { engine, contexts } = setup();
    expect(engine.playChime('off', 'focus-end')).toBe(false);
    expect(contexts).toHaveLength(0);
    for (const style of CHIME_STYLES) {
      for (const phase of ['focus-end', 'break-end'] as const) {
        const played = engine.playChime(style.id, phase);
        if (style.id === 'off') {
          expect(played).toBe(false);
        } else {
          expect(played).toBe(true);
          expect(contexts).toHaveLength(1);
          const ctx = contexts[0]!;
          expect(ctx.oscillators.length + ctx.sources.length).toBeGreaterThan(0);
        }
      }
    }
  });
});
