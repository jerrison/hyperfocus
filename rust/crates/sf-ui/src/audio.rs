//! Audio output boundary: the UI keeps music/chime state and forwards changes
//! to a backend. `sf-desktop` plays them through rodio; tests use a recorder.

use sf_core::{ChimePhase, ChimeStyle, MusicSettings, MusicStationId, DEFAULT_MUSIC_VOLUME};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MusicOutput {
    pub station: Option<MusicStationId>,
    pub track: Option<String>,
    pub playing: bool,
    pub volume: u32,
}

impl Default for MusicOutput {
    fn default() -> Self {
        Self {
            station: None,
            track: None,
            playing: false,
            volume: DEFAULT_MUSIC_VOLUME,
        }
    }
}

impl MusicOutput {
    pub fn from_settings(settings: &MusicSettings) -> Self {
        Self {
            station: settings.station,
            track: settings.track.clone(),
            playing: settings.playing && settings.station.is_some(),
            volume: settings.volume,
        }
    }
}

pub trait AudioBackend {
    fn set_music(&mut self, output: &MusicOutput);
    fn play_chime(&mut self, style: ChimeStyle, phase: ChimePhase);
}

#[derive(Default)]
pub struct NullAudio;

impl AudioBackend for NullAudio {
    fn set_music(&mut self, _output: &MusicOutput) {}
    fn play_chime(&mut self, _style: ChimeStyle, _phase: ChimePhase) {}
}

pub struct AudioEngine {
    backend: Box<dyn AudioBackend>,
    applied: Option<MusicOutput>,
}

impl Default for AudioEngine {
    fn default() -> Self {
        Self {
            backend: Box::new(NullAudio),
            applied: None,
        }
    }
}

impl AudioEngine {
    pub fn with_backend(backend: Box<dyn AudioBackend>) -> Self {
        Self {
            backend,
            applied: None,
        }
    }

    pub fn set_backend(&mut self, backend: Box<dyn AudioBackend>) {
        self.backend = backend;
        self.applied = None;
    }

    pub fn applied(&self) -> Option<&MusicOutput> {
        self.applied.as_ref()
    }

    pub fn sync_music(&mut self, settings: &MusicSettings) {
        let desired = MusicOutput::from_settings(settings);
        if self.applied.as_ref() == Some(&desired) {
            return;
        }
        self.backend.set_music(&desired);
        self.applied = Some(desired);
    }

    pub fn play_chime(&mut self, style: ChimeStyle, phase: ChimePhase) {
        if sf_core::chime_for_phase(style, phase).is_none() {
            return;
        }
        self.backend.play_chime(style, phase);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[derive(Default)]
    struct Recorder {
        music: Vec<MusicOutput>,
        chimes: Vec<(ChimeStyle, ChimePhase)>,
    }

    struct Recording(Arc<Mutex<Recorder>>);

    impl AudioBackend for Recording {
        fn set_music(&mut self, output: &MusicOutput) {
            self.0.lock().unwrap().music.push(output.clone());
        }
        fn play_chime(&mut self, style: ChimeStyle, phase: ChimePhase) {
            self.0.lock().unwrap().chimes.push((style, phase));
        }
    }

    #[test]
    fn syncs_music_only_when_the_output_changes() {
        let log = Arc::new(Mutex::new(Recorder::default()));
        let mut engine = AudioEngine::with_backend(Box::new(Recording(log.clone())));
        let mut settings = MusicSettings::default();
        engine.sync_music(&settings);
        engine.sync_music(&settings);
        assert_eq!(log.lock().unwrap().music.len(), 1);
        assert_eq!(log.lock().unwrap().music[0], MusicOutput::default());

        settings.station = Some(MusicStationId::Lofi);
        settings.track = Some("dusty".into());
        settings.playing = true;
        settings.volume = 55;
        engine.sync_music(&settings);
        engine.sync_music(&settings);
        let recorded = log.lock().unwrap().music.clone();
        assert_eq!(recorded.len(), 2);
        assert_eq!(recorded[1].station, Some(MusicStationId::Lofi));
        assert!(recorded[1].playing);
        assert_eq!(recorded[1].volume, 55);

        settings.playing = false;
        engine.sync_music(&settings);
        assert!(!log.lock().unwrap().music[2].playing);
    }

    #[test]
    fn chimes_respect_the_off_style() {
        let log = Arc::new(Mutex::new(Recorder::default()));
        let mut engine = AudioEngine::with_backend(Box::new(Recording(log.clone())));
        engine.play_chime(ChimeStyle::Off, ChimePhase::FocusEnd);
        assert!(log.lock().unwrap().chimes.is_empty());
        engine.play_chime(ChimeStyle::Bowl, ChimePhase::BreakEnd);
        assert_eq!(log.lock().unwrap().chimes, vec![(ChimeStyle::Bowl, ChimePhase::BreakEnd)]);
    }
}
