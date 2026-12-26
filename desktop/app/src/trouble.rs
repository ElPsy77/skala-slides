//! Почему программа не открылась: простыми словами и с тем, что можно сделать.

use std::{
    io,
    path::{Path, PathBuf},
};

#[derive(Debug)]
pub enum Trouble {
    /// Файлов сервера нет на месте.
    Files(#[allow(dead_code)] PathBuf), // путь виден в журнале
    /// Сервер закрылся сам: код и последнее, что он успел сказать.
    Stopped(i32, String),
    /// Сервер работает, но молчит.
    Silent,
    /// Windows не дала его запустить.
    Refused(io::Error),
    /// Папка данных не открывается: какая и что с ней делать.
    Folder(String),
}

/// С этих слов начинает и сервер: server/skala/config.py.
const FOLDER: &str = "Не открывается папка";
const FULL: (&str, &str) = ("На диске кончилось место", "Освободите место и попробуйте снова.");
const AGAIN: &str = "Установите «Скалу» заново: презентации останутся на месте.";
const MEMORY: (&str, &str) = ("Не хватает оперативной памяти", "Закройте лишние программы и вкладки браузера и попробуйте снова.");

impl Trouble {
    /// Сервер закрылся сам. Причину он сказал перед этим.
    pub fn exited(code: i32, said: &str) -> Trouble {
        match said.split_once(FOLDER) {
            Some((_, about)) => Trouble::Folder(about.trim().to_owned()),
            None => Trouble::Stopped(code, said.trim().to_owned()),
        }
    }

    /// Папку данных не открыло само окно.
    pub fn folder(path: &Path, e: io::Error) -> Trouble {
        let advice = match (e.raw_os_error(), e.kind()) {
            (Some(112), _) => return Trouble::Refused(e),
            (_, io::ErrorKind::PermissionDenied) => "К ней нет доступа. Попросите того, кто настраивал компьютер, открыть вам эту папку, и попробуйте снова.",
            _ => "Если её перенесли, верните на место. Если она на другом диске или флешке, подключите их и попробуйте снова.",
        };
        Trouble::Folder(format!("{}\n\n{advice}", path.display()))
    }

    /// Заголовок и пояснение.
    pub fn story(&self) -> (&'static str, String) {
        let say = |(title, text): (&'static str, &str)| (title, text.to_owned());
        match self {
            Trouble::Folder(about) => (FOLDER, about.clone()),
            Trouble::Files(_) => ("Не хватает файлов программы", format!("Возможно, их удалил антивирус. {AGAIN}")),
            Trouble::Silent => say(("Программа не ответила", "Прошло две минуты. Возможно, антивирус ещё проверяет её файлы. Попробуйте снова.")),
            Trouble::Refused(e) => match e.raw_os_error() {
                Some(8 | 14 | 1455) => say(MEMORY),
                Some(225 | 226) => ("Программу остановил антивирус", format!("Добавьте «Скалу» в исключения антивируса. {AGAIN}")),
                Some(2 | 3) => ("Не хватает файлов программы", format!("Возможно, их удалил антивирус. {AGAIN}")),
                Some(112) => say(FULL),
                _ => ("Windows не дала запустить программу", format!("Возможно, помешал антивирус. {e}")),
            },
            Trouble::Stopped(code, said) => match *code as u32 {
                0xC000_0017 | 0xC000_012D => say(MEMORY),
                0xC000_0135 | 0xC000_0139 | 0xC000_007B => ("Не хватает системных библиотек Windows", format!("{AGAIN} Если не поможет, обновите Windows.")),
                _ if said.contains("Все порты") => say((
                    "Место программы заняли другие программы",
                    "Ей нужен один свободный порт с 8765 по 8774, а все они заняты. Перезагрузите компьютер и откройте «Скалу» первой.",
                )),
                _ if said.contains("MemoryError") => say(MEMORY),
                _ if ["No space left", "[Errno 28]", "[WinError 112]"].iter().any(|x| said.contains(x)) => say(FULL),
                _ => (
                    "Программа не запустилась",
                    format!("Попробуйте снова. Если повторится, откройте журнал и пришлите его автору.\n\n{}", said.lines().last().unwrap_or("Причину она назвать не успела.")),
                ),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn title(t: Trouble) -> &'static str {
        t.story().0
    }

    #[test]
    fn every_known_reason_is_named_in_plain_words() {
        let os = |n| Trouble::Refused(io::Error::from_raw_os_error(n));
        let stopped = |code: u32, said: &str| Trouble::Stopped(code as i32, said.into());
        assert_eq!(title(stopped(1, "Все порты с 8765 по 8774 заняты другими программами.")), "Место программы заняли другие программы");
        assert_eq!(title(stopped(0xC000_0135, "")), "Не хватает системных библиотек Windows");
        assert_eq!(title(stopped(1, "MemoryError: ")), "Не хватает оперативной памяти");
        assert_eq!(title(stopped(1, "OSError: [Errno 28] No space left on device")), "На диске кончилось место");
        assert_eq!(title(os(1455)), "Не хватает оперативной памяти");
        assert_eq!(title(os(225)), "Программу остановил антивирус");
        assert_eq!(title(Trouble::Files("server".into())), "Не хватает файлов программы");
    }

    #[test]
    fn folder_that_does_not_open_is_named_whoever_noticed_it() {
        // Папку models не открыл сервер. Так он об этом говорит: server/skala/config.py.
        let said = "Не открывается папка\r\nC:\\Users\\Анна\\SkalaSlides\\models\r\n\r\nПодключите диск и попробуйте снова.\r\n";
        let (title, text) = Trouble::exited(1, said).story();
        assert_eq!(title, "Не открывается папка");
        assert_eq!(text.lines().collect::<Vec<_>>(), ["C:\\Users\\Анна\\SkalaSlides\\models", "", "Подключите диск и попробуйте снова."]);
        // Папку logs не открыло само окно: ссылка на неё осталась, а самой папки нет.
        let own = |code| Trouble::folder(Path::new(r"D:\SkalaSlides\logs"), io::Error::from_raw_os_error(code)).story();
        for code in [3, 183] {
            let (title, text) = own(code);
            assert_eq!(title, "Не открывается папка");
            assert!(text.starts_with("D:\\SkalaSlides\\logs\n") && text.contains("подключите"), "{text}");
        }
        assert!(own(5).1.contains("нет доступа"));
        assert_eq!(own(112).0, "На диске кончилось место");
    }

    #[test]
    fn full_disk_is_called_a_full_disk_however_python_puts_it() {
        for said in ["OSError: [Errno 28] No space left on device", "OSError: [WinError 112] Недостаточно места на диске: 'C:\\SkalaSlides'"] {
            assert_eq!(title(Trouble::exited(1, said)), "На диске кончилось место");
        }
    }

    #[test]
    fn unknown_reason_shows_the_last_words_of_the_server() {
        let (title, text) = Trouble::Stopped(1, "первая строка\nValueError: странное".into()).story();
        assert_eq!(title, "Программа не запустилась");
        assert!(text.ends_with("ValueError: странное"));
    }
}
