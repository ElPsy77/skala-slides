//! Журнал окна: logs/window.log рядом с журналом сервера.

use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::Path,
};

use skala_core::win;

const LIMIT: u64 = 500_000;

pub fn write(home: &Path, text: &str) {
    let folder = home.join("logs");
    let file = folder.join("window.log");
    let _ = fs::create_dir_all(&folder);
    if fs::metadata(&file).is_ok_and(|m| m.len() > LIMIT) {
        let _ = fs::rename(&file, folder.join("window.log.1"));
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(file) {
        let _ = writeln!(f, "{} {text}", win::stamp());
    }
}
