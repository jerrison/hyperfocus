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
        let (stream, handle) = rodio::OutputStream::try_default()
            .map_err(|error| format!("Couldn't open audio playback: {error}"))?;
        let sink = rodio::Sink::try_new(&handle)
            .map_err(|error| format!("Couldn't open audio playback: {error}"))?;
        sink.append(decode_voice_note_pcm(bytes, &attachment.mime_type)?);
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

fn decode_voice_note_pcm(bytes: Vec<u8>, mime_type: &str) -> std::result::Result<rodio::buffer::SamplesBuffer<f32>, String> {
    use symphonia::core::codecs::audio::AudioDecoderOptions;
    use symphonia::core::codecs::registry::CodecRegistry;
    use symphonia::core::common::Tier;
    use symphonia::core::errors::Error;
    use symphonia::core::formats::probe::Hint;
    use symphonia::core::formats::{FormatOptions, TrackType};
    use symphonia::core::io::MediaSourceStream;
    use symphonia::core::meta::MetadataOptions;

    let mut codecs = CodecRegistry::new();
    symphonia::default::register_enabled_codecs(&mut codecs);
    codecs.register_audio_decoder_at_tier::<symphonia_opus::OpusDecoder>(Tier::Fallback);
    let source = MediaSourceStream::new(Box::new(Cursor::new(bytes)), Default::default());
    let mut hint = Hint::new();
    hint.with_extension(match mime_type {
        "audio/wav" => "wav",
        "audio/mpeg" => "mp3",
        "audio/mp4" => "m4a",
        "audio/ogg" => "ogg",
        "audio/webm" => "webm",
        _ => return Err("That voice note format is not supported.".to_string()),
    });
    let mut format = symphonia::default::get_probe()
        .probe(&hint, source, FormatOptions::default(), MetadataOptions::default())
        .map_err(|error| format!("Couldn't read that voice note: {error}"))?;
    let track = format
        .default_track(TrackType::Audio)
        .ok_or_else(|| "That voice note has no audio track.".to_string())?;
    let track_id = track.id;
    let mut params = track
        .codec_params
        .as_ref()
        .and_then(|params| params.audio())
        .ok_or_else(|| "That voice note has no audio format.".to_string())?
        .clone();
    if params.codec == symphonia::core::codecs::audio::well_known::CODEC_ID_OPUS
        || params.sample_rate.is_none()
    {
        params.with_sample_rate(48_000);
    }
    let mut decoder = codecs
        .make_audio_decoder(&params, &AudioDecoderOptions::default())
        .map_err(|error| format!("Couldn't decode that voice note: {error}"))?;
    let mut samples = Vec::new();
    let mut rate = 0;
    let mut channels = 0;
    while let Some(packet) = format
        .next_packet()
        .map_err(|error| format!("Couldn't read that voice note: {error}"))?
    {
        if packet.track_id != track_id {
            continue;
        }
        match decoder.decode(&packet) {
            Ok(decoded) => {
                rate = decoded.spec().rate();
                channels = decoded.num_planes();
                let mut packet_samples: Vec<f32> = Vec::new();
                decoded.copy_to_vec_interleaved(&mut packet_samples);
                samples.extend(packet_samples);
            }
            Err(Error::DecodeError(_)) => continue,
            Err(error) => return Err(format!("Couldn't decode that voice note: {error}")),
        }
    }
    if samples.is_empty() || rate == 0 || channels == 0 {
        return Err("That voice note has no decodable audio.".to_string());
    }
    Ok(rodio::buffer::SamplesBuffer::new(channels as u16, rate, samples))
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
    if channels == 0 || sample_rate == 0 {
        return Err("The microphone reported an invalid audio format.".to_string());
    }
    const TARGET_RATE: u32 = 8_000;
    let source_frames = samples.len() / channels as usize;
    let output_frames = (source_frames as u64 * TARGET_RATE as u64 / sample_rate as u64) as usize;
    let mut mono = Vec::with_capacity(output_frames);
    for output_index in 0..output_frames {
        let start = output_index * sample_rate as usize / TARGET_RATE as usize;
        let end = (((output_index + 1) * sample_rate as usize / TARGET_RATE as usize).max(start + 1)).min(source_frames);
        let mut sum = 0.0;
        let mut count = 0;
        for frame in start..end {
            for channel in 0..channels as usize {
                sum += samples[frame * channels as usize + channel];
                count += 1;
            }
        }
        mono.push(if count == 0 { 0.0 } else { sum / count as f32 });
    }
    // Eight-bit mono voice PCM keeps the two-minute limit below the shared 1.5 MB data-URL cap.
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: TARGET_RATE,
        bits_per_sample: 8,
        sample_format: hound::SampleFormat::Int,
    };
    let mut cursor = Cursor::new(Vec::new());
    {
        let mut writer = hound::WavWriter::new(&mut cursor, spec).map_err(|error| error.to_string())?;
        for sample in mono {
            let pcm = (sample.clamp(-1.0, 1.0) * 127.0).round() as i8;
            writer.write_sample(pcm).map_err(|error| error.to_string())?;
        }
        writer.finalize().map_err(|error| error.to_string())?;
    }
    Ok(cursor.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use rodio::Source as _;

    #[test]
    fn gtd_330_accepted_voice_note_formats_decode_for_playback() {
        for (fixture, mime_type) in [
            ("voice-note.webm", "audio/webm"),
            ("voice-note.mp3", "audio/mpeg"),
            ("voice-note.m4a", "audio/mp4"),
            ("voice-note.ogg", "audio/ogg"),
        ] {
            let bytes = std::fs::read(
                std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("tests/fixtures")
                    .join(fixture),
            )
            .unwrap();
            let decoded = decode_voice_note_pcm(bytes, mime_type)
                .unwrap_or_else(|error| panic!("{fixture} did not decode: {error}"));
            assert_eq!(decoded.channels(), 1, "{fixture}");
            assert_eq!(decoded.sample_rate(), 48_000, "{fixture}");
            assert!(decoded.count() > 1_000, "{fixture}");
        }
    }

    #[test]
    fn gtd_330_two_minute_native_recording_fits_the_shared_attachment_limit() {
        let samples = vec![0.125; 120 * 48_000 * 2];
        let bytes = encode_wav(&samples, 2, 48_000).unwrap();
        let attachment = sf_ui::journal::voice_attachment_from_bytes(
            "voice-note.wav",
            &bytes,
            120_000,
            sf_core::Timestamp::new("2026-12-29T18:00:00.000Z").unwrap(),
        )
        .expect("the maximum-duration recording must remain attachable");
        assert_eq!(attachment.duration_ms, Some(120_000));
        let decoded = decode_voice_note(&attachment.data_url).unwrap();
        let mut reader = hound::WavReader::new(Cursor::new(decoded.clone())).unwrap();
        assert_eq!(reader.spec().channels, 1);
        assert_eq!(reader.spec().sample_rate, 8_000);
        assert_eq!(reader.spec().bits_per_sample, 8);
        assert_eq!(reader.samples::<i8>().count(), 960_000);
        let decoded = decode_voice_note_pcm(decoded, "audio/wav").expect("the saved voice note must remain playable");
        assert_eq!(decoded.count(), 960_000);
    }

    #[test]
    fn gtd_330_voice_notes_are_encoded_as_local_wav_files() {
        let bytes = encode_wav(&vec![0.25; 4_800], 1, 48_000).unwrap();
        assert!(bytes.starts_with(b"RIFF"));
        let data_url = format!(
            "data:audio/wav;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(&bytes)
        );
        assert_eq!(decode_voice_note(&data_url).unwrap(), bytes);
        let mut reader = hound::WavReader::new(Cursor::new(bytes)).unwrap();
        assert_eq!(reader.spec().channels, 1);
        assert_eq!(reader.spec().sample_rate, 8_000);
        assert_eq!(reader.samples::<i8>().collect::<Vec<_>>().len(), 800);
    }
}
