//! Обновления и история версий: что показать человеку, скачать, проверить и передать запускателю.

use std::{
    fs, io,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
};

use serde::Serialize;
use skala_core::{
    DATA_FORMAT, LAUNCHER, Result, Trouble, Version, copies,
    feed::{Channel, Feed, Release},
    fetch::Source,
    package::Shelf,
    seal::Keys,
    state::{Event, State, now},
    win,
};

use crate::{save, settings::Settings};

/// Сам, без просьбы человека, список версий читаем не чаще, чем раз в шесть часов.
const REST: u64 = 6 * 3600;

pub fn version() -> Version {
    option_env!("SKALA_VERSION").unwrap_or(env!("CARGO_PKG_VERSION")).parse().expect("номер версии")
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Phase {
    #[default]
    Idle,
    /// Узнаём, что нового.
    Looking,
    /// Скачиваем и проверяем.
    Getting {
        version: Version,
        done: u64,
        total: u64,
        checking: bool,
    },
    /// Версия на диске, проверена, можно переключаться.
    Ready {
        version: Version,
    },
    Trouble {
        text: String,
    },
}

/// Строка в истории версий.
#[derive(Serialize)]
pub struct Row {
    #[serde(flatten)]
    release: Release,
    /// Лежит на диске: интернет не нужен.
    here: bool,
    current: bool,
    /// Не запустилась на этом компьютере.
    failed: bool,
    /// Прочитает нынешние презентации.
    fits: bool,
}

#[derive(Serialize)]
pub struct Answer {
    phase: Phase,
    current: Version,
    /// Обновления возможны: программа установлена, и в неё вшит открытый ключ.
    enabled: bool,
    channel: Channel,
    check: bool,
    checked: u64,
    offer: Option<Version>,
    rows: Vec<Row>,
}

pub struct Updates {
    /// Папка установки. Нет её: программу запустили из исходников.
    pub root: Option<PathBuf>,
    home: PathBuf,
    keys: Keys,
    source: Source,
    phase: Mutex<Phase>,
    stop: AtomicBool,
    feed: Mutex<Feed>,
    checked: AtomicU64,
}

impl Updates {
    pub fn new(root: Option<PathBuf>, home: &Path) -> Updates {
        let keys = Keys::built_in();
        // Прошлый список нужен без интернета: в нём описания версий. Подпись проверяем и у него.
        let feed = fs::read_to_string(home.join("updates/versions.json")).ok().and_then(|t| Feed::open(&t, &keys).ok()).unwrap_or_default();
        Updates {
            root,
            home: home.into(),
            keys,
            source: Source::built_in(),
            phase: Mutex::default(),
            stop: AtomicBool::new(false),
            feed: Mutex::new(feed),
            checked: AtomicU64::new(0),
        }
    }

    fn enabled(&self) -> bool {
        self.root.is_some() && !self.keys.is_empty()
    }

    fn set(&self, phase: Phase) {
        *self.phase.lock().unwrap() = phase;
    }

    fn state(&self) -> State {
        self.root.as_deref().map(State::load).unwrap_or_default()
    }

    /// Событие, о котором человеку ещё не сказали: обновились, вернулись, не получилось.
    pub fn news(&self) -> Option<Event> {
        let s = self.state();
        s.news.then(|| s.history.last().cloned()).flatten()
    }

    pub fn news_seen(&self) {
        if let Some(root) = &self.root {
            let mut s = State::load(root);
            if s.news {
                s.news = false;
                let _ = s.save(root);
            }
        }
    }

    pub fn answer(&self, settings: &Settings) -> Answer {
        let (state, current, feed) = (self.state(), version(), self.feed.lock().unwrap().clone());
        let shelf = self.root.as_deref().map(Shelf::new);
        let here = shelf.as_ref().map(Shelf::here).unwrap_or_default();
        let mut releases = feed.releases.clone();
        for v in &here {
            if feed.find(v).is_none()
                && let Some(p) = shelf.as_ref().and_then(|s| s.about(v))
            {
                releases.push(Release { version: p.version, channel: p.channel, date: p.date, notes: String::new(), size: 0, sha256: String::new(), data: p.data });
            }
        }
        releases.sort_by(|a, b| b.version.cmp(&a.version));
        let rows = releases.into_iter().map(|release| Row {
            here: here.contains(&release.version),
            current: release.version == current,
            failed: state.failed.contains(&release.version),
            fits: release.data >= DATA_FORMAT,
            release,
        });
        Answer {
            phase: self.phase.lock().unwrap().clone(),
            enabled: self.enabled(),
            channel: settings.channel,
            check: settings.check,
            checked: self.checked.load(Ordering::Relaxed),
            offer: feed.newer(&current, settings.channel, &state.failed).filter(|_| self.enabled()).map(|r| r.version.clone()),
            rows: rows.collect(),
            current,
        }
    }

    /// Узнаёт, что нового. `asked`: человек нажал кнопку, поэтому о неудаче надо сказать.
    pub fn look(&self, asked: bool) {
        if !self.enabled() || (!asked && self.checked.load(Ordering::Relaxed) + REST > now()) {
            return;
        }
        {
            let mut phase = self.phase.lock().unwrap();
            if matches!(*phase, Phase::Looking | Phase::Getting { .. } | Phase::Ready { .. }) {
                return;
            }
            *phase = Phase::Looking;
        }
        self.set(match self.refresh() {
            Ok(()) => Phase::Idle,
            Err(e) => self.trouble(&e).filter(|_| asked).unwrap_or_default(), // сама о неудаче не говорит: без интернета программа работает дальше
        });
    }

    /// Человеку: что делать. В журнал: точная причина.
    fn trouble(&self, e: &Trouble) -> Option<Phase> {
        crate::log::write(&self.home, &format!("обновление: {e:?}"));
        (!matches!(e, Trouble::Stopped)).then(|| Phase::Trouble { text: e.to_string() })
    }

    fn refresh(&self) -> Result<()> {
        let text = self.source.text(&self.source.list())?;
        let new = Feed::open(&text, &self.keys)?;
        let mut known = self.feed.lock().unwrap();
        if new.number >= known.number {
            fs::create_dir_all(self.home.join("updates"))?;
            fs::write(self.home.join("updates/versions.json"), text)?;
            *known = new;
        }
        self.checked.store(now(), Ordering::Relaxed);
        Ok(())
    }

    /// Занимает место под подготовку версии. Ответ сразу виден странице, а сама работа идёт в другом потоке.
    pub fn claim(&self, version: &Version) -> bool {
        let mut phase = self.phase.lock().unwrap();
        if matches!(*phase, Phase::Looking | Phase::Getting { .. }) {
            return false;
        }
        *phase = Phase::Getting { version: version.clone(), done: 0, total: 0, checking: false };
        self.stop.store(false, Ordering::Relaxed);
        true
    }

    /// Готовит версию: ту, что уже на диске, проверяет, остальные скачивает и распаковывает.
    pub fn get(&self, version: &Version) {
        self.set(match self.prepare(version) {
            Ok(()) => Phase::Ready { version: version.clone() },
            Err(e) => self.trouble(&e).unwrap_or_default(),
        });
    }

    fn prepare(&self, version: &Version) -> Result<()> {
        let root = self.root.as_deref().filter(|_| self.enabled()).ok_or(Trouble::Signature)?;
        let shelf = Shelf::new(root);
        let step = |checking: bool| {
            move |done: u64, total: u64| {
                self.set(Phase::Getting { version: version.clone(), done, total, checking });
                !self.stop.load(Ordering::Relaxed)
            }
        };
        let release = self.feed.lock().unwrap().find(version).cloned();
        if shelf.here().contains(version) {
            match (shelf.check(version, &self.keys, &mut step(true)), &release) {
                (Err(Trouble::Damaged(_) | Trouble::Disk(_)), Some(_)) => {} // испорчена на диске: скачаем заново
                (result, _) => return result.and_then(|p| fits(p.data)),
            }
        }
        let r = release.ok_or(Trouble::Damaged("её нет в списке".into()))?;
        fits(r.data)?;
        let need = r.size * 5; // архив и всё, что из него распакуется
        if let Some(free) = win::free_space(root).filter(|free| *free < need) {
            return Err(Trouble::Space { need, free });
        }
        let archive = self.home.join("updates").join(format!("Skala-{version}-x64.zip"));
        self.sweep(&archive);
        self.source.file(&self.source.archive(version), &archive, r.size, &r.sha256, &mut step(false))?;
        let unpacked = shelf.unpack(&archive, version, &self.keys, &mut step(true));
        let _ = fs::remove_file(&archive);
        unpacked.map(|_| ())
    }

    /// Недокачанные архивы других версий: к ним уже не вернутся, а места они занимают много.
    fn sweep(&self, keep: &Path) {
        for f in fs::read_dir(self.home.join("updates")).into_iter().flatten().flatten() {
            let (name, path) = (f.file_name().to_string_lossy().into_owned(), f.path());
            if name.starts_with("Skala-") && path.file_stem() != keep.file_stem() {
                let _ = fs::remove_file(path);
            }
        }
    }

    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
        let mut phase = self.phase.lock().unwrap();
        if matches!(*phase, Phase::Ready { .. } | Phase::Trouble { .. }) {
            *phase = Phase::Idle;
        }
    }

    /// Всё готово к смене версии: копия презентаций сделана, запускатель знает, что проверять.
    pub fn schedule(&self, version: &Version, projects: usize) -> Result<()> {
        let Some(root) = &self.root else { return Err(Trouble::Signature) };
        if !matches!(&*self.phase.lock().unwrap(), Phase::Ready { version: v } if v == version) {
            return Err(Trouble::Damaged("версия не подготовлена".into()));
        }
        copies::keep(&self.home, &win::stamp(), &crate::updates::version(), version)?;
        let mut state = State::load(root);
        state.current.get_or_insert_with(crate::updates::version);
        state.begin(version.clone(), projects);
        state.save(root)?;
        Ok(())
    }

    /// Запускатель дождётся конца этого окна и откроет нужную версию.
    pub fn hand_over(&self) -> io::Result<()> {
        let Some(root) = &self.root else { return Ok(()) };
        Command::new(root.join("Skala.exe")).args(["--after", &std::process::id().to_string()]).spawn().map(|_| ())
    }

    /// Запускатель обновляется вместе с программой, но только на более новый: старая версия его не откатывает.
    /// Делаем это при закрытии: в это время сам он уже не работает и файл свободен.
    pub fn refresh_launcher(&self) {
        let Some(root) = self.root.as_deref().filter(|r| State::load(r).launcher < LAUNCHER) else { return };
        let (own, new) = (Shelf::new(root).folder(&crate::updates::version()).join("launcher.exe"), root.join("Skala.new.exe"));
        if fs::copy(own, &new).is_ok() && fs::rename(&new, root.join("Skala.exe")).is_ok() {
            let mut s = State::load(root);
            s.launcher = LAUNCHER;
            let _ = s.save(root);
        }
    }

    /// Программа удаления всегда от той версии, которая работает: только она знает, что эта версия оставляет после себя.
    pub fn refresh_remover(&self) {
        let Some(root) = &self.root else { return };
        let (own, there) = (Shelf::new(root).folder(&version()).join("uninstall.bin"), root.join("uninstall.exe"));
        if let Ok(own) = fs::read(own)
            && fs::read(&there).ok().as_ref() != Some(&own)
        {
            let _ = save::replace(&there, &own);
        }
    }

    pub fn remove(&self, version: &Version) -> Result<()> {
        let Some(root) = self.root.as_deref().filter(|_| *version != crate::updates::version()) else { return Ok(()) };
        Shelf::new(root).remove(version)?;
        Ok(())
    }
}

fn fits(data: u32) -> Result<()> {
    if data >= DATA_FORMAT { Ok(()) } else { Err(Trouble::Data) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remover_comes_with_the_version() {
        let root = std::env::temp_dir().join(format!("скала удаление {}", std::process::id()));
        let own = Shelf::new(&root).folder(&version());
        fs::create_dir_all(&own).unwrap();
        let updates = Updates::new(Some(root.clone()), &root);
        let after = |there: &str| {
            fs::write(root.join("uninstall.exe"), there).unwrap();
            updates.refresh_remover();
            (fs::read_to_string(root.join("uninstall.exe")).unwrap(), fs::read_dir(&root).unwrap().count())
        };
        let absent = after("прежняя"); // в папке версии её нет: прежнюю не трогаем
        fs::write(own.join("uninstall.bin"), "новая").unwrap();
        let fresh = after("прежняя");
        fs::remove_dir_all(&root).unwrap();
        assert_eq!((absent, fresh), (("прежняя".to_owned(), 2), ("новая".to_owned(), 2)));
    }
}
