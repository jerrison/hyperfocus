import {
  chimeForPhase,
  clampMusicVolume,
  DEFAULT_MUSIC_VOLUME,
  type ChimePhase,
  type ChimeStyle,
  type MusicStationId,
} from '@superfocus/core';
import { playChime } from './chimes';
import { createStationHandle, resolveStationTrack, type StationHandle } from './stations';

export interface MusicEngineState {
  station: MusicStationId | null;
  track: string | null;
  playing: boolean;
  volume: number;
}

export interface MusicEngineOptions {
  createContext?: () => AudioContext | null;
  volume?: number;
}

const VOLUME_RAMP_SECONDS = 0.3;

function defaultCreateContext(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null;
  return new AudioContext();
}

export class MusicEngine {
  readonly #createContext: () => AudioContext | null;
  #ctx: AudioContext | null = null;
  #master: GainNode | null = null;
  #handle: StationHandle | null = null;
  #station: MusicStationId | null = null;
  #track: string | null = null;
  #playing = false;
  #volume: number;

  constructor(options: MusicEngineOptions = {}) {
    this.#createContext = options.createContext ?? defaultCreateContext;
    this.#volume = clampMusicVolume(options.volume ?? DEFAULT_MUSIC_VOLUME);
  }

  getState(): MusicEngineState {
    return { station: this.#station, track: this.#track, playing: this.#playing, volume: this.#volume };
  }

  setState(next: Partial<MusicEngineState>): void {
    if (next.volume !== undefined) this.#volume = clampMusicVolume(next.volume);
    const station = next.station !== undefined ? next.station : this.#station;
    const track = next.track !== undefined ? next.track : this.#track;
    const playing = next.playing !== undefined ? next.playing : this.#playing;
    const changed = station !== this.#station || track !== this.#track || playing !== this.#playing;
    this.#station = station;
    this.#track = track;
    this.#playing = playing;
    if (this.#master) this.#rampVolume();
    if (changed) this.#apply();
  }

  setVolume(volume: number): void {
    this.#volume = clampMusicVolume(volume);
    if (this.#master) this.#rampVolume();
  }

  playChime(style: ChimeStyle, phase: ChimePhase): boolean {
    const chime = chimeForPhase(style, phase);
    if (!chime) return false;
    const ctx = this.#ensureContext();
    if (!ctx) return false;
    playChime(ctx, ctx.destination, chime.style, chime.phase);
    return true;
  }

  dispose(): void {
    this.#stopHandle();
    this.#master?.disconnect();
    this.#master = null;
    const ctx = this.#ctx;
    this.#ctx = null;
    if (ctx) void ctx.close().catch(() => undefined);
  }

  #ensureContext(): AudioContext | null {
    if (!this.#ctx) {
      try {
        this.#ctx = this.#createContext();
      } catch {
        this.#ctx = null;
      }
      if (!this.#ctx) return null;
      this.#master = this.#ctx.createGain();
      this.#master.gain.setValueAtTime(this.#volume / 100, this.#ctx.currentTime);
      this.#master.connect(this.#ctx.destination);
    }
    if (this.#ctx.state === 'suspended') {
      void this.#ctx.resume().catch(() => undefined);
    }
    return this.#ctx;
  }

  #rampVolume(): void {
    if (!this.#ctx || !this.#master) return;
    const now = this.#ctx.currentTime;
    const target = this.#volume / 100;
    this.#master.gain.cancelScheduledValues(now);
    this.#master.gain.setValueAtTime(this.#master.gain.value, now);
    this.#master.gain.linearRampToValueAtTime(target, now + VOLUME_RAMP_SECONDS);
  }

  #stopHandle(): void {
    if (!this.#handle) return;
    try {
      this.#handle.stop();
    } catch {
      // ignore stop errors from already stopped nodes
    }
    this.#handle = null;
  }

  #apply(): void {
    this.#stopHandle();
    if (!this.#playing || !this.#station) return;
    const ctx = this.#ensureContext();
    const master = this.#master;
    if (!ctx || !master) return;
    const track = resolveStationTrack(this.#station, this.#track);
    this.#handle = createStationHandle({ ctx, destination: master, station: this.#station, track });
    this.#handle.start();
  }
}
