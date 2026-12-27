import { Pause, Play, Volume2 } from 'lucide-react';
import {
  CHIME_STYLES,
  MUSIC_STATIONS,
  defaultTrackForStation,
  musicStation,
  resolveTrack,
  type ChimeStyle,
} from '@superfocus/core';
import { useFocusSettings } from '../../data/queries';
import { useFocus } from '../../focus/FocusContext';
import { cn } from '../../lib/cn';

export function MusicControls() {
  const { snapshot, command } = useFocus();
  const settings = useFocusSettings().data;
  const music = snapshot.music;
  const station = music.station ? musicStation(music.station) : null;
  const track = station ? resolveTrack(station.id, music.track) : null;
  const chimeStyle = settings?.chimeStyle ?? 'chime';

  return (
    <section
      aria-label="Music"
      data-testid="music-controls"
      data-station={music.station ?? 'off'}
      data-playing={music.isPlaying ? 'true' : 'false'}
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-body font-semibold text-foreground">Music</h2>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label={music.isPlaying ? 'Mute music' : 'Play music'}
            disabled={!music.station}
            onClick={() => void command({ type: 'toggleMusic' })}
            className="inline-flex size-8 items-center justify-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-hover disabled:opacity-50"
          >
            {music.isPlaying ? (
              <Pause className="size-3.5" aria-hidden="true" />
            ) : (
              <Play className="size-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Music stations">
        {MUSIC_STATIONS.map((item) => {
          const active = music.station === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() =>
                void command({
                  type: 'selectStation',
                  station: item.id,
                  track: defaultTrackForStation(item.id).id,
                })
              }
              className={cn(
                'flex flex-col items-start gap-0.5 rounded-lg border px-2.5 py-2 text-left transition-colors',
                active
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'border-border bg-card text-foreground hover:bg-hover',
              )}
            >
              <span className="text-caption font-medium">{item.label}</span>
              <span className="line-clamp-2 text-[11px] leading-tight text-muted-foreground">{item.description}</span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-pressed={music.station === null}
          onClick={() => void command({ type: 'selectStation', station: null, track: null })}
          className={cn(
            'inline-flex h-7 items-center rounded-lg border px-2.5 text-caption transition-colors',
            music.station === null
              ? 'border-border-strong bg-secondary text-foreground'
              : 'border-border bg-card text-foreground hover:bg-hover',
          )}
        >
          Turn off
        </button>
        {station && station.tracks.length > 1 ? (
          <select
            aria-label="Track"
            value={track?.id ?? station.tracks[0]?.id}
            onChange={(event) => void command({ type: 'selectTrack', track: event.target.value })}
            className="h-7 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-caption text-foreground outline-none focus-visible:border-focus"
          >
            {station.tracks.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        ) : (
          <span className="min-w-0 flex-1 truncate text-caption text-muted-foreground">
            {station ? (track?.label ?? station.label) : 'No station selected'}
          </span>
        )}
      </div>

      <label className="flex items-center gap-2 text-caption text-muted-foreground">
        <Volume2 className="size-4 shrink-0" aria-hidden="true" />
        <input
          type="range"
          aria-label="Music volume"
          min={0}
          max={100}
          value={music.volume}
          onChange={(event) => void command({ type: 'setMusicVolume', volume: Number(event.target.value) })}
          className="min-w-0 flex-1 accent-primary"
        />
        <span className="w-8 shrink-0 text-right tabular-nums text-foreground">{music.volume}</span>
      </label>

      <label className="flex items-center justify-between gap-2 text-caption text-muted-foreground">
        <span>Chime</span>
        <select
          aria-label="Chime style"
          value={chimeStyle}
          onChange={(event) => void command({ type: 'setChimeStyle', style: event.target.value as ChimeStyle })}
          className="h-7 rounded-lg border border-border bg-card px-2 text-caption text-foreground outline-none focus-visible:border-focus"
        >
          {CHIME_STYLES.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}
