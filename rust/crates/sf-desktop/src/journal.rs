//! Native journal file pickers, export and local microphone recording.

use base64::Engine;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use sf_core::{JournalAttachment, JournalImportFile};
use sf_ui::journal::JournalHost;
use std::io::Cursor;
use std::sync::{Arc, Mutex};
use std::time::Instant;

#[derive(Default)]
pub struct NativeJournalHost {
    recording: Option<ActiveRecording>,
    playback: Option<(rodio::OutputStream, rodio::Sink)>,
}

struct ActiveRecording {
    stream: cpal::Stream,
    samples: Arc<Mutex<Vec<f32>>>,
    channels: u16,
    sample_rate: u32,
    started: Instant,
}

impl NativeJournalHost {
    pub fn new() -> Self {
        Self::default()
    }

    fn read_files(paths: Vec<std::path::PathBuf>) -> Vec<JournalImportFile> {
        paths
            .into_iter()
            .filter_map(|path| {
                let name = path.file_name()?.to_string_lossy().to_string();
                std::fs::read(path).ok().map(|bytes| JournalImportFile { name, bytes })
            })
            .collect()
    }

    fn stop(&mut self) -> std::result::Result<Option<(JournalImportFile, u64)>, String> {
        let Some(active) = self.recording.take() else { return Ok(None); };
        active.stream.pause().map_err(|error| error.to_string())?;
        let duration = active.started.elapsed().as_millis() as u64;
        let samples = active.samples.lock().map_err(|_| "Couldn't read the recording.".to_string())?.clone();
        if samples.is_empty() {
            return Ok(None);
        }
        let bytes = encode_wav(&samples, active.channels, active.sample_rate)?;
        Ok(Some((
            JournalImportFile {
                name: "voice-note.wav".to_string(),
                bytes,
            },
            duration,
        )))
    }
}

impl JournalHost for NativeJournalHost {
    fn choose_import_files(&mut self) -> Vec<JournalImportFile> {
        let paths = rfd::FileDialog::new()
            .add_filter(
                "Journal exports",
                &["zip", "bear2bk", "json", "enex", "csv", "md", "markdown", "txt", "html", "htm"],
            )
            .pick_files()
            .unwrap_or_default();
        Self::read_files(paths)
    }

    fn choose_photo_files(&mut self) -> Vec<JournalImportFile> {
        let paths = rfd::FileDialog::new()
            .add_filter("Photos", &["jpg", "jpeg", "png", "webp", "gif"])
            .pick_files()
            .unwrap_or_default();
        Self::read_files(paths)
    }

    fn choose_voice_file(&mut self) -> Option<JournalImportFile> {
        let path = rfd::FileDialog::new()
            .add_filter("Audio", &["wav", "mp3", "m4a", "webm", "ogg"])
            .pick_file()?;
        Self::read_files(vec![path]).into_iter().next()
    }

    fn save_journal_export(&mut self, file_name: &str, contents: &str) -> Option<String> {
        let path = rfd::FileDialog::new().set_file_name(file_name).save_file()?;
        std::fs::write(&path, contents).ok()?;
        Some(path.display().to_string())
    }

    fn start_voice_recording(&mut self) -> std::result::Result<(), String> {
        if self.recording.is_some() {
            return Ok(());
        }
        let host = cpal::default_host();
        let device = host
            .default_input_device()
            .ok_or_else(|| "No microphone is available.".to_string())?;
        let config = device
            .default_input_config()
            .map_err(|error| format!("Couldn't open the microphone: {error}"))?;
        let channels = config.channels();
        let sample_rate = config.sample_rate().0;
        let samples = Arc::new(Mutex::new(Vec::new()));
        let stream = match config.sample_format() {
            cpal::SampleFormat::F32 => build_input_stream::<f32>(&device, &config.into(), samples.clone()),
            cpal::SampleFormat::I16 => build_input_stream::<i16>(&device, &config.into(), samples.clone()),
            cpal::SampleFormat::U16 => build_input_stream::<u16>(&device, &config.into(), samples.clone()),
            format => Err(format!("The microphone's {format} format is not supported.")),
        }?;
        stream.play().map_err(|error| format!("Couldn't start recording: {error}"))?;
        self.recording = Some(ActiveRecording {
            stream,
            samples,
            channels,
            sample_rate,
            started: Instant::now(),
        });
        Ok(())
    }

    fn stop_voice_recording(&mut self) -> std::result::Result<Option<(JournalImportFile, u64)>, String> {
        self.stop()
    }

    fn play_voice_note(&mut self, attachment: &JournalAttachment) -> std::result::Result<(), String> {
        let bytes = decode_voice_note(&attachment.data_url)?;
        let decoder = rodio::Decoder::new(Cursor::new(bytes))
            .map_err(|error| format!("Couldn't play that voice note: {error}"))?;
        let (stream, handle) = rodio::OutputStream::try_default()
            .map_err(|error| format!("Couldn't open audio playback: {error}"))?;
        let sink = rodio::Sink::try_new(&handle)
            .map_err(|error| format!("Couldn't open audio playback: {error}"))?;
        sink.append(decoder);
        sink.play();
        if let Some((_, previous)) = self.playback.replace((stream, sink)) {
            previous.stop();
        }
        Ok(())
    }
}

fn build_input_stream<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    samples: Arc<Mutex<Vec<f32>>>,
) -> std::result::Result<cpal::Stream, String>
where
    T: cpal::Sample + cpal::SizedSample,
    f32: cpal::FromSample<T>,
{
    let error = |_error| {};
    device
        .build_input_stream(
            config,
            move |data: &[T], _| {
                if let Ok(mut samples) = samples.lock() {
                    samples.extend(data.iter().map(|sample| sample.to_sample::<f32>()));
                }
            },
            error,
            None,
        )
        .map_err(|error| format!("Couldn't start recording: {error}"))
}

fn decode_voice_note(data_url: &str) -> std::result::Result<Vec<u8>, String> {
    let (_, encoded) = data_url
        .split_once(',')
        .ok_or_else(|| "That voice note has no audio data.".to_string())?;
    base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| "That voice note could not be decoded.".to_string())
}

fn encode_wav(samples: &[f32], channels: u16, sample_rate: u32) -> std::result::Result<Vec<u8>, String> {
    let spec = hound::WavSpec {
        channels,
        sample_rate,
        bits_per_sample: 32,
        sample_format: hound::SampleFormat::Float,
    };
    let mut cursor = Cursor::new(Vec::new());
    {
        let mut writer = hound::WavWriter::new(&mut cursor, spec).map_err(|error| error.to_string())?;
        for sample in samples {
            writer.write_sample(*sample).map_err(|error| error.to_string())?;
        }
        writer.finalize().map_err(|error| error.to_string())?;
    }
    Ok(cursor.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gtd_330_voice_notes_are_encoded_as_local_wav_files() {
        let bytes = encode_wav(&[0.0, 0.25, -0.25, 0.5], 1, 48_000).unwrap();
        assert!(bytes.starts_with(b"RIFF"));
        let data_url = format!(
            "data:audio/wav;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(&bytes)
        );
        assert_eq!(decode_voice_note(&data_url).unwrap(), bytes);
        let mut reader = hound::WavReader::new(Cursor::new(bytes)).unwrap();
        assert_eq!(reader.spec().channels, 1);
        assert_eq!(reader.spec().sample_rate, 48_000);
        assert_eq!(reader.samples::<f32>().collect::<Vec<_>>().len(), 4);
    }
}
