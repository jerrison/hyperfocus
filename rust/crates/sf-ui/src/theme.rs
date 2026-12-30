//! Colours, type sizes, fonts and goal-colour formulas.

use eframe::egui::{self, Color32, FontFamily, FontId};

pub fn oklch(l: f32, c: f32, h: f32) -> Color32 {
    let (a, b) = (c * h.to_radians().cos(), c * h.to_radians().sin());
    let lms = [
        l + 0.396_337_78 * a + 0.215_803_76 * b,
        l - 0.105_561_346 * a - 0.063_854_17 * b,
        l - 0.089_484_18 * a - 1.291_485_5 * b,
    ]
    .map(|v| v * v * v);
    let rgb = [
        4.076_741_7 * lms[0] - 3.307_711_6 * lms[1] + 0.230_969_94 * lms[2],
        -1.268_438 * lms[0] + 2.609_757_4 * lms[1] - 0.341_319_38 * lms[2],
        -0.004_196_086 * lms[0] - 0.703_418_6 * lms[1] + 1.707_614_7 * lms[2],
    ];
    let enc = |v: f32| {
        let v = v.clamp(0.0, 1.0);
        ((if v <= 0.003_130_8 { 12.92 * v } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 }) * 255.0).round() as u8
    };
    Color32::from_rgb(enc(rgb[0]), enc(rgb[1]), enc(rgb[2]))
}

pub fn to_oklch(c: Color32) -> (f32, f32, f32) {
    let dec = |v: u8| {
        let v = v as f32 / 255.0;
        if v <= 0.04045 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };
    let (r, g, b) = (dec(c.r()), dec(c.g()), dec(c.b()));
    let l = (0.412_221_46 * r + 0.536_332_55 * g + 0.051_445_995 * b).cbrt();
    let m = (0.211_903_5 * r + 0.680_699_5 * g + 0.107_396_96 * b).cbrt();
    let s = (0.088_302_46 * r + 0.281_718_85 * g + 0.629_978_7 * b).cbrt();
    let a = 1.977_998_5 * l - 2.428_592_2 * m + 0.450_593_7 * s;
    let bb = 0.025_904_037 * l + 0.782_771_77 * m - 0.808_675_77 * s;
    (
        0.210_454_26 * l + 0.793_617_8 * m - 0.004_072_047 * s,
        a.hypot(bb),
        bb.atan2(a).to_degrees().rem_euclid(360.0),
    )
}

pub fn hex(s: &str) -> Color32 {
    let s = s.trim_start_matches('#');
    u32::from_str_radix(s, 16).map_or(Color32::GRAY, |v| {
        Color32::from_rgb((v >> 16) as u8, (v >> 8) as u8, v as u8)
    })
}

pub fn alpha(c: Color32, a: f32) -> Color32 {
    let m = |v: u8| (v as f32 * a).round() as u8;
    Color32::from_rgba_premultiplied(m(c.r()), m(c.g()), m(c.b()), (a * 255.0).round() as u8)
}

pub fn mix(top: Color32, under: Color32, a: f32) -> Color32 {
    let f = |t: u8, u: u8| (t as f32 * a + u as f32 * (1.0 - a)).round() as u8;
    Color32::from_rgb(f(top.r(), under.r()), f(top.g(), under.g()), f(top.b(), under.b()))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct GoalColors {
    pub event_color: Color32,
    pub event_selected_color: Color32,
    pub line_color: Color32,
    pub text_color: Color32,
}

struct PaletteEntry {
    light: GoalColors,
    dark: GoalColors,
}

fn entry(
    light: (u32, u32, u32, u32),
    dark: (u32, u32, u32, u32),
) -> PaletteEntry {
    PaletteEntry {
        light: GoalColors {
            event_color: hex(&format!("{:06x}", light.0)),
            event_selected_color: hex(&format!("{:06x}", light.1)),
            line_color: hex(&format!("{:06x}", light.2)),
            text_color: hex(&format!("{:06x}", light.3)),
        },
        dark: GoalColors {
            event_color: alpha(hex(&format!("{:06x}", dark.0)), 0.8),
            event_selected_color: alpha(hex(&format!("{:06x}", dark.1)), 1.0),
            line_color: hex(&format!("{:06x}", dark.2)),
            text_color: hex(&format!("{:06x}", dark.3)),
        },
    }
}

pub const GOAL_COLOR_IDS: [&str; 10] = [
    "blue", "green", "purple", "yellow", "red", "orange", "pink", "teal", "indigo", "gray",
];

fn palette(color_id: &str) -> Option<PaletteEntry> {
    Some(match color_id {
        "blue" => entry((0xdbeafe, 0x3b82f6, 0x3b82f6, 0x1d4ed8), (0x1e40af, 0x1e3a8a, 0x3b82f6, 0xdbeafe)),
        "green" => entry((0xdcfce7, 0x22c55e, 0x22c55e, 0x15803d), (0x047857, 0x064e3b, 0x22c55e, 0xdcfce7)),
        "purple" => entry((0xf3e8ff, 0xa855f7, 0xa855f7, 0x7e22ce), (0x6d28d9, 0x5b21b6, 0xa855f7, 0xf3e8ff)),
        "yellow" => entry((0xfef9c3, 0xeab308, 0xeab308, 0xa16207), (0xb45309, 0x78350f, 0xeab308, 0xfef9c3)),
        "red" => entry((0xfee2e2, 0xef4444, 0xef4444, 0xb91c1c), (0xb91c1c, 0x7f1d1d, 0xef4444, 0xfee2e2)),
        "orange" => entry((0xffedd5, 0xf97316, 0xf97316, 0xc2410c), (0xc2410c, 0x7c2d12, 0xf97316, 0xffedd5)),
        "pink" => entry((0xfce7f3, 0xec4899, 0xec4899, 0xbe185d), (0xbe185d, 0x831843, 0xec4899, 0xfce7f3)),
        "teal" => entry((0xccfbf1, 0x14b8a6, 0x14b8a6, 0x0f766e), (0x0f766e, 0x134e4a, 0x14b8a6, 0xccfbf1)),
        "indigo" => entry((0xe0e7ff, 0x6366f1, 0x6366f1, 0x4338ca), (0x4338ca, 0x312e81, 0x6366f1, 0xe0e7ff)),
        "gray" => entry((0xf5f5f4, 0x78716c, 0x78716c, 0x44403c), (0x4b5563, 0x1f2937, 0x78716c, 0xf5f5f4)),
        _ => return None,
    })
}

pub fn resolve_goal_colors(color_id: Option<&str>, dark: bool) -> GoalColors {
    let Some(color_id) = color_id else {
        return if dark {
            GoalColors {
                event_color: alpha(hex("57534e"), 0.3),
                event_selected_color: hex("57534e"),
                line_color: hex("78716c"),
                text_color: hex("d6d3d1"),
            }
        } else {
            GoalColors {
                event_color: hex("faf9f7"),
                event_selected_color: hex("78716c"),
                line_color: hex("e7e5e4"),
                text_color: hex("57534e"),
            }
        };
    };
    if let Some(entry) = palette(color_id) {
        return if dark { entry.dark } else { entry.light };
    }
    let trimmed = color_id.trim_start_matches('#');
    if trimmed.len() == 6 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        let base = hex(trimmed);
        return if dark {
            GoalColors {
                event_color: mix(base, hex("1b1e26"), 0.3),
                event_selected_color: base,
                line_color: base,
                text_color: hex("f5f5f4"),
            }
        } else {
            GoalColors {
                event_color: mix(base, Color32::WHITE, 0.16),
                event_selected_color: base,
                line_color: base,
                text_color: mix(base, Color32::BLACK, 0.7),
            }
        };
    }
    resolve_goal_colors(None, dark)
}

pub fn goal_line_color(color_id: &str, dark: bool) -> Color32 {
    resolve_goal_colors(Some(color_id), dark).line_color
}

#[derive(Clone)]
pub struct Theme {
    pub dark: bool,
    pub bg: Color32,
    pub fg: Color32,
    pub muted: Color32,
    pub on_primary: Color32,
    pub card: Color32,
    pub today: Color32,
    pub surface2: Color32,
    pub surface3: Color32,
    pub overlay: Color32,
    pub overlay_hover: Color32,
    pub border: Color32,
    pub border_strong: Color32,
    pub border_soft: Color32,
    pub hover: Color32,
    pub selected: Color32,
    pub track: Color32,
    pub red: Color32,
    pub green: Color32,
    pub warning: Color32,
    pub coach: Color32,
    pub coach_surface: Color32,
    pub coach_text: Color32,
    pub disabled: Color32,
    pub sleep: Color32,
    pub success: Color32,
    pub success_surface: Color32,
    pub success_text: Color32,
    pub destructive_surface: Color32,
    pub destructive_surface_hover: Color32,
    pub destructive_text: Color32,
    pub warning_surface: Color32,
    pub warning_text: Color32,
    pub warning_strong: Color32,
    pub scrim: Color32,
    pub focus: Color32,
}

impl Theme {
    pub fn new(dark: bool) -> Self {
        let g = |l, c| oklch(l, c, 260.0);
        if dark {
            let red = oklch(0.62, 0.2, 27.0);
            let green = oklch(0.64, 0.12, 150.0);
            let warning = hex("ffad48");
            Theme {
                dark,
                bg: g(0.145, 0.014),
                fg: g(0.93, 0.005),
                muted: g(0.65, 0.01),
                on_primary: g(0.145, 0.014),
                card: g(0.175, 0.014),
                today: g(0.19, 0.013),
                surface2: g(0.21, 0.012),
                surface3: g(0.245, 0.012),
                overlay: g(0.225, 0.014),
                overlay_hover: g(0.28, 0.014),
                border: g(0.28, 0.012),
                border_strong: g(0.36, 0.012),
                border_soft: g(0.23, 0.01),
                hover: g(0.22, 0.012),
                selected: g(0.25, 0.014),
                track: g(0.34, 0.012),
                red,
                green,
                warning,
                coach: hex("8b79f0"),
                coach_surface: oklch(0.25, 0.05, 287.0),
                coach_text: oklch(0.78, 0.11, 287.0),
                disabled: g(0.42, 0.01),
                sleep: Color32::from_black_alpha(64),
                success: green,
                success_surface: alpha(green, 0.16),
                success_text: oklch(0.78, 0.12, 150.0),
                destructive_surface: alpha(red, 0.18),
                destructive_surface_hover: alpha(red, 0.28),
                destructive_text: oklch(0.75, 0.16, 27.0),
                warning_surface: alpha(warning, 0.16),
                warning_text: warning,
                warning_strong: warning,
                scrim: Color32::from_black_alpha(160),
                focus: hex("3b82f6"),
            }
        } else {
            let red = oklch(0.577, 0.2, 27.0);
            let green = hex("00ca4a");
            let warning = hex("e08a1e");
            Theme {
                dark,
                bg: g(0.97, 0.0),
                fg: g(0.205, 0.015),
                muted: g(0.52, 0.015),
                on_primary: g(0.995, 0.0),
                card: g(0.995, 0.002),
                today: g(0.985, 0.003),
                surface2: g(0.965, 0.004),
                surface3: g(0.94, 0.006),
                overlay: g(0.997, 0.0),
                overlay_hover: g(0.955, 0.005),
                border: g(0.895, 0.006),
                border_strong: g(0.82, 0.008),
                border_soft: g(0.935, 0.004),
                hover: g(0.955, 0.005),
                selected: g(0.935, 0.008),
                track: g(0.94, 0.006),
                red,
                green,
                warning,
                coach: hex("6850e5"),
                coach_surface: oklch(0.955, 0.022, 285.0),
                coach_text: hex("6850e5"),
                disabled: g(0.75, 0.01),
                sleep: alpha(g(0.205, 0.015), 0.03),
                success: hex("16a34a"),
                success_surface: alpha(hex("16a34a"), 0.12),
                success_text: hex("15803d"),
                destructive_surface: alpha(red, 0.12),
                destructive_surface_hover: alpha(red, 0.2),
                destructive_text: hex("b91c1c"),
                warning_surface: alpha(warning, 0.14),
                warning_text: hex("b45309"),
                warning_strong: warning,
                scrim: Color32::from_black_alpha(90),
                focus: hex("3b82f6"),
            }
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
pub enum W {
    R,
    M,
    S,
}

pub fn font(size: f32, w: W) -> FontId {
    FontId::new(
        size,
        match w {
            W::R => FontFamily::Proportional,
            W::M => FontFamily::Name("medium".into()),
            W::S => FontFamily::Name("semibold".into()),
        },
    )
}

pub fn install_fonts(ctx: &egui::Context) {
    let mut f = egui::FontDefinitions::default();
    let mut fallback = f.families[&FontFamily::Proportional].clone();
    for m in &f.families[&FontFamily::Monospace] {
        if !fallback.contains(m) {
            fallback.push(m.clone());
        }
    }
    for path in [
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
        "/Library/Fonts/Arial Unicode.ttf",
        "C:\\Windows\\Fonts\\msgothic.ttc",
        "/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf",
    ] {
        if let Ok(bytes) = std::fs::read(path) {
            f.font_data
                .insert("wide".into(), std::sync::Arc::new(egui::FontData::from_owned(bytes)));
            fallback.push("wide".into());
            break;
        }
    }
    for (name, family, bytes) in [
        (
            "ps-r",
            FontFamily::Proportional,
            &include_bytes!("../assets/fonts/PublicSans-Regular.ttf")[..],
        ),
        (
            "ps-m",
            FontFamily::Name("medium".into()),
            &include_bytes!("../assets/fonts/PublicSans-Medium.ttf")[..],
        ),
        (
            "ps-s",
            FontFamily::Name("semibold".into()),
            &include_bytes!("../assets/fonts/PublicSans-SemiBold.ttf")[..],
        ),
    ] {
        f.font_data
            .insert(name.into(), std::sync::Arc::new(egui::FontData::from_static(bytes)));
        let mut list = vec![name.to_string()];
        list.extend(fallback.iter().cloned());
        f.families.insert(family, list);
    }
    ctx.set_fonts(f);
}

pub fn apply(ctx: &egui::Context, t: &Theme) {
    let mut v = if t.dark { egui::Visuals::dark() } else { egui::Visuals::light() };
    v.panel_fill = t.bg;
    v.window_fill = t.overlay;
    v.window_stroke = egui::Stroke::new(1.0, t.border_strong);
    v.window_corner_radius = 12.into();
    v.menu_corner_radius = 10.into();
    v.popup_shadow = egui::Shadow {
        offset: [0, 8],
        blur: 24,
        spread: 0,
        color: Color32::from_black_alpha(if t.dark { 110 } else { 40 }),
    };
    v.extreme_bg_color = t.card;
    v.override_text_color = None;
    v.selection.bg_fill = alpha(t.coach, 0.4);
    v.selection.stroke = egui::Stroke::new(1.0, t.fg);
    v.text_cursor.stroke = egui::Stroke::new(1.5, t.fg);
    for (w, fill) in [
        (&mut v.widgets.noninteractive, t.overlay),
        (&mut v.widgets.inactive, Color32::TRANSPARENT),
        (&mut v.widgets.hovered, t.overlay_hover),
        (&mut v.widgets.active, t.overlay_hover),
        (&mut v.widgets.open, t.overlay_hover),
    ] {
        w.bg_fill = fill;
        w.weak_bg_fill = fill;
        w.bg_stroke = egui::Stroke::NONE;
        w.fg_stroke = egui::Stroke::new(1.0, t.fg);
        w.corner_radius = 6.into();
        w.expansion = 0.0;
    }
    v.widgets.noninteractive.bg_stroke = egui::Stroke::new(1.0, t.border);
    ctx.set_visuals(v);
    ctx.style_mut(|s| {
        use egui::TextStyle::*;
        s.text_styles = [
            (Small, font(11.0, W::R)),
            (Body, font(12.0, W::R)),
            (Button, font(12.0, W::M)),
            (Heading, font(18.0, W::S)),
            (Monospace, FontId::monospace(12.0)),
        ]
        .into();
        s.spacing.item_spacing = egui::vec2(6.0, 4.0);
        s.spacing.button_padding = egui::vec2(8.0, 6.0);
        s.spacing.menu_margin = 6.into();
        s.spacing.scroll = egui::style::ScrollStyle::floating();
        s.interaction.selectable_labels = false;
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn goal_palette_resolves_known_and_neutral_colors() {
        let blue = resolve_goal_colors(Some("blue"), false);
        assert_eq!(blue.line_color, hex("3b82f6"));
        assert_eq!(blue.event_color, hex("dbeafe"));
        let blue_dark = resolve_goal_colors(Some("blue"), true);
        assert_eq!(blue_dark.line_color, hex("3b82f6"));
        assert_eq!(blue_dark.event_color.a(), (0.8_f32 * 255.0).round() as u8);
        let neutral = resolve_goal_colors(None, false);
        assert_eq!(neutral.line_color, hex("e7e5e4"));
        assert_eq!(resolve_goal_colors(Some("not-a-color"), true).line_color, hex("78716c"));
        assert_eq!(GOAL_COLOR_IDS.len(), 10);
    }

    #[test]
    fn see_through_colours_blend_like_the_web() {
        let (a, under) = (alpha(hex("6366f1"), 0.22), hex("0d1117"));
        let mix = |top: u8, low: u8| top as f32 + low as f32 * (1.0 - a.a() as f32 / 255.0);
        for (got, want) in [
            (mix(a.r(), under.r()), 32.0),
            (mix(a.g(), under.g()), 36.0),
            (mix(a.b(), under.b()), 71.0),
        ] {
            assert!((got - want).abs() < 1.5, "{got} {want}");
        }
    }

    #[test]
    fn colours_survive_a_round_trip() {
        for c in ["6366f1", "14b8a6", "f59e0b", "64748b"] {
            let (l, ch, h) = to_oklch(hex(c));
            let back = oklch(l, ch, h);
            let o = hex(c);
            assert!(
                back.r().abs_diff(o.r()) <= 1
                    && back.g().abs_diff(o.g()) <= 1
                    && back.b().abs_diff(o.b()) <= 1,
                "{c}"
            );
        }
    }
}
