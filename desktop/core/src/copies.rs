//! Копия презентаций перед сменой версии: SkalaSlides\update-copies.

use std::{
    fs, io,
    path::{Path, PathBuf},
};

use semver::Version;

/// Столько последних копий остаётся на диске.
const KEEP: usize = 5;

/// Копирует презентации. `stamp`: дата и время, с них начинается имя папки.
pub fn keep(home: &Path, stamp: &str, from: &Version, to: &Version) -> io::Result<PathBuf> {
    let all = home.join("update-copies");
    let copy = all.join(format!("{stamp} {from} - {to}"));
    fs::create_dir_all(&copy)?;
    for f in fs::read_dir(home.join("projects")).into_iter().flatten().flatten() {
        if f.path().extension().is_some_and(|x| x == "json") {
            fs::copy(f.path(), copy.join(f.file_name()))?;
        }
    }
    let mut old: Vec<PathBuf> = fs::read_dir(&all)?.flatten().map(|d| d.path()).filter(|d| d.is_dir()).collect();
    old.sort();
    for extra in old.iter().rev().skip(KEEP) {
        let _ = fs::remove_dir_all(extra);
    }
    Ok(copy)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::Temp;

    #[test]
    fn presentations_are_copied_and_only_the_last_five_copies_stay() {
        let t = Temp::new();
        fs::create_dir_all(t.join("projects")).unwrap();
        fs::write(t.join("projects/a.json"), "{}").unwrap();
        fs::write(t.join("projects/b.tmp"), "лишнее").unwrap();
        let (from, to) = ("1.2.0".parse().unwrap(), "1.3.0".parse().unwrap());
        for day in 1..=7 {
            let copy = keep(&t, &format!("2026-12-{day:02} 10-00-00"), &from, &to).unwrap();
            assert_eq!(fs::read_dir(copy).unwrap().count(), 1);
        }
        let left: Vec<_> = fs::read_dir(t.join("update-copies")).unwrap().flatten().map(|d| d.file_name()).collect();
        assert_eq!(left.len(), 5);
        assert!(left.iter().any(|n| n == "2026-12-07 10-00-00 1.2.0 - 1.3.0"));
        assert!(t.join("projects/a.json").exists());
    }

    #[test]
    fn nothing_to_copy_is_not_an_error() {
        let t = Temp::new();
        assert!(keep(&t, "2026-12-27 10-00-00", &"1.2.0".parse().unwrap(), &"1.3.0".parse().unwrap()).is_ok());
    }
}
