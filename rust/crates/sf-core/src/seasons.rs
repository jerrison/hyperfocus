use crate::date::from_date_key;
use crate::domain::DateKey;

pub fn season_name_for(start_date: &DateKey) -> String {
    let year = &start_date.as_str()[..4];
    let month: u32 = start_date.as_str()[5..7].parse().expect("validated date key");
    if month == 12 || month <= 2 {
        format!("Winter {year}")
    } else if month <= 5 {
        format!("Spring {year}")
    } else if month <= 8 {
        format!("Summer {year}")
    } else {
        format!("Fall {year}")
    }
}

pub fn diff_days(from: &DateKey, to: &DateKey) -> i64 {
    from_date_key(to)
        .signed_duration_since(from_date_key(from))
        .num_days()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dk(value: &str) -> DateKey {
        DateKey::new(value).unwrap()
    }

    #[test]
    fn names_seasons_by_start_month() {
        assert_eq!(season_name_for(&dk("2026-12-21")), "Winter 2026");
        assert_eq!(season_name_for(&dk("2027-01-05")), "Winter 2027");
        assert_eq!(season_name_for(&dk("2026-02-28")), "Winter 2026");
        assert_eq!(season_name_for(&dk("2026-03-01")), "Spring 2026");
        assert_eq!(season_name_for(&dk("2026-05-31")), "Spring 2026");
        assert_eq!(season_name_for(&dk("2026-06-01")), "Summer 2026");
        assert_eq!(season_name_for(&dk("2026-08-31")), "Summer 2026");
        assert_eq!(season_name_for(&dk("2026-09-01")), "Fall 2026");
        assert_eq!(season_name_for(&dk("2026-11-30")), "Fall 2026");
    }

    #[test]
    fn counts_days_between_dates() {
        assert_eq!(diff_days(&dk("2026-12-21"), &dk("2026-12-27")), 6);
        assert_eq!(diff_days(&dk("2026-12-27"), &dk("2026-12-21")), -6);
        assert_eq!(diff_days(&dk("2026-12-26"), &dk("2026-12-26")), 0);
    }
}
