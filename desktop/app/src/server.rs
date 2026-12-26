//! Сервер программы: найти уже открытый, запустить свой, дождаться ответа, корректно остановить.

use std::{
    fs::{self, File},
    io,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

use serde::Deserialize;
use skala_core::win::Job;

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

#[derive(Debug)]
pub enum Trouble {
    /// Файлов сервера нет на месте.
    Files(PathBuf),
    /// Сервер закрылся сам: код и последнее, что он успел сказать.
    Stopped(i32, String),
    /// Сервер работает, но молчит.
    Silent,
    /// Windows не дала его запустить.
    Refused(io::Error),
}

pub fn home() -> PathBuf {
    std::env::var_os("SKALA_HOME")
        .filter(|x| !x.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::home_dir().unwrap_or_default().join("SkalaSlides"))
}

fn same_folder(a: &Path, b: &Path) -> bool {
    let plain = |p: &Path| p.components().map(|c| c.as_os_str().to_string_lossy().to_lowercase()).collect::<Vec<_>>();
    plain(a) == plain(b)
}

fn call(port: u16, method: &str, path: &str, time: Duration) -> Option<String> {
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(time)).proxy(None).build().into();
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

/// Просит программу закрыться и ждёт, пока она это сделает.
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

fn program() -> Result<Command, Trouble> {
    let own = std::env::current_exe().map_err(Trouble::Refused)?;
    let packed = own.with_file_name("server").join("skala-server.exe");
    if packed.is_file() {
        let mut c = Command::new(&packed);
        c.current_dir(packed.with_file_name(""));
        return Ok(c);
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
        fs::create_dir_all(&logs).map_err(Trouble::Refused)?;
        let _ = fs::remove_file(home.join("address.txt"));
        let said = logs.join("start.log");
        let out = File::create(&said).map_err(Trouble::Refused)?;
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
                let text = fs::read_to_string(&said).unwrap_or_default();
                return Err(Trouble::Stopped(code.code().unwrap_or(-1), text.trim().to_owned()));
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
