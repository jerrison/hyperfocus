import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { useFocus } from '../focus/FocusContext';
import { MusicEngine } from './musicEngine';

const MusicEngineContext = createContext<MusicEngine | null>(null);

export function useMusicEngine(): MusicEngine | null {
  return useContext(MusicEngineContext);
}

export function MusicProvider({ children }: { children: ReactNode }) {
  const { snapshot, subscribeChime, bridge } = useFocus();
  const engineRef = useRef<MusicEngine | null>(null);
  const musicRef = useRef(snapshot.music);
  musicRef.current = snapshot.music;

  useEffect(() => {
    const engine = new MusicEngine();
    engineRef.current = engine;
    engine.setState({
      station: musicRef.current.station,
      track: musicRef.current.track,
      playing: musicRef.current.isPlaying,
      volume: musicRef.current.volume,
    });
    const unsubscribeChime = subscribeChime((chime) => {
      engine.playChime(chime.style, chime.phase);
    });
    const unsubscribeBridge = bridge?.onChime?.((chime) => {
      engine.playChime(chime.style, chime.phase);
    });
    return () => {
      unsubscribeChime();
      unsubscribeBridge?.();
      engine.dispose();
      if (engineRef.current === engine) engineRef.current = null;
    };
  }, [bridge, subscribeChime]);

  useEffect(() => {
    engineRef.current?.setState({
      station: snapshot.music.station,
      track: snapshot.music.track,
      playing: snapshot.music.isPlaying,
      volume: snapshot.music.volume,
    });
  }, [snapshot.music.station, snapshot.music.track, snapshot.music.isPlaying, snapshot.music.volume]);

  return <MusicEngineContext.Provider value={engineRef.current}>{children}</MusicEngineContext.Provider>;
}
