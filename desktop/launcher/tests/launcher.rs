//! Настоящий Skala.exe и поддельные версии: что увидит человек, если новая версия не заработала.

use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::atomic::{AtomicU32, Ordering},
    time::Instant,
};

use skala_core::state::{Outcome, State};

struct Install(PathBuf);

impl Install {
    fn new(versions: &[(&str, &str)]) -> Install {
        static N: AtomicU32 = AtomicU32::new(0);
        let root = std::env::temp_dir().join(format!("скала запуск {}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
        for (version, behave) in versions {
            let folder = root.join("versions").join(version);
            fs::create_dir_all(&folder).unwrap();
            fs::copy(fake(), folder.join("Skala.exe")).unwrap();
            fs::write(folder.join("files.json"), "{}").unwrap();
            fs::write(folder.join("behave.txt"), behave).unwrap();
        }
        fs::copy(env!("CARGO_BIN_EXE_skala-launcher"), root.join("Skala.exe")).unwrap();
        let first = versions[0].0.parse().unwrap();
        State { current: Some(first), ..State::default() }.save(&root).unwrap();
        Install(root)
    }

    fn begin(&self, version: &str) {
        let mut s = State::load(&self.0);
        s.begin(version.parse().unwrap(), 0);
        s.save(&self.0).unwrap();
    }

    fn open(&self) -> State {
        assert!(Command::new(self.0.join("Skala.exe")).env("SKALA_PATIENCE", "2").status().unwrap().success());
        State::load(&self.0)
    }

    fn log(&self, version: &str) -> String {
        fs::read_to_string(self.0.join("versions").join(version).join("log.txt")).unwrap_or_default().replace('\n', " ").trim().into()
    }
}

impl Drop for Install {
    fn drop(&mut self) {
        for _ in 0..40 {
            if fs::remove_dir_all(&self.0).is_ok() || !self.0.exists() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    }
}

fn fake() -> PathBuf {
    let bin = Path::new(env!("CARGO_BIN_EXE_skala-launcher"));
    let deps = bin.ancestors().find(|p| p.join("examples").is_dir()).unwrap();
    deps.join("examples").join("fake.exe")
}

fn current(s: &State) -> String {
    s.current.as_ref().unwrap().to_string()
}

#[test]
fn new_version_that_opened_becomes_the_working_one() {
    let i = Install::new(&[("1.2.0", "работает"), ("1.3.0", "работает")]);
    i.begin("1.3.0");
    let s = i.open();
    assert_eq!((current(&s), s.pending.is_none(), s.history[0].outcome), ("1.3.0".into(), true, Outcome::Updated));
    assert_eq!((i.log("1.3.0"), i.log("1.2.0")), ("испытание".into(), String::new()));
    i.open();
    assert_eq!(i.log("1.3.0"), "испытание запуск");
}

#[test]
fn version_that_crashes_is_replaced_by_the_previous_one_at_once() {
    let i = Install::new(&[("1.2.0", "работает"), ("1.3.0", "объяснила")]);
    i.begin("1.3.0");
    let s = i.open();
    assert_eq!((current(&s), i.log("1.2.0")), ("1.2.0".into(), "запуск".into()));
    assert_eq!((s.history[0].outcome, s.history[0].why.as_str()), (Outcome::Failed, "нет нужной библиотеки"));
    assert_eq!(s.failed.len(), 1);
}

#[test]
fn version_that_hangs_is_stopped_and_replaced() {
    let i = Install::new(&[("1.2.0", "работает"), ("1.3.0", "зависла")]);
    i.begin("1.3.0");
    let started = Instant::now();
    let s = i.open();
    assert_eq!((current(&s), i.log("1.2.0")), ("1.2.0".into(), "запуск".into()));
    assert!(started.elapsed().as_secs() < 20);
    fs::remove_file(i.0.join("versions/1.3.0/Skala.exe")).unwrap(); // файл свободен: процесс действительно остановлен
}

#[test]
fn window_closed_too_early_does_not_blame_the_version() {
    let i = Install::new(&[("1.2.0", "работает"), ("1.3.0", "закрыли")]);
    i.begin("1.3.0");
    let s = i.open();
    assert!(s.failed.is_empty() && s.pending.is_some());
    assert_eq!(current(&s), "1.2.0");
}

#[test]
fn deleted_version_is_replaced_by_the_one_that_is_left() {
    let i = Install::new(&[("1.3.0", "работает"), ("1.2.0", "работает")]);
    fs::remove_dir_all(i.0.join("versions/1.3.0")).unwrap();
    assert_eq!((current(&i.open()), i.log("1.2.0")), ("1.2.0".into(), "запуск".into()));
}

#[test]
fn version_changed_in_the_first_seconds_still_opens() {
    // Первый запускатель ещё следит за окном, а второго уже позвали открыть другую версию.
    let i = Install::new(&[("1.2.0", "обновляется"), ("1.3.0", "работает")]);
    i.open();
    let started = Instant::now();
    while i.log("1.3.0").is_empty() && started.elapsed().as_secs() < 10 {
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    assert_eq!(i.log("1.3.0"), "испытание");
    std::thread::sleep(std::time::Duration::from_millis(800));
    assert_eq!(current(&State::load(&i.0)), "1.3.0");
}

#[test]
fn nothing_is_open_so_there_is_nothing_to_close() {
    let i = Install::new(&[("1.2.0", "работает")]);
    assert!(Command::new(i.0.join("Skala.exe")).arg("--close").status().unwrap().success());
    assert_eq!(i.log("1.2.0"), "");
}

/// Папка с одним файлом во временной папке. Имя неповторимо: по нему её ищем в корзине.
fn copies() -> PathBuf {
    static N: AtomicU32 = AtomicU32::new(0);
    let folder = std::env::temp_dir().join(format!("скала копии {}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
    fs::create_dir_all(folder.join("песня")).unwrap();
    fs::write(folder.join("песня/20261227.json"), "{}").unwrap();
    folder
}

/// Достаёт папку из корзины: рядом с каждой удалённой $R… Windows хранит запись $I… с прежним путём. После проверки в корзине чисто.
fn take_from_bin(folder: &Path) -> Option<usize> {
    let name = folder.file_name()?.to_str()?;
    let bin = format!(r"{}\$Recycle.Bin", folder.components().next()?.as_os_str().to_str()?);
    let all = fs::read_dir(bin).ok()?.flatten().flat_map(|own| fs::read_dir(own.path()).into_iter().flatten().flatten()).map(|f| f.path());
    all.filter(|f| f.file_name().is_some_and(|n| n.to_string_lossy().starts_with("$I"))).find_map(|note| {
        let was: Vec<u16> = fs::read(&note).ok()?.get(28..)?.as_chunks().0.iter().map(|c| u16::from_le_bytes(*c)).take_while(|c| *c != 0).collect();
        let thing = note.with_file_name(note.file_name()?.to_string_lossy().replacen("$I", "$R", 1));
        if !String::from_utf16_lossy(&was).ends_with(name) {
            return None;
        }
        let found = fs::read_dir(thing.join("песня")).map_or(0, Iterator::count);
        let _ = (fs::remove_dir_all(thing), fs::remove_file(note));
        Some(found)
    })
}

fn recycle(folders: &[&Path]) -> bool {
    Command::new(env!("CARGO_BIN_EXE_skala-launcher")).arg("--recycle").args(folders).status().unwrap().success()
}

#[test]
fn copies_go_to_the_recycle_bin_whole() {
    let (one, two, absent) = (copies(), copies(), std::env::temp_dir().join("скала такой папки нет"));
    assert!(recycle(&[&one, &absent, &two]));
    assert!(!one.exists() && !two.exists());
    assert_eq!((take_from_bin(&one), take_from_bin(&two)), (Some(1), Some(1)));
}

#[test]
fn copies_that_the_bin_does_not_take_stay_where_they_are() {
    // У папок в сети корзины нет: обычное удаление стёрло бы их навсегда. Сюда же попадают флешки и выключенная корзина.
    let folder = copies();
    let path = folder.to_str().unwrap();
    let network = PathBuf::from(format!(r"\\127.0.0.1\{}$\{}", &path[..1], &path[3..]));
    if network.exists() {
        assert!(!recycle(&[&network]));
        assert!(folder.join("песня/20261227.json").exists());
    } else {
        eprintln!("пропущено: свой диск по сети виден только администратору");
    }
    fs::remove_dir_all(folder).unwrap();
}
