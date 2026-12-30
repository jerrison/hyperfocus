//! Generative music stations and pomodoro chimes (port of `packages/core/src/music.ts`).

use crate::domain::{ChimeStyle, MusicStationId};

pub const DEFAULT_MUSIC_VOLUME: u32 = 30;
pub const DEFAULT_CHIME_STYLE: ChimeStyle = ChimeStyle::Chime;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MusicTrack {
    pub id: &'static str,
    pub label: &'static str,
    pub bpm: Option<u32>,
    pub mood: Option<&'static str>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MusicStation {
    pub id: MusicStationId,
    pub label: &'static str,
    pub description: &'static str,
    pub tracks: &'static [MusicTrack],
}

const fn track(id: &'static str, label: &'static str, bpm: u32) -> MusicTrack {
    MusicTrack {
        id,
        label,
        bpm: Some(bpm),
        mood: None,
    }
}

const fn timed_track(id: &'static str, label: &'static str, bpm: u32, mood: &'static str) -> MusicTrack {
    MusicTrack {
        id,
        label,
        bpm: Some(bpm),
        mood: Some(mood),
    }
}

const fn untimed_track(id: &'static str, label: &'static str) -> MusicTrack {
    MusicTrack {
        id,
        label,
        bpm: None,
        mood: None,
    }
}

pub const MUSIC_STATIONS: [MusicStation; 7] = [
    MusicStation {
        id: MusicStationId::Lofi,
        label: "Lo-fi beats",
        description: "Warm, looping hip-hop instruments",
        tracks: &[
            track("dusty", "Dusty", 75),
            track("jazzhop", "Jazzhop", 84),
            track("midnight", "Midnight", 66),
            track("sunday", "Sunday", 72),
        ],
    },
    MusicStation {
        id: MusicStationId::Electronic,
        label: "Electronic",
        description: "Driving synths and rhythms",
        tracks: &[
            track("pulse", "Pulse", 124),
            track("drift", "Drift", 117),
            track("surge", "Surge", 127),
            track("cascade", "Cascade", 122),
        ],
    },
    MusicStation {
        id: MusicStationId::Synthwave,
        label: "Synthwave",
        description: "Retro arpeggios and warm analog pads",
        tracks: &[
            track("sunset", "Sunset", 98),
            track("midnight-drive", "Midnight Drive", 84),
            track("chrome", "Chrome", 108),
            track("outrun", "Outrun", 114),
        ],
    },
    MusicStation {
        id: MusicStationId::Cinematic,
        label: "Cinematic",
        description: "Epic strings, horns, and pastoral interludes",
        tracks: &[
            timed_track("fellowship", "Fellowship", 100, "epic"),
            timed_track("shire", "Shire", 66, "pastoral"),
            timed_track("riders", "Riders", 112, "epic"),
            timed_track("glen", "Glen", 60, "pastoral"),
        ],
    },
    MusicStation {
        id: MusicStationId::Ambient,
        label: "Ambient",
        description: "Evolving pads and sparse bells",
        tracks: &[
            untimed_track("stratus", "Stratus"),
            untimed_track("nimbus", "Nimbus"),
            untimed_track("aurora", "Aurora"),
        ],
    },
    MusicStation {
        id: MusicStationId::Office,
        label: "Coworking space",
        description: "Muffled chatter and keyboard clicks",
        tracks: &[untimed_track("default", "Coworking space")],
    },
    MusicStation {
        id: MusicStationId::DeepFocus,
        label: "Brown noise",
        description: "Steady, low-frequency masking noise",
        tracks: &[untimed_track("brown", "Brown noise")],
    },
];

pub const MUSIC_STATION_IDS: [MusicStationId; 7] = [
    MusicStationId::Lofi,
    MusicStationId::Electronic,
    MusicStationId::Synthwave,
    MusicStationId::Cinematic,
    MusicStationId::Ambient,
    MusicStationId::Office,
    MusicStationId::DeepFocus,
];

pub fn music_station(id: MusicStationId) -> &'static MusicStation {
    MUSIC_STATIONS
        .iter()
        .find(|station| station.id == id)
        .expect("every MusicStationId has a station")
}

pub fn default_track_for_station(id: MusicStationId) -> &'static MusicTrack {
    &music_station(id).tracks[0]
}

pub fn resolve_track(id: MusicStationId, track_id: Option<&str>) -> &'static MusicTrack {
    let station = music_station(id);
    track_id
        .and_then(|wanted| station.tracks.iter().find(|track| track.id == wanted))
        .unwrap_or(&station.tracks[0])
}

pub fn clamp_music_volume(volume: f64) -> u32 {
    if !volume.is_finite() {
        return DEFAULT_MUSIC_VOLUME;
    }
    volume.round().clamp(0.0, 100.0) as u32
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ChimeStyleOption {
    pub id: ChimeStyle,
    pub label: &'static str,
}

pub const CHIME_STYLES: [ChimeStyleOption; 7] = [
    ChimeStyleOption {
        id: ChimeStyle::Off,
        label: "Off",
    },
    ChimeStyleOption {
        id: ChimeStyle::Chime,
        label: "Chime",
    },
    ChimeStyleOption {
        id: ChimeStyle::Bowl,
        label: "Bowl",
    },
    ChimeStyleOption {
        id: ChimeStyle::Wood,
        label: "Wood",
    },
    ChimeStyleOption {
        id: ChimeStyle::Kalimba,
        label: "Kalimba",
    },
    ChimeStyleOption {
        id: ChimeStyle::Glass,
        label: "Glass",
    },
    ChimeStyleOption {
        id: ChimeStyle::Digital,
        label: "Digital",
    },
];

pub fn chime_style_label(style: ChimeStyle) -> &'static str {
    CHIME_STYLES
        .iter()
        .find(|option| option.id == style)
        .map_or("Chime", |option| option.label)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ChimePhase {
    FocusEnd,
    BreakEnd,
}

pub fn chime_for_phase(style: ChimeStyle, phase: ChimePhase) -> Option<(ChimeStyle, ChimePhase)> {
    if style == ChimeStyle::Off {
        None
    } else {
        Some((style, phase))
    }
}

pub fn chime_notes(style: ChimeStyle, phase: ChimePhase) -> &'static [f32] {
    match (style, phase) {
        (ChimeStyle::Chime, ChimePhase::FocusEnd) => &[659.25, 523.25],
        (ChimeStyle::Chime, ChimePhase::BreakEnd) => &[523.25, 659.25, 783.99],
        (ChimeStyle::Bowl, ChimePhase::FocusEnd) => &[196.0, 293.66],
        (ChimeStyle::Bowl, ChimePhase::BreakEnd) => &[261.63, 392.0],
        (ChimeStyle::Wood, ChimePhase::FocusEnd) => &[440.0],
        (ChimeStyle::Wood, ChimePhase::BreakEnd) => &[392.0, 440.0],
        (ChimeStyle::Kalimba, ChimePhase::FocusEnd) => &[523.25, 392.0],
        (ChimeStyle::Kalimba, ChimePhase::BreakEnd) => &[392.0, 523.25, 659.25],
        (ChimeStyle::Glass, ChimePhase::FocusEnd) => &[880.0, 1318.51],
        (ChimeStyle::Glass, ChimePhase::BreakEnd) => &[987.77, 1318.51],
        (ChimeStyle::Digital, ChimePhase::FocusEnd) => &[880.0, 880.0],
        (ChimeStyle::Digital, ChimePhase::BreakEnd) => &[660.0, 880.0, 990.0],
        (ChimeStyle::Off, _) => &[],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_stations_and_keeps_original_track_names_and_tempos() {
        assert_eq!(
            MUSIC_STATION_IDS,
            [
                MusicStationId::Lofi,
                MusicStationId::Electronic,
                MusicStationId::Synthwave,
                MusicStationId::Cinematic,
                MusicStationId::Ambient,
                MusicStationId::Office,
                MusicStationId::DeepFocus
            ]
        );
        let labels: Vec<_> = MUSIC_STATIONS.iter().map(|station| station.label).collect();
        assert_eq!(
            labels,
            [
                "Lo-fi beats",
                "Electronic",
                "Synthwave",
                "Cinematic",
                "Ambient",
                "Coworking space",
                "Brown noise"
            ]
        );
        let descriptions: Vec<_> = MUSIC_STATIONS.iter().map(|station| station.description).collect();
        assert_eq!(
            descriptions,
            [
                "Warm, looping hip-hop instruments",
                "Driving synths and rhythms",
                "Retro arpeggios and warm analog pads",
                "Epic strings, horns, and pastoral interludes",
                "Evolving pads and sparse bells",
                "Muffled chatter and keyboard clicks",
                "Steady, low-frequency masking noise"
            ]
        );
        let lofi: Vec<_> = music_station(MusicStationId::Lofi)
            .tracks
            .iter()
            .map(|track| (track.id, track.bpm))
            .collect();
        assert_eq!(
            lofi,
            [
                ("dusty", Some(75)),
                ("jazzhop", Some(84)),
                ("midnight", Some(66)),
                ("sunday", Some(72))
            ]
        );
        let cinematic: Vec<_> = music_station(MusicStationId::Cinematic)
            .tracks
            .iter()
            .map(|track| (track.id, track.bpm, track.mood))
            .collect();
        assert_eq!(
            cinematic,
            [
                ("fellowship", Some(100), Some("epic")),
                ("shire", Some(66), Some("pastoral")),
                ("riders", Some(112), Some("epic")),
                ("glen", Some(60), Some("pastoral"))
            ]
        );
        let ambient: Vec<_> = music_station(MusicStationId::Ambient)
            .tracks
            .iter()
            .map(|track| track.id)
            .collect();
        assert_eq!(ambient, ["stratus", "nimbus", "aurora"]);
        assert_eq!(default_track_for_station(MusicStationId::Lofi).id, "dusty");
        assert_eq!(resolve_track(MusicStationId::Lofi, Some("midnight")).id, "midnight");
        assert_eq!(resolve_track(MusicStationId::Lofi, Some("missing")).id, "dusty");
        assert_eq!(resolve_track(MusicStationId::Ambient, None).id, "stratus");
    }

    #[test]
    fn volume_defaults_to_thirty_and_clamps() {
        assert_eq!(DEFAULT_MUSIC_VOLUME, 30);
        assert_eq!(clamp_music_volume(30.0), 30);
        assert_eq!(clamp_music_volume(-10.0), 0);
        assert_eq!(clamp_music_volume(140.0), 100);
        assert_eq!(clamp_music_volume(f64::NAN), 30);
        assert_eq!(clamp_music_volume(42.6), 43);
    }

    #[test]
    fn chime_styles_and_phases() {
        let ids: Vec<_> = CHIME_STYLES.iter().map(|option| option.id).collect();
        assert_eq!(
            ids,
            [
                ChimeStyle::Off,
                ChimeStyle::Chime,
                ChimeStyle::Bowl,
                ChimeStyle::Wood,
                ChimeStyle::Kalimba,
                ChimeStyle::Glass,
                ChimeStyle::Digital
            ]
        );
        assert_eq!(DEFAULT_CHIME_STYLE, ChimeStyle::Chime);
        assert_eq!(chime_for_phase(ChimeStyle::Off, ChimePhase::FocusEnd), None);
        assert_eq!(
            chime_for_phase(ChimeStyle::Bowl, ChimePhase::BreakEnd),
            Some((ChimeStyle::Bowl, ChimePhase::BreakEnd))
        );
        assert_eq!(chime_notes(ChimeStyle::Digital, ChimePhase::FocusEnd), &[880.0, 880.0]);
        assert_eq!(chime_notes(ChimeStyle::Off, ChimePhase::FocusEnd), &[] as &[f32]);
        assert_eq!(chime_style_label(ChimeStyle::Kalimba), "Kalimba");
    }
}
