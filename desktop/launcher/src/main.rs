//! Skala.exe: запускает рабочую версию. За новой следит и, если та не заработала, возвращает прежнюю.
//!
//!     Skala.exe                          открыть программу
//!     Skala.exe --after <номер>          то же, но сначала дождаться конца этого процесса
//!     Skala.exe --installed <версия>     установщик положил версию на место: сделать её рабочей и создать ярлыки
//!     Skala.exe --close                  попросить открытую программу закрыться и дождаться этого
//!     Skala.exe --recycle <папки>        при удалении программы: убрать папки в корзину Windows или оставить на месте
#![windows_subsystem = "windows"]

mod recycle;
mod shortcut;

use std::{
    env, fs,
    path::{Path, PathBuf},
    process::{Child, Command, ExitCode},
    thread,
    time::{Duration, Instant},
};

use skala_core::{
    LAUNCHER, Version,
    package::{Shelf, WINDOW},
    state::{Start, State},
    win::{self, Job, Only, Signal, Waited},
};

/// Столько даётся новой версии на первый запуск: антивирус может долго проверять новые файлы.
const PATIENCE: Duration = Duration::from_secs(180);
/// Рабочая версия, закрывшаяся с ошибкой так быстро, скорее всего, повреждена.
const EARLY: Duration = Duration::from_secs(6);

enum Trial {
    Works,
    /// Человек закрыл окно раньше, чем стало ясно, работает ли версия.
    Closed,
    Failed(String),
}

fn patience() -> Duration {
    env::var("SKALA_PATIENCE").ok().and_then(|s| s.parse().ok()).map_or(PATIENCE, Duration::from_secs)
}

fn open(root: &Path, shelf: &Shelf, version: &Version, more: &[(&str, &str)]) -> std::io::Result<Child> {
    let folder = shelf.folder(version);
    Command::new(folder.join(WINDOW))
        .args(env::args().skip(1).filter(|a| a == "--quit"))
        .current_dir(folder)
        .env("SKALA_ROOT", root)
        .env_remove("SKALA_TRIAL")
        .envs(more.iter().copied())
        .spawn()
}

/// Новая версия подаёт сигнал, когда показала главную страницу. До этого она на испытании.
fn watch(root: &Path, shelf: &Shelf, version: &Version) -> Trial {
    let why = root.join("why.txt");
    let _ = fs::remove_file(&why);
    let name = format!("skala-trial-{}", std::process::id());
    let start = || -> std::io::Result<(Signal, Job, Child)> {
        let (signal, job) = (Signal::create(&name)?, Job::new(false)?);
        let child = open(root, shelf, version, &[("SKALA_TRIAL", &name)])?;
        job.add(&child)?;
        Ok((signal, job, child))
    };
    let (signal, job, mut child) = match start() {
        Ok(all) => all,
        Err(e) => return Trial::Failed(format!("Windows не дала её запустить: {e}")),
    };
    let result = match win::wait(&signal, &child, patience()) {
        Waited::Signal => return Trial::Works,
        Waited::Exit => match child.wait().ok().and_then(|c| c.code()) {
            Some(0) => return Trial::Closed,
            _ => fs::read_to_string(&why).unwrap_or_else(|_| "она сразу закрылась".into()),
        },
        Waited::Timeout => {
            job.stop();
            let _ = child.wait();
            "она так и не открылась".into()
        }
    };
    Trial::Failed(result)
}

/// Имя замка, общего для запускателей одной установки.
fn lock(root: &Path, what: &str) -> String {
    format!("skala-{what}-{}", win::short_name(root))
}

/// `called`: нас позвало само окно, чтобы открыть другую версию. Тогда ждём запускателя, который ещё следит за этим окном.
/// А второй щелчок по ярлыку, пока программа открывается, лишний.
fn start(root: &Path, called: bool) -> ExitCode {
    let since = Instant::now();
    let _alone = loop {
        match Only::claim(&lock(root, "launcher")) {
            Some(only) => break only,
            None if called && since.elapsed() < Duration::from_secs(30) => thread::sleep(Duration::from_millis(50)),
            None => return ExitCode::SUCCESS,
        }
    };
    let shelf = Shelf::new(root);
    let mut state = State::load(root);
    if state.launcher != LAUNCHER {
        state.launcher = LAUNCHER;
        let _ = state.save(root);
    }
    loop {
        match state.plan(&shelf.here()) {
            Start::Trial(version) => {
                state.attempt();
                let _ = state.save(root);
                match watch(root, &shelf, &version) {
                    Trial::Works => state.commit(),
                    Trial::Closed => return ExitCode::SUCCESS,
                    Trial::Failed(why) => state.fail(&why),
                }
                let _ = state.save(root);
                if state.current.as_ref() == Some(&version) {
                    win::show_version(&version.to_string());
                    return ExitCode::SUCCESS;
                }
            }
            Start::Normal(version) => {
                if state.current.as_ref() != Some(&version) {
                    state.current = Some(version.clone()); // прежней рабочей версии на диске уже нет
                    let _ = state.save(root);
                }
                let broken = match open(root, &shelf, &version, &[]) {
                    Ok(mut child) => closed_early(&mut child),
                    Err(_) => true,
                };
                let spare = state.previous.clone().filter(|p| *p != version && shelf.here().contains(p));
                match (broken, spare) {
                    (false, _) => return ExitCode::SUCCESS,
                    (true, Some(p)) if win::ask(&format!("«Скала» не открылась.\n\nОткрыть прежнюю версию, {p}? Презентации останутся на месте.")) => {
                        state.begin(p, 0)
                    }
                    _ => {
                        win::tell("«Скала» не открылась. Установите её заново: скачайте Skala-Setup-x64.exe со страницы программы на GitHub. Презентации останутся на месте.");
                        return ExitCode::FAILURE;
                    }
                }
            }
            Start::Nothing => {
                win::tell("Файлы «Скалы» пропали. Возможно, их удалил антивирус. Установите программу заново: презентации останутся на месте.");
                return ExitCode::FAILURE;
            }
        }
    }
}

fn closed_early(child: &mut Child) -> bool {
    let started = Instant::now();
    while started.elapsed() < EARLY {
        match child.try_wait() {
            Ok(Some(code)) => return !code.success(),
            Ok(None) => thread::sleep(Duration::from_millis(100)),
            Err(_) => return false,
        }
    }
    false
}

/// Просит открытую программу закрыться и ждёт, пока она сохранит правки и остановит сервер.
fn close(root: &Path) -> ExitCode {
    let names = [lock(root, "window"), lock(root, "launcher")];
    let gone = || names.iter().all(|n| Only::claim(n).is_some());
    if gone() {
        return ExitCode::SUCCESS;
    }
    let shelf = Shelf::new(root);
    for version in shelf.here() {
        if let Ok(mut c) = Command::new(shelf.folder(&version).join(WINDOW)).arg("--quit").env("SKALA_ROOT", root).spawn() {
            let _ = c.wait();
            break;
        }
    }
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(40) {
        if gone() {
            return ExitCode::SUCCESS;
        }
        thread::sleep(Duration::from_millis(200));
    }
    ExitCode::FAILURE
}

fn installed(root: &Path, version: &str, desktop: bool) -> ExitCode {
    let Ok(version) = version.parse() else { return ExitCode::FAILURE };
    let mut state = State::load(root);
    state.installed(version);
    state.launcher = LAUNCHER;
    let saved = state.save(root).is_ok();
    let linked = shortcut::create(&root.join("Skala.exe"), desktop).is_ok();
    if saved && linked { ExitCode::SUCCESS } else { ExitCode::FAILURE }
}

fn main() -> ExitCode {
    let root: PathBuf = env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)).unwrap_or_default();
    let args: Vec<String> = env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args[..] {
        ["--close"] => close(&root),
        ["--recycle", ref folders @ ..] => {
            if recycle::recycle(folders).is_ok() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            }
        }
        ["--installed", version] => installed(&root, version, false),
        ["--installed", version, "--desktop"] => installed(&root, version, true),
        ["--after", pid] => {
            win::wait_for_exit(pid.parse().unwrap_or(0), Duration::from_secs(40));
            start(&root, true)
        }
        _ => start(&root, false),
    }
}
