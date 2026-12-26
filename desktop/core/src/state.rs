//! Какая версия рабочая, какая проверяется и что было раньше. Файл state.json рядом с Skala.exe.

use std::{
    fs, io,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use semver::Version;
use serde::{Deserialize, Serialize};

/// Новой версии даётся две попытки: первую могло прервать выключение компьютера.
const ATTEMPTS: u32 = 2;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Pending {
    pub version: Version,
    #[serde(default)]
    pub attempts: u32,
    /// Сколько презентаций видела прежняя версия. Новая обязана увидеть не меньше.
    #[serde(default)]
    pub projects: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    /// Обновились.
    Updated,
    /// Вернулись на прежнюю по просьбе человека.
    Returned,
    /// Новая не запустилась, осталась прежняя.
    Failed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Event {
    /// Секунды с 1970 года.
    pub at: u64,
    pub from: Version,
    pub to: Version,
    pub outcome: Outcome,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub why: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct State {
    pub current: Option<Version>,
    pub previous: Option<Version>,
    pub pending: Option<Pending>,
    pub failed: Vec<Version>,
    pub history: Vec<Event>,
    /// Последнее событие ещё не показали человеку.
    pub news: bool,
    /// Какой запускатель стоит сейчас.
    pub launcher: u32,
}

#[derive(Debug, PartialEq)]
pub enum Start {
    Normal(Version),
    /// Новая версия: за ней надо проследить.
    Trial(Version),
    /// Запускать нечего.
    Nothing,
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

impl State {
    fn file(root: &Path) -> PathBuf {
        root.join("state.json")
    }

    /// Файл пропал или испорчен: начинаем с чистого, версии на диске всё равно видны.
    pub fn load(root: &Path) -> State {
        fs::read_to_string(State::file(root)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    /// Пишет рядом и подменяет разом: выключение посередине оставит прежний файл целым.
    pub fn save(&self, root: &Path) -> io::Result<()> {
        let temp = root.join("state.json.new");
        let f = fs::File::create(&temp)?;
        serde_json::to_writer_pretty(&f, self)?;
        f.sync_all()?;
        drop(f);
        fs::rename(temp, State::file(root))
    }

    /// Что запускать. `here`: версии, которые лежат на диске целиком.
    pub fn plan(&self, here: &[Version]) -> Start {
        if let Some(p) = &self.pending
            && p.attempts < ATTEMPTS
            && here.contains(&p.version)
        {
            return Start::Trial(p.version.clone());
        }
        let known = [&self.current, &self.previous].into_iter().flatten().find(|v| here.contains(v));
        let any = || here.iter().filter(|v| !self.failed.contains(v)).max().or_else(|| here.iter().max());
        known.or_else(any).cloned().map_or(Start::Nothing, Start::Normal)
    }

    /// Версия готова к проверке: запустится при следующем старте.
    pub fn begin(&mut self, version: Version, projects: usize) {
        self.pending = Some(Pending { version, attempts: 0, projects });
    }

    pub fn attempt(&mut self) {
        if let Some(p) = &mut self.pending {
            p.attempts += 1;
        }
    }

    fn note(&mut self, from: Version, to: Version, outcome: Outcome, why: &str) {
        self.history.push(Event { at: now(), from, to, outcome, why: why.into() });
        self.news = true;
    }

    /// Новая версия показала, что работает.
    pub fn commit(&mut self) {
        let Some(p) = self.pending.take() else { return };
        self.failed.retain(|v| *v != p.version);
        if let Some(old) = self.current.replace(p.version.clone())
            && old != p.version
        {
            let outcome = if p.version > old { Outcome::Updated } else { Outcome::Returned };
            self.note(old.clone(), p.version, outcome, "");
            self.previous = Some(old);
        }
    }

    /// Новая версия не заработала: остаётся прежняя.
    pub fn fail(&mut self, why: &str) {
        let Some(p) = self.pending.take() else { return };
        if !self.failed.contains(&p.version) {
            self.failed.push(p.version.clone());
        }
        if let Some(old) = self.current.clone() {
            self.note(old, p.version, Outcome::Failed, why);
        }
    }

    /// Установщик положил версию на место: проверять нечего, человек поставил её сам.
    pub fn installed(&mut self, version: Version) {
        self.begin(version, 0);
        self.commit();
        self.news = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::Temp;

    fn v(s: &str) -> Version {
        s.parse().unwrap()
    }

    fn working(current: &str) -> State {
        State { current: Some(v(current)), ..State::default() }
    }

    #[test]
    fn new_version_becomes_the_working_one_only_after_it_proved_itself() {
        let mut s = working("1.2.0");
        s.begin(v("1.3.0"), 0);
        let here = [v("1.2.0"), v("1.3.0")];
        assert_eq!(s.plan(&here), Start::Trial(v("1.3.0")));
        assert_eq!(s.current, Some(v("1.2.0")));
        s.attempt();
        s.commit();
        assert_eq!((s.current.clone(), s.previous.clone()), (Some(v("1.3.0")), Some(v("1.2.0"))));
        assert_eq!(s.plan(&here), Start::Normal(v("1.3.0")));
        assert_eq!(s.history.last().unwrap().outcome, Outcome::Updated);
    }

    #[test]
    fn version_that_failed_gives_way_to_the_previous_one() {
        let mut s = working("1.2.0");
        s.begin(v("1.3.0"), 0);
        s.attempt();
        s.fail("не ответила за три минуты");
        assert_eq!(s.plan(&[v("1.2.0"), v("1.3.0")]), Start::Normal(v("1.2.0")));
        assert_eq!(s.failed, [v("1.3.0")]);
        let last = s.history.last().unwrap();
        assert_eq!((last.outcome, last.why.as_str()), (Outcome::Failed, "не ответила за три минуты"));
        assert!(s.news);
    }

    #[test]
    fn trial_cut_short_by_a_power_failure_is_repeated_once() {
        let mut s = working("1.2.0");
        s.begin(v("1.3.0"), 0);
        let here = [v("1.2.0"), v("1.3.0")];
        s.attempt();
        assert_eq!(s.plan(&here), Start::Trial(v("1.3.0")));
        s.attempt();
        assert_eq!(s.plan(&here), Start::Normal(v("1.2.0")));
    }

    #[test]
    fn return_to_an_older_version_is_called_a_return_and_forgives_it() {
        let mut s = working("1.3.0");
        s.failed.push(v("1.2.0"));
        s.begin(v("1.2.0"), 0);
        s.commit();
        assert_eq!(s.history.last().unwrap().outcome, Outcome::Returned);
        assert_eq!(s.previous, Some(v("1.3.0")));
        assert!(s.failed.is_empty());
    }

    #[test]
    fn missing_files_never_leave_a_person_without_the_program() {
        let mut s = working("1.3.0");
        s.previous = Some(v("1.2.0"));
        s.failed.push(v("1.4.0"));
        assert_eq!(s.plan(&[v("1.2.0"), v("1.1.0")]), Start::Normal(v("1.2.0")));
        assert_eq!(s.plan(&[v("1.1.0"), v("1.0.0"), v("1.4.0")]), Start::Normal(v("1.1.0")));
        assert_eq!(s.plan(&[v("1.4.0")]), Start::Normal(v("1.4.0")));
        assert_eq!(s.plan(&[]), Start::Nothing);
        s.begin(v("1.5.0"), 0);
        assert_eq!(s.plan(&[v("1.3.0")]), Start::Normal(v("1.3.0")));
    }

    #[test]
    fn broken_file_does_not_stop_the_program() {
        let t = Temp::new();
        fs::write(t.join("state.json"), "{ обрыв").unwrap();
        assert_eq!(State::load(&t), State::default());
        assert_eq!(State::load(&t).plan(&[v("1.2.0")]), Start::Normal(v("1.2.0")));
    }

    #[test]
    fn state_survives_a_restart() {
        let t = Temp::new();
        let mut s = working("1.2.0");
        s.begin(v("1.3.0-beta.4"), 0);
        s.save(&t).unwrap();
        s.attempt();
        s.save(&t).unwrap();
        assert_eq!(State::load(&t), s);
        assert_eq!(fs::read_dir(&*t).unwrap().count(), 1);
    }

    #[test]
    fn installer_sets_the_version_without_a_trial() {
        let mut s = working("1.2.0");
        s.installed(v("1.3.0"));
        assert_eq!((s.current.clone(), s.previous.clone(), s.news), (Some(v("1.3.0")), Some(v("1.2.0")), false));
        s.installed(v("1.3.0"));
        assert_eq!((s.previous.clone(), s.history.len()), (Some(v("1.2.0")), 1));
    }
}
