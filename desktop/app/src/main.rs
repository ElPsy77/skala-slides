//! Окно «Скалы»: поднимает сервер, показывает его страницы, выводит слайды на проектор.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod hall;
mod log;
mod server;
mod window;

use std::{
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU16, Ordering},
    },
    thread,
    time::Duration,
};

use serde::Serialize;
use tauri::{AppHandle, Manager, RunEvent, State};

use server::{Server, Trouble};

/// Что показывает страница запуска. Кнопка: имя действия и надпись.
#[derive(Clone, Default, Serialize)]
struct Splash {
    title: String,
    text: String,
    actions: Vec<(&'static str, &'static str)>,
}

pub struct Shell {
    pub home: PathBuf,
    pub port: Arc<AtomicU16>,
    server: Mutex<Option<Server>>,
    splash: Mutex<Splash>,
    leaving: AtomicBool,
}

impl Shell {
    pub fn port(&self) -> u16 {
        self.port.load(Ordering::Relaxed)
    }

    fn log(&self, text: &str) {
        log::write(&self.home, text);
    }

    fn say(&self, title: &str, text: &str, actions: &[(&'static str, &'static str)]) {
        *self.splash.lock().unwrap() = Splash { title: title.into(), text: text.into(), actions: actions.into() };
    }
}

#[tauri::command]
fn splash(shell: State<'_, Shell>) -> Splash {
    shell.splash.lock().unwrap().clone()
}

#[tauri::command]
fn splash_action(app: AppHandle, name: String) {
    match name.as_str() {
        "retry" => begin(&app),
        _ => leave(&app),
    }
}

#[tauri::command]
async fn open_hall(app: AppHandle, id: String, whole: bool) -> Result<bool, String> {
    hall::open(&app, &id, whole).map_err(|e| e.to_string())
}

#[tauri::command]
async fn close_hall(app: AppHandle) {
    hall::close(&app);
}

#[tauri::command]
fn quit(app: AppHandle) {
    leave(&app);
}

/// Поднимает сервер и, когда он ответит, открывает его страницу.
fn begin(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || {
        let shell = app.state::<Shell>();
        shell.say("", "Открываю программу…", &[]);
        match Server::start(&shell.home) {
            Ok(server) => {
                let port = server.found.port;
                shell.log(&format!("сервер {} отвечает на порту {port}", server.found.version));
                shell.port.store(port, Ordering::Relaxed);
                *shell.server.lock().unwrap() = Some(server);
                if let Some(w) = app.get_webview_window(window::LABEL) {
                    // Замена, а не переход: «назад» не должно возвращать на страницу запуска.
                    let _ = w.eval(format!("location.replace('http://127.0.0.1:{port}/')"));
                }
            }
            Err(t) => {
                shell.log(&format!("сервер не запустился: {t:?}"));
                let text = match t {
                    Trouble::Files(path) => format!("Нет файла {}", path.display()),
                    Trouble::Stopped(code, text) => format!("{code}: {text}"),
                    Trouble::Silent => "Программа не ответила".into(),
                    Trouble::Refused(e) => e.to_string(),
                };
                shell.say("Программа не запустилась", &text, &[("retry", "Попробовать снова"), ("quit", "Закрыть")]);
            }
        }
    });
}

/// Закрывает программу: окна исчезают сразу, сервер останавливается следом.
fn leave(app: &AppHandle) {
    let shell = app.state::<Shell>();
    if shell.leaving.swap(true, Ordering::Relaxed) {
        return;
    }
    hall::close(app);
    if let Some(w) = app.get_webview_window(window::LABEL) {
        let _ = w.hide();
    }
    let app = app.clone();
    thread::spawn(move || {
        let shell = app.state::<Shell>();
        if let Some(mut s) = shell.server.lock().unwrap().take() {
            s.stop();
        }
        shell.log("программа закрыта");
        app.exit(0);
    });
}

fn main() {
    let shell = Shell {
        home: server::home(),
        port: Arc::new(AtomicU16::new(0)),
        server: Mutex::default(),
        splash: Mutex::default(),
        leaving: AtomicBool::new(false),
    };
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| window::show(app)))
        .manage(shell)
        .invoke_handler(tauri::generate_handler![splash, splash_action, open_hall, close_hall, quit])
        .setup(|app| {
            window::open(app.handle())?;
            begin(app.handle());
            Ok(())
        })
        .on_window_event(|w, event| {
            if w.label() == window::LABEL && let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                leave(w.app_handle());
            }
        })
        .build(tauri::generate_context!())
        .expect("окно не создаётся")
        .run(|_, event| if let RunEvent::Exit = event { thread::sleep(Duration::ZERO) });
}
