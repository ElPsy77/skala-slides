//! Настольная «Скала» без окна: версии, подписи, обновление и откат. Всё, что можно проверить тестами.

use std::{fmt, io};

pub mod copies;
pub mod feed;
pub mod fetch;
pub mod package;
pub mod seal;
pub mod state;
pub mod win;

pub use semver::Version;

/// Имя программы для Windows: по нему панель задач понимает, что ярлык и окно одно и то же.
pub const APP_ID: &str = "ElPsy77.SkalaSlides";

/// Какие презентации умеет читать эта версия: число `version` в файле презентации (web/src/core/project.ts).
/// Отсюда его берёт и desktop/build.py.
pub const DATA_FORMAT: u32 = 1;

/// Номер запускателя. Увеличьте, если меняли папку launcher: тогда обновление заменит и сам Skala.exe.
pub const LAUNCHER: u32 = 1;

/// Что пошло не так. Текст показывается человеку как есть.
#[derive(Debug)]
pub enum Trouble {
    Signature,
    Damaged(String),
    Internet(String),
    Space {
        need: u64,
        free: u64,
    },
    Disk(io::Error),
    /// Версия не прочитает нынешние презентации.
    Data,
    Stopped,
}

impl fmt::Display for Trouble {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Trouble::Signature => f.write_str("Подпись обновления не сошлась: его сделал не владелец программы. Оно не установлено."),
            Trouble::Damaged(what) => write!(f, "Файлы этой версии повреждены ({what}). Попробуйте скачать её ещё раз."),
            Trouble::Internet(_) => f.write_str("Не получилось связаться с GitHub. Проверьте интернет и попробуйте ещё раз."),
            Trouble::Space { need, free } => write!(f, "На диске мало места: нужно {} МБ, а свободно {} МБ.", need / 1_000_000, free / 1_000_000),
            Trouble::Disk(e) => write!(f, "Не получилось записать файлы на диск: {e}"),
            Trouble::Data => f.write_str("Эта версия слишком старая: она не прочитает ваши нынешние презентации."),
            Trouble::Stopped => f.write_str("Остановлено."),
        }
    }
}

impl std::error::Error for Trouble {}

impl From<io::Error> for Trouble {
    fn from(e: io::Error) -> Self {
        Trouble::Disk(e)
    }
}

pub type Result<T> = std::result::Result<T, Trouble>;

#[cfg(test)]
pub(crate) mod testing {
    use std::{
        fs,
        path::{Path, PathBuf},
        sync::atomic::{AtomicU32, Ordering},
    };

    /// Своя папка для каждой проверки; исчезает вместе со значением.
    pub struct Temp(pub PathBuf);

    impl Temp {
        pub fn new() -> Temp {
            static N: AtomicU32 = AtomicU32::new(0);
            let name = format!("скала тест {}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed));
            let folder = std::env::temp_dir().join(name);
            fs::create_dir_all(&folder).unwrap();
            Temp(folder)
        }
    }

    impl std::ops::Deref for Temp {
        type Target = Path;
        fn deref(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
}
