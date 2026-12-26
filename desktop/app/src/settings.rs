//! Настройки окна: SkalaSlides\desktop.json. Настройки самой программы по-прежнему хранит страница.

use std::{fs, path::Path, path::PathBuf};

use serde::{Deserialize, Serialize};
use skala_core::feed::Channel;

/// Где стояло окно, в точках экрана.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Place {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub whole: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub channel: Channel,
    /// Смотреть, нет ли новой версии, при открытии программы.
    pub check: bool,
    pub zoom: f64,
    pub place: Option<Place>,
    /// Куда человек в прошлый раз сохранил файл.
    pub folder: Option<PathBuf>,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { channel: Channel::Stable, check: true, zoom: 1.0, place: None, folder: None }
    }
}

impl Settings {
    pub fn load(home: &Path) -> Settings {
        fs::read_to_string(home.join("desktop.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    /// Настройки не записались: не повод останавливать человека.
    pub fn save(&self, home: &Path) {
        let (temp, file) = (home.join("desktop.json.new"), home.join("desktop.json"));
        if let Ok(text) = serde_json::to_string_pretty(self)
            && fs::write(&temp, text).is_ok()
        {
            let _ = fs::rename(temp, file);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_settings_do_not_break_old_files_and_the_channel_is_stable_by_default() {
        let old: Settings = serde_json::from_str(r#"{ "zoom": 1.2, "неизвестное": 1 }"#).unwrap();
        assert_eq!((old.zoom, old.channel, old.check), (1.2, Channel::Stable, true));
    }
}
