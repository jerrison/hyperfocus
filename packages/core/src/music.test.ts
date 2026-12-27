import { describe, expect, it } from 'vitest';
import {
  CHIME_STYLES,
  chimeForPhase,
  clampMusicVolume,
  DEFAULT_CHIME_STYLE,
  DEFAULT_MUSIC_VOLUME,
  defaultTrackForStation,
  MUSIC_STATIONS,
  MUSIC_STATION_IDS,
  musicStation,
  resolveTrack,
} from './music';

describe('music stations', () => {
  it('lists the six generative stations plus office and brown noise', () => {
    expect(MUSIC_STATION_IDS).toEqual([
      'lofi',
      'electronic',
      'synthwave',
      'cinematic',
      'ambient',
      'office',
      'deep-focus',
    ]);
    expect(MUSIC_STATIONS.map((station) => station.label)).toEqual([
      'Lo-fi beats',
      'Electronic',
      'Synthwave',
      'Cinematic',
      'Ambient',
      'Coworking space',
      'Brown noise',
    ]);
    expect(MUSIC_STATIONS.map((station) => station.description)).toEqual([
      'Warm, looping hip-hop instruments',
      'Driving synths and rhythms',
      'Retro arpeggios and warm analog pads',
      'Epic strings, horns, and pastoral interludes',
      'Evolving pads and sparse bells',
      'Muffled chatter and keyboard clicks',
      'Steady, low-frequency masking noise',
    ]);
  });

  it('keeps the original track names and tempos', () => {
    expect(musicStation('lofi').tracks.map((track) => [track.id, track.bpm])).toEqual([
      ['dusty', 75],
      ['jazzhop', 84],
      ['midnight', 66],
      ['sunday', 72],
    ]);
    expect(musicStation('electronic').tracks.map((track) => [track.id, track.bpm])).toEqual([
      ['pulse', 124],
      ['drift', 117],
      ['surge', 127],
      ['cascade', 122],
    ]);
    expect(musicStation('synthwave').tracks.map((track) => [track.id, track.bpm])).toEqual([
      ['sunset', 98],
      ['midnight-drive', 84],
      ['chrome', 108],
      ['outrun', 114],
    ]);
    expect(musicStation('cinematic').tracks.map((track) => [track.id, track.bpm, track.mood])).toEqual([
      ['fellowship', 100, 'epic'],
      ['shire', 66, 'pastoral'],
      ['riders', 112, 'epic'],
      ['glen', 60, 'pastoral'],
    ]);
    expect(musicStation('ambient').tracks.map((track) => track.id)).toEqual(['stratus', 'nimbus', 'aurora']);
    expect(musicStation('office').tracks.map((track) => track.id)).toEqual(['default']);
    expect(musicStation('deep-focus').tracks.map((track) => track.id)).toEqual(['brown']);
  });

  it('resolves tracks with a default fallback', () => {
    expect(defaultTrackForStation('lofi').id).toBe('dusty');
    expect(resolveTrack('lofi', 'midnight').id).toBe('midnight');
    expect(resolveTrack('lofi', 'missing').id).toBe('dusty');
    expect(resolveTrack('ambient', null).id).toBe('stratus');
  });

  it('defaults volume to 30 percent and clamps it', () => {
    expect(DEFAULT_MUSIC_VOLUME).toBe(30);
    expect(clampMusicVolume(30)).toBe(30);
    expect(clampMusicVolume(-10)).toBe(0);
    expect(clampMusicVolume(140)).toBe(100);
    expect(clampMusicVolume(Number.NaN)).toBe(30);
    expect(clampMusicVolume(42.6)).toBe(43);
  });
});

describe('pomodoro chimes', () => {
  it('lists the six chime styles plus off', () => {
    expect(CHIME_STYLES.map((style) => style.id)).toEqual([
      'off',
      'chime',
      'bowl',
      'wood',
      'kalimba',
      'glass',
      'digital',
    ]);
    expect(DEFAULT_CHIME_STYLE).toBe('chime');
  });

  it('returns null for off and the style and phase otherwise', () => {
    expect(chimeForPhase('off', 'focus-end')).toBeNull();
    expect(chimeForPhase('bowl', 'break-end')).toEqual({ style: 'bowl', phase: 'break-end' });
    expect(chimeForPhase('digital', 'focus-end')).toEqual({ style: 'digital', phase: 'focus-end' });
  });
});
