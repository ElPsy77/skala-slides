//! Сервер программы: найти уже открытый, запустить свой, дождаться ответа, корректно остановить.

use std::{
    fs::{self, File},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

use serde::Deserialize;
use skala_core::win::Job;

use crate::trouble::Trouble;

const NO_WINDOW: u32 = 0x0800_0000;
/// Первый запуск бывает долгим: антивирус проверяет две сотни мегабайт новых файлов.
const PATIENCE: Duration = Duration::from_secs(120);

#[derive(Deserialize)]
struct Status {
    app: String,
    version: String,
    home: String,
}

/// Работающая программа: порт и версия.
#[derive(Debug, Clone)]
pub struct Found {
    pub port: u16,
    pub version: String,
}

pub fn home() -> PathBuf {
    std::env::var_os("SKALA_HOME").filter(|x| !x.is_empty()).map(PathBuf::from).unwrap_or_else(|| std::env::home_dir().unwrap_or_default().join("SkalaSlides"))
}

fn same_folder(a: &Path, b: &Path) -> bool {
    let plain = |p: &Path| p.components().map(|c| c.as_os_str().to_string_lossy().to_lowercase()).collect::<Vec<_>>();
    plain(a) == plain(b)
}

fn call(port: u16, method: &str, path: &str, time: Duration) -> Option<String> {
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(time)).timeout_connect(Some(Duration::from_millis(400))).proxy(None).build().into();
    let url = format!("http://127.0.0.1:{port}{path}");
    let mut answer = match method {
        "POST" => agent.post(url).send_empty(),
        _ => agent.get(url).call(),
    }
    .ok()?;
    answer.body_mut().read_to_string().ok()
}

/// Наша ли программа отвечает на этом порту и с той же ли папкой данных.
fn look(home: &Path, port: u16) -> Option<Found> {
    let s: Status = serde_json::from_str(&call(port, "GET", "/api/status", Duration::from_secs(3))?).ok()?;
    (s.app == "skala-slides" && same_folder(Path::new(&s.home), home)).then_some(Found { port, version: s.version })
}

/// Работающая программа записывает свой адрес в папку данных, а закрываясь, убирает его.
pub fn find(home: &Path) -> Option<Found> {
    let text = fs::read_to_string(home.join("address.txt")).ok()?;
    let port = text.trim().trim_end_matches('/').rsplit(':').next()?.parse().ok()?;
    look(home, port)
}

/// Просит чужую копию программы закрыться и ждёт, пока она это сделает.
pub fn ask_to_quit(home: &Path, port: u16) -> bool {
    call(port, "POST", "/api/quit", Duration::from_secs(5));
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(15) {
        if look(home, port).is_none() {
            return true;
        }
        thread::sleep(Duration::from_millis(200));
    }
    false
}

/// Папка данных есть и открывается. Её могли перенести на другой диск, оставив ссылку, а диск отключить.
pub fn usable(folder: &Path) -> Result<(), Trouble> {
    fs::create_dir_all(folder).and_then(|()| fs::read_dir(folder)).map(drop).map_err(|e| Trouble::folder(folder, e))
}

fn program() -> Result<Command, Trouble> {
    let own = std::env::current_exe().map_err(Trouble::Refused)?;
    let packed = own.with_file_name("server").join("skala-server.exe");
    if packed.is_file() {
        return Ok(Command::new(&packed));
    }
    if !cfg!(debug_assertions) {
        return Err(Trouble::Files(packed));
    }
    // Разработка: сервер из исходников, Python из окружения, которое создал install.bat.
    let python = std::env::home_dir().unwrap_or_default().join(r"SkalaSlides\venv\Scripts\python.exe");
    let mut c = Command::new(python);
    c.args(["-X", "utf8", "-B", "-m", "skala"]).current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/../../server"));
    Ok(c)
}

pub struct Server {
    child: Child,
    job: Job,
    pub found: Found,
}

impl Server {
    pub fn start(home: &Path) -> Result<Server, Trouble> {
        let logs = home.join("logs");
        usable(home)?;
        usable(&logs)?;
        let _ = fs::remove_file(home.join("address.txt"));
        let said = logs.join("start.log");
        let out = File::create(&said).map_err(|e| Trouble::folder(&logs, e))?;
        let job = Job::new(true).map_err(Trouble::Refused)?;
        let mut child = program()?
            .arg("--no-browser")
            .env("SKALA_STAY", "1")
            .env("SKALA_SHELL", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(out)
            .creation_flags(NO_WINDOW)
            .spawn()
            .map_err(Trouble::Refused)?;
        job.add(&child).map_err(Trouble::Refused)?;
        let started = Instant::now();
        loop {
            if let Some(code) = child.try_wait().map_err(Trouble::Refused)? {
                return Err(Trouble::exited(code.code().unwrap_or(-1), &fs::read_to_string(&said).unwrap_or_default()));
            }
            if let Some(found) = find(home) {
                return Ok(Server { child, job, found });
            }
            if started.elapsed() > PATIENCE {
                job.stop();
                return Err(Trouble::Silent);
            }
            thread::sleep(Duration::from_millis(40));
        }
    }

    /// Код, если сервер закрылся.
    pub fn exited(&mut self) -> Option<i32> {
        self.child.try_wait().ok().flatten().map(|c| c.code().unwrap_or(-1))
    }

    /// Просит закрыться, а через пять секунд закрывает сам. Память видеокарты освобождается вместе с процессом.
    pub fn stop(&mut self) {
        call(self.found.port, "POST", "/api/quit", Duration::from_secs(3));
        let started = Instant::now();
        while self.exited().is_none() && started.elapsed() < Duration::from_secs(5) {
            thread::sleep(Duration::from_millis(30));
        }
        self.job.stop();
        let _ = self.child.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn link_to_a_folder_that_is_gone_is_not_a_missing_program_file() {
        let place = std::env::temp_dir().join(format!("скала папка {}", std::process::id()));
        let (disk, link) = (place.join("отключённый диск"), place.join("SkalaSlides"));
        assert!(usable(&disk).is_ok(), "новую папку программа создаёт сама");
        assert!(Command::new("cmd").args(["/c", "mklink", "/J"]).arg(&link).arg(&disk).stdout(Stdio::null()).status().unwrap().success());
        assert!(usable(&link).is_ok(), "ссылка на живую папку годится");
        fs::remove_dir(&disk).unwrap();
        let answer = Server::start(&link).err().map(|t| t.story());
        fs::remove_dir(&link).unwrap();
        fs::remove_dir(&place).unwrap();
        let (title, text) = answer.expect("папки нет, а сервер запустился");
        assert_eq!(title, "Не открывается папка");
        assert_eq!(text.lines().next(), link.to_str());
    }
}
