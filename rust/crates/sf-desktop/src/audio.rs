//! Rodio playback for the generative music stations and pomodoro chimes.

use rodio::{OutputStream, OutputStreamHandle, Sink, Source};
use sf_core::{ChimePhase, ChimeStyle, Synth, SAMPLE_RATE};
use sf_ui::audio::{AudioBackend, MusicOutput};
use std::time::Duration;

pub struct SynthSource(Synth);

impl SynthSource {
    pub fn new(synth: Synth) -> Self {
        Self(synth)
    }
}

impl Iterator for SynthSource {
    type Item = f32;

    fn next(&mut self) -> Option<f32> {
        self.0.next()
    }
}

impl Source for SynthSource {
    fn current_frame_len(&self) -> Option<usize> {
        None
    }

    fn channels(&self) -> u16 {
        2
    }

    fn sample_rate(&self) -> u32 {
        SAMPLE_RATE
    }

    fn total_duration(&self) -> Option<Duration> {
        None
    }
}

#[derive(Default)]
pub struct RodioAudio {
    out: Option<(OutputStream, OutputStreamHandle)>,
    music_sink: Option<Sink>,
    current: Option<MusicOutput>,
    silent: bool,
}

impl RodioAudio {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn silent() -> Self {
        Self {
            silent: true,
            ..Default::default()
        }
    }

    fn handle(&mut self) -> Option<&OutputStreamHandle> {
        if self.silent {
            return None;
        }
        if self.out.is_none() {
            self.out = OutputStream::try_default().ok();
        }
        self.out.as_ref().map(|(_, handle)| handle)
    }

    fn stop_music(&mut self) {
        if let Some(sink) = self.music_sink.take() {
            sink.stop();
        }
    }
}

impl AudioBackend for RodioAudio {
    fn set_music(&mut self, output: &MusicOutput) {
        let station = if output.playing { output.station } else { None };
        let Some(station) = station else {
            self.stop_music();
            self.current = Some(output.clone());
            return;
        };
        let same_track = self.current.as_ref().is_some_and(|current| {
            current.station == output.station && current.track == output.track && current.playing
        });
        if same_track {
            if let Some(sink) = &self.music_sink {
                sink.set_volume(output.volume as f32 / 100.0);
            }
            self.current = Some(output.clone());
            return;
        }
        self.stop_music();
        let volume = output.volume as f32 / 100.0;
        let track = output.track.clone();
        let sink = self
            .handle()
            .and_then(|handle| Sink::try_new(handle).ok());
        if let Some(sink) = sink {
            sink.set_volume(volume);
            sink.append(SynthSource::new(Synth::new(station, track.as_deref())));
            sink.play();
            self.music_sink = Some(sink);
        }
        self.current = Some(output.clone());
    }

    fn play_chime(&mut self, style: ChimeStyle, phase: ChimePhase) {
        let samples = sf_core::chime_samples(style, phase);
        if samples.is_empty() {
            return;
        }
        if let Some(handle) = self.handle() {
            let buffer = rodio::buffer::SamplesBuffer::new(1, SAMPLE_RATE, samples);
            let _ = handle.play_raw(buffer);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sf_core::MusicStationId;

    #[test]
    fn synth_source_is_stereo_at_44k_and_audible() {
        let mut source = SynthSource::new(Synth::new(MusicStationId::DeepFocus, None));
        assert_eq!(source.channels(), 2);
        assert_eq!(source.sample_rate(), SAMPLE_RATE);
        assert!(source.total_duration().is_none());
        let samples: Vec<f32> = source.by_ref().skip(SAMPLE_RATE as usize).take(4096).collect();
        assert_eq!(samples.len(), 4096);
        assert!(samples.iter().any(|sample| sample.abs() > 0.001));
        assert!(samples.iter().all(|sample| sample.abs() <= 1.0));
    }

    #[test]
    fn silent_backend_does_not_touch_the_audio_device() {
        let mut audio = RodioAudio::silent();
        audio.set_music(&MusicOutput {
            station: Some(MusicStationId::Lofi),
            track: Some("dusty".into()),
            playing: true,
            volume: 40,
        });
        audio.play_chime(ChimeStyle::Bowl, ChimePhase::FocusEnd);
        assert!(audio.out.is_none());
    }
}
