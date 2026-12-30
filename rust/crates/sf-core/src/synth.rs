//! On-the-fly synthesis for the generative music stations and pomodoro chimes.
//!
//! Pure sample generation (no audio device): `sf-desktop` plays these through
//! rodio. The station patterns follow the WebAudio stations in
//! `packages/ui/src/audio/stations.ts`; the chimes follow `chimes.ts`.

use crate::domain::{ChimeStyle, MusicStationId};
use crate::music::{chime_notes, default_track_for_station, resolve_track, ChimePhase};
use std::f32::consts::TAU;

pub const SAMPLE_RATE: u32 = 44_100;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Wave {
    Sine,
    Triangle,
    Saw,
    Square,
}

#[derive(Clone, Copy, Debug)]
struct Voice {
    wave: Wave,
    freq: f32,
    phase: f32,
    t: f32,
    dur: f32,
    attack: f32,
    release: f32,
    gain: f32,
}

impl Voice {
    fn new(wave: Wave, freq: f32, dur: f32, attack: f32, release: f32, gain: f32) -> Self {
        Self {
            wave,
            freq,
            phase: 0.0,
            t: 0.0,
            dur,
            attack: attack.max(0.001),
            release: release.max(0.001),
            gain,
        }
    }

    fn sample(&mut self, dt: f32) -> f32 {
        if self.t >= self.dur {
            return 0.0;
        }
        let p = self.phase;
        let raw = match self.wave {
            Wave::Sine => (p * TAU).sin(),
            Wave::Triangle => 1.0 - 4.0 * (p - 0.5).abs(),
            Wave::Saw => 2.0 * p - 1.0,
            Wave::Square => {
                if p < 0.5 {
                    1.0
                } else {
                    -1.0
                }
            }
        };
        let attack = (self.t / self.attack).min(1.0);
        let release = ((self.dur - self.t) / self.release).min(1.0);
        let env = attack * release;
        self.phase = (self.phase + self.freq * dt).fract();
        self.t += dt;
        raw * env * self.gain
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    Lofi,
    Electronic,
    Synthwave,
    Cinematic,
    Ambient,
    Office,
    DeepFocus,
}

const LOFI_CHORDS: [[[f32; 4]; 4]; 4] = [
    [
        [130.81, 164.81, 196.0, 246.94],
        [110.0, 130.81, 164.81, 196.0],
        [87.31, 110.0, 130.81, 164.81],
        [98.0, 123.47, 146.83, 174.61],
    ],
    [
        [146.83, 174.61, 220.0, 261.63],
        [98.0, 123.47, 146.83, 174.61],
        [130.81, 164.81, 196.0, 246.94],
        [110.0, 130.81, 164.81, 196.0],
    ],
    [
        [110.0, 130.81, 164.81, 196.0],
        [87.31, 110.0, 130.81, 164.81],
        [146.83, 174.61, 220.0, 261.63],
        [82.41, 98.0, 123.47, 146.83],
    ],
    [
        [87.31, 110.0, 130.81, 164.81],
        [130.81, 164.81, 196.0, 246.94],
        [146.83, 174.61, 220.0, 261.63],
        [98.0, 123.47, 146.83, 174.61],
    ],
];

const AMBIENT_PADS: [[[f32; 4]; 4]; 3] = [
    [
        [130.81, 196.0, 261.63, 311.13],
        [155.56, 233.08, 311.13, 392.0],
        [103.83, 155.56, 207.65, 261.63],
        [174.61, 261.63, 349.23, 415.3],
    ],
    [
        [130.81, 196.0, 233.08, 311.13],
        [103.83, 155.56, 196.0, 261.63],
        [87.31, 130.81, 174.61, 233.08],
        [98.0, 146.83, 196.0, 233.08],
    ],
    [
        [261.63, 392.0, 466.16, 587.33],
        [311.13, 392.0, 466.16, 622.25],
        [207.65, 311.13, 523.25, 783.99],
        [349.23, 440.0, 523.25, 698.46],
    ],
];
const AMBIENT_BELLS: [f32; 7] = [523.25, 622.25, 783.99, 880.0, 932.33, 1046.5, 1244.51];

fn soft_limit(x: f32) -> f32 {
    let m = x.abs();
    if m <= 0.7 {
        x
    } else {
        (0.7 + 0.3 * ((m - 0.7) / 0.3).tanh()) * x.signum()
    }
}

pub struct Synth {
    kind: Kind,
    root: f32,
    epic: bool,
    chords: [[f32; 4]; 4],
    pads: [[f32; 4]; 4],
    step_secs: f32,
    next_step: f32,
    step: u64,
    t: f32,
    n: u64,
    seed: u32,
    voices: Vec<Voice>,
    kick_t: f32,
    kick_dur: f32,
    kick_gain: f32,
    kick_phase: f32,
    hat_t: f32,
    hat_gain: f32,
    snare_t: f32,
    snare_gain: f32,
    snare_phase: f32,
    brown: [f32; 2],
    brown_lp: [f32; 2],
    brown_hp: [f32; 2],
    murmur: f32,
    clink: f32,
    held: Option<f32>,
}

impl Synth {
    pub fn new(station: MusicStationId, track_id: Option<&str>) -> Self {
        let track = resolve_track(station, track_id);
        let kind = match station {
            MusicStationId::Lofi => Kind::Lofi,
            MusicStationId::Electronic => Kind::Electronic,
            MusicStationId::Synthwave => Kind::Synthwave,
            MusicStationId::Cinematic => Kind::Cinematic,
            MusicStationId::Ambient => Kind::Ambient,
            MusicStationId::Office => Kind::Office,
            MusicStationId::DeepFocus => Kind::DeepFocus,
        };
        let bpm = track.bpm.unwrap_or(80) as f32;
        let root = match (station, track.id) {
            (MusicStationId::Electronic, "pulse") => 110.0,
            (MusicStationId::Electronic, "drift") => 130.81,
            (MusicStationId::Electronic, "surge") => 73.42,
            (MusicStationId::Electronic, "cascade") => 87.31,
            (MusicStationId::Synthwave, "sunset") => 110.0,
            (MusicStationId::Synthwave, "midnight-drive") => 87.31,
            (MusicStationId::Synthwave, "chrome") => 130.81,
            (MusicStationId::Synthwave, "outrun") => 82.41,
            (MusicStationId::Cinematic, "fellowship") => 98.0,
            (MusicStationId::Cinematic, "shire") => 130.81,
            (MusicStationId::Cinematic, "riders") => 110.0,
            (MusicStationId::Cinematic, "glen") => 146.83,
            (MusicStationId::Lofi, _) => 130.81,
            _ => 110.0,
        };
        let chords = match (station, track.id) {
            (MusicStationId::Lofi, "dusty") => LOFI_CHORDS[0],
            (MusicStationId::Lofi, "jazzhop") => LOFI_CHORDS[1],
            (MusicStationId::Lofi, "midnight") => LOFI_CHORDS[2],
            (MusicStationId::Lofi, "sunday") => LOFI_CHORDS[3],
            _ => LOFI_CHORDS[0],
        };
        let pads = match (station, track.id) {
            (MusicStationId::Ambient, "nimbus") => AMBIENT_PADS[1],
            (MusicStationId::Ambient, "aurora") => AMBIENT_PADS[2],
            _ => AMBIENT_PADS[0],
        };
        let step_secs = match kind {
            Kind::Lofi | Kind::Cinematic => 60.0 / bpm / 2.0,
            Kind::Electronic | Kind::Synthwave => 60.0 / bpm / 4.0,
            Kind::Ambient => 8.0,
            Kind::Office | Kind::DeepFocus => 8.0,
        };
        let seed = 0x9E37_79B9u32 ^ (station as u32).wrapping_mul(2654435761);
        Self {
            kind,
            root,
            epic: track.mood == Some("epic"),
            chords,
            pads,
            step_secs,
            next_step: 0.0,
            step: 0,
            t: 0.0,
            n: 0,
            seed: seed.max(1),
            voices: Vec::with_capacity(32),
            kick_t: 0.0,
            kick_dur: 0.0,
            kick_gain: 0.0,
            kick_phase: 0.0,
            hat_t: 0.0,
            hat_gain: 0.0,
            snare_t: 0.0,
            snare_gain: 0.0,
            snare_phase: 0.0,
            brown: [0.0; 2],
            brown_lp: [0.0; 2],
            brown_hp: [0.0; 2],
            murmur: 0.0,
            clink: 0.0,
            held: None,
        }
    }

    pub fn station_label(station: MusicStationId) -> &'static str {
        crate::music::music_station(station).label
    }

    pub fn default_for(station: MusicStationId) -> Self {
        Self::new(station, Some(default_track_for_station(station).id))
    }

    fn noise(&mut self) -> f32 {
        self.seed ^= self.seed << 13;
        self.seed ^= self.seed >> 17;
        self.seed ^= self.seed << 5;
        self.seed as f32 / u32::MAX as f32 * 2.0 - 1.0
    }

    fn spawn_kick(&mut self, gain: f32) {
        self.kick_t = 0.0;
        self.kick_dur = 0.24;
        self.kick_gain = gain;
        self.kick_phase = 0.0;
    }

    fn spawn_hat(&mut self, gain: f32) {
        self.hat_t = 0.0;
        self.hat_gain = gain;
    }

    fn spawn_snare(&mut self, gain: f32) {
        self.snare_t = 0.0;
        self.snare_gain = gain;
        self.snare_phase = 0.0;
    }

    fn spawn_step(&mut self) {
        let step = self.step;
        match self.kind {
            Kind::Lofi => {
                let pos = step % 8;
                let chord = self.chords[((step / 8) % 4) as usize];
                if pos == 0 {
                    for freq in chord {
                        self.voices.push(Voice::new(Wave::Triangle, freq, 1.4, 0.08, 0.4, 0.035));
                    }
                }
                if pos == 0 || pos == 4 {
                    self.spawn_kick(0.32);
                }
                if pos == 2 || pos == 6 {
                    self.spawn_snare(0.07);
                }
                if pos % 2 == 1 {
                    self.spawn_hat(0.025);
                }
                if pos % 2 == 0 {
                    let freq = chord[((step / 2) % 4) as usize];
                    self.voices.push(Voice::new(Wave::Sine, freq, 0.5, 0.02, 0.2, 0.05));
                }
            }
            Kind::Electronic => {
                let pos = step % 16;
                if pos % 4 == 0 {
                    self.spawn_kick(0.4);
                }
                if pos % 4 == 2 {
                    self.spawn_hat(0.04);
                }
                if pos % 2 == 0 {
                    let bass = if pos % 8 == 6 { self.root * 1.5 } else { self.root };
                    self.voices.push(Voice::new(Wave::Saw, bass, 0.16, 0.005, 0.06, 0.08));
                }
                let arp = [self.root * 2.0, self.root * 3.0, self.root * 4.0, self.root * 3.0][(pos % 4) as usize];
                self.voices.push(Voice::new(Wave::Square, arp, 0.11, 0.005, 0.05, 0.035));
            }
            Kind::Synthwave => {
                let pos = step % 16;
                let chord = [self.root, self.root * 1.2, self.root * 1.5, self.root * 2.0];
                if pos == 0 {
                    for freq in chord {
                        self.voices.push(Voice::new(Wave::Saw, freq * 1.004, 3.2, 0.6, 0.8, 0.03));
                        self.voices.push(Voice::new(Wave::Saw, freq * 0.996, 3.2, 0.6, 0.8, 0.03));
                    }
                }
                if pos == 0 || pos == 8 {
                    self.spawn_kick(0.36);
                }
                if pos == 4 || pos == 12 {
                    self.spawn_snare(0.09);
                }
                let arp = chord[(pos % 4) as usize];
                self.voices.push(Voice::new(Wave::Triangle, arp * 2.0, 0.14, 0.005, 0.06, 0.04));
                if pos % 8 == 0 {
                    self.voices.push(Voice::new(Wave::Saw, self.root, 0.4, 0.01, 0.15, 0.07));
                }
            }
            Kind::Cinematic => {
                let pos = step % 8;
                let scale = [self.root * 2.0, self.root * 2.25, self.root * 2.5, self.root * 3.0, self.root * 3.375];
                if self.epic {
                    if pos == 0 {
                        self.voices.push(Voice::new(Wave::Saw, self.root / 2.0, 2.4, 0.4, 0.8, 0.06));
                        self.voices.push(Voice::new(Wave::Sine, 65.41, 0.5, 0.005, 0.35, 0.22));
                    }
                    if pos == 0 || pos == 4 {
                        for ratio in [1.0, 1.5, 2.0] {
                            self.voices.push(Voice::new(Wave::Saw, self.root * ratio, 1.8, 0.25, 0.6, 0.04));
                        }
                    }
                } else {
                    if pos == 0 {
                        for ratio in [1.0, 1.25, 1.5] {
                            self.voices.push(Voice::new(Wave::Triangle, self.root * ratio, 2.2, 0.5, 0.8, 0.035));
                        }
                    }
                    if pos % 2 == 0 {
                        let note = scale[((step / 2) % 5) as usize];
                        self.voices.push(Voice::new(Wave::Sine, note, 0.7, 0.08, 0.25, 0.045));
                    }
                }
            }
            Kind::Ambient => {
                let chord = self.pads[(step % 4) as usize];
                for freq in chord {
                    self.voices.push(Voice::new(Wave::Sine, freq, 7.0, 2.0, 2.0, 0.04));
                }
                if self.noise() > 0.2 {
                    let pick = ((self.noise().abs() * 6.99) as usize).min(6);
                    self.voices.push(Voice::new(Wave::Sine, AMBIENT_BELLS[pick], 2.4, 0.01, 1.6, 0.05));
                }
            }
            Kind::Office | Kind::DeepFocus => {}
        }
        self.step += 1;
    }

    fn frame(&mut self) -> [f32; 2] {
        let dt = 1.0 / SAMPLE_RATE as f32;
        let t = self.t;
        self.t += dt;
        self.n += 1;
        let fade = (t / 2.0).min(1.0);
        match self.kind {
            Kind::DeepFocus => {
                let pole = (-TAU * 30.0 / SAMPLE_RATE as f32).exp();
                let width = 0.7f32;
                for c in 0..2 {
                    self.brown[c] = pole * self.brown[c] + 0.023 * self.noise();
                }
                let lp_a = 1.0 - (-TAU * 1000.0 / SAMPLE_RATE as f32).exp();
                let hp_a = (-TAU * 20.0 / SAMPLE_RATE as f32).exp();
                let mut out = [0.0f32; 2];
                for c in 0..2 {
                    self.brown_lp[c] += lp_a * (self.brown[c] - self.brown_lp[c]);
                    self.brown_hp[c] = hp_a * (self.brown_hp[c] + self.brown_lp[c] - self.brown[c]);
                    out[c] = self.brown_hp[c];
                }
                let l = soft_limit(out[0] * 1.6) * fade;
                let r = soft_limit((1.0 - width * width).sqrt() * out[0] + width * out[1]) * fade;
                [l, r]
            }
            Kind::Office => {
                let pole = (-TAU * 30.0 / SAMPLE_RATE as f32).exp();
                let width = 0.7f32;
                for c in 0..2 {
                    self.brown[c] = pole * self.brown[c] + 0.023 * self.noise();
                }
                let l = self.brown[0];
                let r = (1.0 - width * width).sqrt() * self.brown[0] + width * self.brown[1];
                let swell = 0.5 + 0.3 * (t * 0.31).sin() + 0.2 * (t * 1.7).sin() * (t * 0.13).sin();
                let murmur = (self.noise() - self.murmur) * 0.02 + self.murmur;
                self.murmur = murmur;
                if self.noise() > 0.999_99 {
                    self.clink = 1.0;
                }
                self.clink *= 0.9993;
                let ring = self.clink * ((t * 2300.0 * TAU).sin() + 0.5 * (t * 3710.0 * TAU).sin()) * 0.015;
                [
                    (l * 0.5 + murmur * swell * 1.6 + ring) * fade,
                    (r * 0.5 + murmur * swell * 1.4 + ring * 0.6) * fade,
                ]
            }
            _ => {
                while t >= self.next_step {
                    self.spawn_step();
                    self.next_step += self.step_secs;
                }
                let mut left = 0.0f32;
                let mut right = 0.0f32;
                self.voices.retain_mut(|voice| {
                    let sample = voice.sample(dt);
                    left += sample;
                    right += sample * 0.8;
                    voice.t < voice.dur
                });
                if self.kind == Kind::Lofi {
                    let vinyl = self.noise() * 0.012;
                    left += vinyl;
                    right += vinyl;
                }
                if self.kick_t < self.kick_dur {
                    let freq = 45.0 + 85.0 * (-self.kick_t * 30.0).exp();
                    self.kick_phase = (self.kick_phase + freq * dt).fract();
                    let env = (-self.kick_t * 9.0).exp();
                    let k = (self.kick_phase * TAU).sin() * env * self.kick_gain;
                    left += k;
                    right += k;
                    self.kick_t += dt;
                }
                if self.hat_t < 0.04 {
                    let env = (-self.hat_t * 90.0).exp();
                    let h = self.noise() * env * self.hat_gain;
                    left += h;
                    right += h * 0.7;
                    self.hat_t += dt;
                }
                if self.snare_t < 0.12 {
                    let env = (-self.snare_t * 22.0).exp();
                    let s = self.noise() * env * self.snare_gain;
                    self.snare_phase = (self.snare_phase + 180.0 * dt).fract();
                    let tone = (self.snare_phase * TAU).sin() * env * self.snare_gain * 0.6;
                    left += s + tone;
                    right += s * 0.8 + tone;
                    self.snare_t += dt;
                }
                if self.kind == Kind::Ambient {
                    let sub = (t * 65.41 * TAU).sin() * 0.05;
                    left += sub;
                    right += sub;
                }
                [soft_limit(left) * fade, soft_limit(right) * fade]
            }
        }
    }
}

impl Iterator for Synth {
    type Item = f32;

    fn next(&mut self) -> Option<f32> {
        if let Some(sample) = self.held.take() {
            return Some(sample);
        }
        let [l, r] = self.frame();
        self.held = Some(r);
        Some(l)
    }
}

/// Render a pomodoro chime into mono samples at `SAMPLE_RATE`.
pub fn chime_samples(style: ChimeStyle, phase: ChimePhase) -> Vec<f32> {
    let notes = chime_notes(style, phase);
    if notes.is_empty() || style == ChimeStyle::Off {
        return Vec::new();
    }
    let spacing = if style == ChimeStyle::Digital { 0.12 } else { 0.28 };
    let (tail, voice_dur) = match style {
        ChimeStyle::Chime => (1.1, 1.1),
        ChimeStyle::Bowl => (2.6, 2.6),
        ChimeStyle::Wood => (0.16, 0.16),
        ChimeStyle::Kalimba => (0.7, 0.7),
        ChimeStyle::Glass => (1.4, 1.4),
        ChimeStyle::Digital => (0.09, 0.09),
        ChimeStyle::Off => (0.0, 0.0),
    };
    let total = spacing * (notes.len() - 1) as f32 + tail + 0.02;
    let length = (total * SAMPLE_RATE as f32).ceil() as usize;
    let mut out = vec![0.0f32; length];
    let mut seed = 0x1234_5678u32;
    let mut noise = || {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        seed as f32 / u32::MAX as f32 * 2.0 - 1.0
    };
    for (index, &frequency) in notes.iter().enumerate() {
        let start = index as f32 * spacing;
        let add_tone = |out: &mut Vec<f32>, freq: f32, gain: f32, dur: f32, attack: f32, wave: Wave| {
            let start_sample = (start * SAMPLE_RATE as f32) as usize;
            let count = (dur * SAMPLE_RATE as f32) as usize;
            let mut phase = 0.0f32;
            let dt = freq / SAMPLE_RATE as f32;
            for i in 0..count {
                let t = i as f32 / SAMPLE_RATE as f32;
                let atk = (t / attack.max(0.001)).min(1.0);
                let decay = (-t * 4.0 / dur.max(0.05)).exp() * 0.25 + 0.0001;
                let raw = match wave {
                    Wave::Sine => (phase * TAU).sin(),
                    Wave::Triangle => 1.0 - 4.0 * (phase - 0.5).abs(),
                    Wave::Saw => 2.0 * phase - 1.0,
                    Wave::Square => {
                        if phase < 0.5 {
                            1.0
                        } else {
                            -1.0
                        }
                    }
                };
                if let Some(slot) = out.get_mut(start_sample + i) {
                    *slot += raw * atk * decay * gain * 4.0;
                }
                phase = (phase + dt).fract();
            }
        };
        match style {
            ChimeStyle::Chime => {
                add_tone(&mut out, frequency, 0.22, voice_dur, 0.005, Wave::Sine);
                add_tone(&mut out, frequency * 2.0, 0.06, 0.6, 0.005, Wave::Triangle);
            }
            ChimeStyle::Bowl => {
                add_tone(&mut out, frequency, 0.24, 2.6, 0.02, Wave::Sine);
                add_tone(&mut out, frequency * 1.003, 0.14, 2.6, 0.02, Wave::Sine);
            }
            ChimeStyle::Wood => {
                let start_sample = (start * SAMPLE_RATE as f32) as usize;
                let count = (0.12 * SAMPLE_RATE as f32) as usize;
                for i in 0..count {
                    let t = i as f32 / SAMPLE_RATE as f32;
                    let env = (-t * 30.0).exp();
                    let burst = noise() * env * 0.3 * ((t * frequency * 2.0 * TAU).sin() * 0.5 + 0.5);
                    if let Some(slot) = out.get_mut(start_sample + i) {
                        *slot += burst;
                    }
                }
                add_tone(&mut out, frequency, 0.16, voice_dur, 0.005, Wave::Sine);
            }
            ChimeStyle::Kalimba => {
                add_tone(&mut out, frequency, 0.24, 0.7, 0.005, Wave::Triangle);
                add_tone(&mut out, frequency * 2.0, 0.08, 0.35, 0.005, Wave::Sine);
            }
            ChimeStyle::Glass => {
                add_tone(&mut out, frequency, 0.16, 1.4, 0.01, Wave::Sine);
                add_tone(&mut out, frequency * 1.5, 0.08, 1.1, 0.01, Wave::Sine);
            }
            ChimeStyle::Digital => {
                add_tone(&mut out, frequency, 0.1, 0.09, 0.005, Wave::Square);
            }
            ChimeStyle::Off => {}
        }
    }
    let peak = out.iter().fold(0.0f32, |acc, value| acc.max(value.abs()));
    if peak > 0.95 {
        for sample in &mut out {
            *sample *= 0.95 / peak;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_station_track_makes_sound_without_clipping() {
        for station in crate::music::MUSIC_STATION_IDS {
            for track in crate::music::music_station(station).tracks {
                let synth = Synth::new(station, Some(track.id));
                let samples: Vec<f32> = synth.skip(SAMPLE_RATE as usize).take(SAMPLE_RATE as usize * 2).collect();
                let peak = samples.iter().fold(0.0f32, |acc, value| acc.max(value.abs()));
                let rms = (samples.iter().map(|value| value * value).sum::<f32>() / samples.len() as f32).sqrt();
                assert!(peak <= 1.0, "{station:?}/{}: peak {peak}", track.id);
                assert!(rms > 0.005, "{station:?}/{}: rms {rms}", track.id);
                assert!(samples.iter().all(|value| value.is_finite()), "{station:?}/{}", track.id);
            }
        }
    }

    #[test]
    fn deep_focus_is_brown_noise_and_office_is_audible() {
        for station in [MusicStationId::DeepFocus, MusicStationId::Office] {
            let synth = Synth::default_for(station);
            let samples: Vec<f32> = synth.skip(SAMPLE_RATE as usize * 3).take(SAMPLE_RATE as usize).collect();
            let rms = (samples.iter().map(|value| value * value).sum::<f32>() / samples.len() as f32).sqrt();
            assert!(rms > 0.01, "{station:?}: rms {rms}");
        }
    }

    #[test]
    fn every_chime_style_and_phase_rings_and_fades_out() {
        for style in [
            ChimeStyle::Chime,
            ChimeStyle::Bowl,
            ChimeStyle::Wood,
            ChimeStyle::Kalimba,
            ChimeStyle::Glass,
            ChimeStyle::Digital,
        ] {
            for phase in [ChimePhase::FocusEnd, ChimePhase::BreakEnd] {
                let samples = chime_samples(style, phase);
                assert!(!samples.is_empty(), "{style:?}/{phase:?}");
                let peak = samples.iter().fold(0.0f32, |acc, value| acc.max(value.abs()));
                assert!(peak > 0.05, "{style:?}/{phase:?}: peak {peak}");
                let last = samples[samples.len() - 1].abs();
                assert!(last < 0.05, "{style:?}/{phase:?}: tail {last}");
            }
        }
        assert!(chime_samples(ChimeStyle::Off, ChimePhase::FocusEnd).is_empty());
    }
}
