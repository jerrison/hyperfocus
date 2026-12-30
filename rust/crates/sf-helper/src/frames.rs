use std::path::Path;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompositeFrame {
    pub name: String,
    pub path: String,
    pub timestamp_ms: i64,
}

/// Lists `*.jpg` frames in a chunk directory, sorted by their integer
/// millisecond filename stem.
pub fn list_composite_frames(dir: &str) -> Vec<CompositeFrame> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut frames = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.to_lowercase().ends_with(".jpg") {
            continue;
        }
        let base = &name[..name.len() - 4];
        let Ok(timestamp_ms) = base.parse::<i64>() else {
            continue;
        };
        let path = Path::new(dir).join(&name).to_string_lossy().into_owned();
        frames.push(CompositeFrame {
            name,
            path,
            timestamp_ms,
        });
    }
    frames.sort_by_key(|frame| frame.timestamp_ms);
    frames
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "sf-helper-frames-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create scratch");
        dir
    }

    #[test]
    fn lists_only_numeric_jpg_frames_sorted_by_timestamp() {
        let dir = scratch_dir("sorted");
        for name in ["3000.jpg", "1000.JPG", "2000.jpg", "notes.txt", "abc.jpg", "1000.png"] {
            std::fs::write(dir.join(name), b"x").expect("write frame");
        }
        let frames = list_composite_frames(dir.to_str().unwrap());
        let stamps: Vec<i64> = frames.iter().map(|frame| frame.timestamp_ms).collect();
        assert_eq!(stamps, vec![1000, 2000, 3000]);
        assert_eq!(frames[0].name, "1000.JPG");
        assert!(frames[0].path.ends_with("1000.JPG"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_directory_yields_no_frames() {
        assert!(list_composite_frames("/definitely/missing/frames-dir").is_empty());
    }
}
