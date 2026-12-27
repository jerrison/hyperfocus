import type { ChimeStyle, MusicStationId } from './domain';

export const DEFAULT_MUSIC_VOLUME = 30;
export const DEFAULT_CHIME_STYLE: ChimeStyle = 'chime';

export interface MusicTrack {
  id: string;
  label: string;
  bpm: number | null;
  mood?: 'epic' | 'pastoral';
}

export interface MusicStation {
  id: MusicStationId;
  label: string;
  description: string;
  tracks: readonly MusicTrack[];
}

export const MUSIC_STATIONS: readonly MusicStation[] = [
  {
    id: 'lofi',
    label: 'Lo-fi beats',
    description: 'Warm, looping hip-hop instruments',
    tracks: [
      { id: 'dusty', label: 'Dusty', bpm: 75 },
      { id: 'jazzhop', label: 'Jazzhop', bpm: 84 },
      { id: 'midnight', label: 'Midnight', bpm: 66 },
      { id: 'sunday', label: 'Sunday', bpm: 72 },
    ],
  },
  {
    id: 'electronic',
    label: 'Electronic',
    description: 'Driving synths and rhythms',
    tracks: [
      { id: 'pulse', label: 'Pulse', bpm: 124 },
      { id: 'drift', label: 'Drift', bpm: 117 },
      { id: 'surge', label: 'Surge', bpm: 127 },
      { id: 'cascade', label: 'Cascade', bpm: 122 },
    ],
  },
  {
    id: 'synthwave',
    label: 'Synthwave',
    description: 'Retro arpeggios and warm analog pads',
    tracks: [
      { id: 'sunset', label: 'Sunset', bpm: 98 },
      { id: 'midnight-drive', label: 'Midnight Drive', bpm: 84 },
      { id: 'chrome', label: 'Chrome', bpm: 108 },
      { id: 'outrun', label: 'Outrun', bpm: 114 },
    ],
  },
  {
    id: 'cinematic',
    label: 'Cinematic',
    description: 'Epic strings, horns, and pastoral interludes',
    tracks: [
      { id: 'fellowship', label: 'Fellowship', bpm: 100, mood: 'epic' },
      { id: 'shire', label: 'Shire', bpm: 66, mood: 'pastoral' },
      { id: 'riders', label: 'Riders', bpm: 112, mood: 'epic' },
      { id: 'glen', label: 'Glen', bpm: 60, mood: 'pastoral' },
    ],
  },
  {
    id: 'ambient',
    label: 'Ambient',
    description: 'Evolving pads and sparse bells',
    tracks: [
      { id: 'stratus', label: 'Stratus', bpm: null },
      { id: 'nimbus', label: 'Nimbus', bpm: null },
      { id: 'aurora', label: 'Aurora', bpm: null },
    ],
  },
  {
    id: 'office',
    label: 'Coworking space',
    description: 'Muffled chatter and keyboard clicks',
    tracks: [{ id: 'default', label: 'Coworking space', bpm: null }],
  },
  {
    id: 'deep-focus',
    label: 'Brown noise',
    description: 'Steady, low-frequency masking noise',
    tracks: [{ id: 'brown', label: 'Brown noise', bpm: null }],
  },
];

export const MUSIC_STATION_IDS: readonly MusicStationId[] = MUSIC_STATIONS.map((station) => station.id);

export function musicStation(id: MusicStationId): MusicStation {
  const station = MUSIC_STATIONS.find((item) => item.id === id);
  if (!station) throw new Error(`Unknown music station: ${id}`);
  return station;
}

export function defaultTrackForStation(id: MusicStationId): MusicTrack {
  const station = musicStation(id);
  const first = station.tracks[0];
  if (!first) throw new Error(`Station ${id} has no tracks`);
  return first;
}

export function resolveTrack(id: MusicStationId, trackId: string | null | undefined): MusicTrack {
  const station = musicStation(id);
  return station.tracks.find((track) => track.id === trackId) ?? defaultTrackForStation(id);
}

export function clampMusicVolume(volume: number): number {
  if (!Number.isFinite(volume)) return DEFAULT_MUSIC_VOLUME;
  return Math.max(0, Math.min(100, Math.round(volume)));
}

export interface ChimeStyleOption {
  id: ChimeStyle;
  label: string;
}

export const CHIME_STYLES: readonly ChimeStyleOption[] = [
  { id: 'off', label: 'Off' },
  { id: 'chime', label: 'Chime' },
  { id: 'bowl', label: 'Bowl' },
  { id: 'wood', label: 'Wood' },
  { id: 'kalimba', label: 'Kalimba' },
  { id: 'glass', label: 'Glass' },
  { id: 'digital', label: 'Digital' },
];

export type ChimePhase = 'focus-end' | 'break-end';

export function chimeForPhase(style: ChimeStyle, phase: ChimePhase): { style: Exclude<ChimeStyle, 'off'>; phase: ChimePhase } | null {
  if (style === 'off') return null;
  return { style, phase };
}
