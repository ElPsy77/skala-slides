//! Окно «Скалы»: поднимает сервер, показывает его страницы, выводит слайды на проектор, обновляется.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod hall;
mod log;
mod save;
mod server;
mod settings;
mod taskbar;
mod trouble;
mod updates;
mod window;

use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU16, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;
use skala_core::{
    Version,
    feed::Channel,
    state::{Event, State as Versions},
    win::{self, Only, Signal},
};
use tauri::{AppHandle, Manager, State, WindowEvent, ipc::Request};

use server::Server;
use settings::Settings;
use trouble::Trouble;
use updates::{Answer, Updates};

type Actions = &'static [(&'static str, &'static str)];

/// Что показывает страница запуска. Действие: имя и надпись на кнопке.
#[derive(Clone, Default, Serialize)]
struct Splash {
    title: String,
    text: String,
    actions: Vec<(&'static str, &'static str)>,
}

pub struct Shell {
    pub home: PathBuf,
    pub port: Arc<AtomicU16>,
    pub settings: Mutex<Settings>,
    pub updates: Updates,
    /// Последний файл, который человек сохранил.
    pub saved: Mutex<Option<PathBuf>>,
    server: Mutex<Option<Server>>,
    splash: Mutex<Splash>,
    /// Занят, пока программа открывается.
    starting: Mutex<()>,
    /// Сигнал, которого ждёт запускатель, пока версия на испытании.
    trial: Mutex<Option<String>>,
    leaving: AtomicBool,
    /// Страница услышала просьбу закрыться и занимается этим сама.
    heard: AtomicBool,
}

impl Shell {
    pub fn port(&self) -> u16 {
        self.port.load(Ordering::Relaxed)
    }

    fn log(&self, text: &str) {
        log::write(&self.home, text);
    }

    fn say(&self, title: &str, text: &str, actions: Actions) {
        *self.splash.lock().unwrap() = Splash { title: title.into(), text: text.into(), actions: actions.into() };
    }
}

/// Версия на испытании не разговаривает с человеком: она объясняет запускателю, что не так, и уступает место прежней.
fn give_up_trial(app: &AppHandle, why: &str) {
    let shell = app.state::<Shell>();
    if shell.trial.lock().unwrap().is_some() {
        if let Some(root) = &shell.updates.root {
            let _ = fs::write(root.join("why.txt"), why);
        }
        window::end(app);
        std::process::exit(3);
    }
}

// --- страница запуска ------------------------------------------------------------
#[tauri::command]
fn splash(shell: State<'_, Shell>) -> Splash {
    shell.splash.lock().unwrap().clone()
}

#[tauri::command]
fn splash_action(app: AppHandle, name: String) {
    match name.as_str() {
        "retry" => begin(&app, false),
        "take" => begin(&app, true),
        "log" => open(&app.state::<Shell>().home.join("logs")),
        "folder" => open(&app.state::<Shell>().home),
        _ => leave(&app, None),
    }
}

// --- программа ----------------------------------------------------------------------
#[derive(Serialize)]
struct About {
    version: Version,
    installed: bool,
    news: Option<Event>,
}

#[tauri::command]
fn about(shell: State<'_, Shell>) -> About {
    About { version: updates::version(), installed: shell.updates.root.is_some(), news: shell.updates.news() }
}

/// Главная страница открылась и прочитала презентации. Если версия на испытании, теперь она рабочая.
/// `projects`: сколько презентаций видно. Стало меньше, чем при прежней версии: эта не годится.
#[tauri::command]
async fn ready(app: AppHandle, projects: usize) {
    let shell = app.state::<Shell>();
    let before = shell.updates.root.as_deref().and_then(|r| Versions::load(r).pending).map_or(0, |p| p.projects);
    if projects < before {
        shell.log(&format!("видно презентаций: {projects}, а было {before}"));
        give_up_trial(&app, "она видит не все ваши презентации");
    }
    let Some(name) = shell.trial.lock().unwrap().take() else { return };
    Signal::send(&name);
    shell.log("новая версия работает");
    // Запускатель записывает это на диск. Ждём его, чтобы страница сразу узнала новость.
    let started = Instant::now();
    while shell.updates.root.as_deref().is_some_and(|r| Versions::load(r).pending.is_some()) && started.elapsed() < Duration::from_secs(5) {
        thread::sleep(Duration::from_millis(50));
    }
}

#[tauri::command]
fn news_seen(shell: State<'_, Shell>) {
    shell.updates.news_seen();
}

#[tauri::command]
fn closing(shell: State<'_, Shell>) {
    shell.heard.store(true, Ordering::Relaxed);
}

#[tauri::command]
fn quit(app: AppHandle) {
    leave(&app, None);
}

/// Новый движок для видеокарты подхватывается только при запуске сервера.
#[tauri::command]
fn restart_server(app: AppHandle) {
    let shell = app.state::<Shell>();
    shell.say("", "Перезапускаю программу…", &[]);
    window::splash(&app);
    let app = app.clone();
    thread::spawn(move || {
        if let Some(mut s) = app.state::<Shell>().server.lock().unwrap().take() {
            s.stop();
        }
        begin(&app, false);
    });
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
async fn save_file(app: AppHandle, request: Request<'_>) -> Result<Option<String>, String> {
    save::save(&app, &request)
}

#[tauri::command]
fn show_saved(app: AppHandle) {
    save::show(&app);
}

fn open(folder: &Path) {
    let _ = Command::new("explorer.exe").arg(folder).spawn();
}

const PROJECT: &str = "https://github.com/ElPsy77/skala-slides";

/// Только известные папки и страница проекта: страница называет их по имени, а не по пути или адресу.
#[tauri::command]
fn open_folder(shell: State<'_, Shell>, name: String) {
    match (name.as_str(), &shell.updates.root) {
        ("data", _) => open(&shell.home),
        ("logs", _) => open(&shell.home.join("logs")),
        ("project", _) => open(Path::new(PROJECT)), // адрес Проводник отдаёт обычному браузеру
        ("licenses", Some(root)) => open(&root.join("versions").join(updates::version().to_string()).join("licenses")),
        _ => {}
    }
}

#[tauri::command]
fn zoom(app: AppHandle, step: i32) -> f64 {
    let shell = app.state::<Shell>();
    let mut s = shell.settings.lock().unwrap();
    s.zoom = if step == 0 { 1.0 } else { (s.zoom + 0.1 * f64::from(step.signum())).clamp(0.6, 2.0) };
    if let Some(w) = app.get_webview_window(window::LABEL) {
        let _ = w.set_zoom(s.zoom);
    }
    s.save(&shell.home);
    s.zoom
}

#[tauri::command]
fn settings(shell: State<'_, Shell>, channel: Option<Channel>, check: Option<bool>) -> Answer {
    {
        let mut s = shell.settings.lock().unwrap();
        s.channel = channel.unwrap_or(s.channel);
        s.check = check.unwrap_or(s.check);
        s.save(&shell.home);
    }
    updates(shell)
}

// --- обновления -----------------------------------------------------------------------
#[tauri::command]
fn updates(shell: State<'_, Shell>) -> Answer {
    shell.updates.answer(&shell.settings.lock().unwrap().clone())
}

/// Отвечает, когда список версий прочитан или стало ясно, что это не получится.
#[tauri::command]
async fn updates_check(app: AppHandle, asked: bool) {
    let shell = app.state::<Shell>();
    let wanted = asked || shell.settings.lock().unwrap().check;
    if wanted {
        shell.updates.look(asked);
    }
}

#[tauri::command]
fn updates_get(app: AppHandle, version: Version) {
    if !app.state::<Shell>().updates.claim(&version) {
        return;
    }
    thread::spawn(move || {
        let shell = app.state::<Shell>();
        shell.log(&format!("готовлю версию {version}"));
        shell.updates.get(&version);
    });
}

#[tauri::command]
fn updates_stop(shell: State<'_, Shell>) {
    shell.updates.stop();
}

#[tauri::command]
fn updates_remove(shell: State<'_, Shell>, version: Version) -> Result<(), String> {
    shell.updates.remove(&version).map_err(|e| e.to_string())
}

/// Страница уже сохранила правки. Отсюда программа закрывается, а запускатель открывает другую версию.
#[tauri::command]
async fn updates_apply(app: AppHandle, version: Version, projects: usize) -> Result<(), String> {
    let shell = app.state::<Shell>();
    shell.updates.schedule(&version, projects).map_err(|e| e.to_string())?;
    shell.log(&format!("перехожу на версию {version}"));
    leave(&app, Some(version));
    Ok(())
}

// --- запуск и закрытие --------------------------------------------------------------------
/// Поднимает сервер и, когда он ответит, открывает его страницу.
/// `take`: программа открыта в браузере, и человек согласился закрыть ту копию.
fn begin(app: &AppHandle, take: bool) {
    let app = app.clone();
    thread::spawn(move || {
        let shell = app.state::<Shell>();
        // Кнопку нажали дважды: второй сервер помешал бы первому открыться.
        let Ok(_turn) = shell.starting.try_lock() else { return };
        shell.say("", "Открываю программу…", &[]);
        if let Some(found) = server::find(&shell.home) {
            if !take {
                shell.log(&format!("уже открыта версия {} на порту {}", found.version, found.port));
                let text = format!("Это версия {}, её открыли файлом start. Чтобы продолжить в этом окне, ту копию нужно закрыть. Презентации сохранены.", found.version);
                return shell.say("Скала уже открыта в браузере", &text, &[("take", "Закрыть её и продолжить здесь"), ("quit", "Не открывать")]);
            }
            shell.say("", "Закрываю программу в браузере…", &[]);
            if !server::ask_to_quit(&shell.home, found.port) {
                return shell.say(
                    "Программа в браузере не закрылась",
                    "Закройте её сами: на её главной странице меню «⋯», «Завершить работу».",
                    &[("take", "Попробовать снова"), ("quit", "Закрыть")],
                );
            }
        }
        let slow = app.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_secs(8));
            let shell = slow.state::<Shell>();
            if shell.port() == 0 && shell.splash.lock().unwrap().actions.is_empty() {
                shell.say("", "Открываю программу…\nПервый запуск бывает долгим: Windows проверяет новые файлы.", &[]);
            }
        });
        match Server::start(&shell.home) {
            Ok(server) => {
                let port = server.found.port;
                shell.log(&format!("сервер {} отвечает на порту {port}", server.found.version));
                shell.port.store(port, Ordering::Relaxed);
                *shell.server.lock().unwrap() = Some(server);
                window::enter(&app, port);
                watch(&app);
            }
            Err(t) => fail(&app, &t),
        }
    });
}

fn fail(app: &AppHandle, t: &Trouble) {
    let shell = app.state::<Shell>();
    shell.log(&format!("сервер не запустился: {t:?}"));
    let (title, text) = t.story();
    give_up_trial(app, &title.to_lowercase());
    let actions: Actions = match t {
        // Сама SkalaSlides открылась, иначе не было бы и окна: в ней человек увидит ту папку, которая не открывается.
        Trouble::Folder(_) => &[("retry", "Попробовать снова"), ("folder", "Показать папку"), ("quit", "Закрыть")],
        _ => &[("retry", "Попробовать снова"), ("log", "Открыть журнал"), ("quit", "Закрыть")],
    };
    shell.say(title, &text, actions);
}

/// Следит, жив ли сервер. Сам его по кругу не перезапускает: причина от этого не исчезнет.
fn watch(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || {
        let shell = app.state::<Shell>();
        loop {
            thread::sleep(Duration::from_millis(500));
            let mut server = shell.server.lock().unwrap();
            let Some(s) = server.as_mut() else { return }; // остановили мы сами
            let Some(code) = s.exited() else { continue };
            *server = None;
            drop(server);
            shell.port.store(0, Ordering::Relaxed);
            shell.log(&format!("сервер закрылся сам, код {code:#x}"));
            give_up_trial(&app, "программа остановилась сразу после запуска");
            hall::close(&app);
            let (title, text) = match (code, Trouble::Stopped(code, String::new()).story()) {
                (0, _) => ("Программу закрыли", "Её завершили в другом окне. Презентации сохранены."),
                (_, ("Не хватает оперативной памяти", _)) => {
                    ("Не хватило оперативной памяти", "Программа остановилась. Закройте лишние программы и откройте её снова: правки сохранены.")
                }
                _ => ("Программа неожиданно остановилась", "Правки сохранены: откройте её снова и продолжайте с того же места."),
            };
            shell.say(title, text, &[("retry", "Открыть снова"), ("log", "Открыть журнал"), ("quit", "Закрыть")]);
            return window::splash(&app);
        }
    });
}

/// Человек закрывает окно. Страница сохраняет правки и спрашивает, если идёт показ. Не отвечает: закрываем сами.
fn close(app: &AppHandle) {
    let shell = app.state::<Shell>();
    let Some(w) = app.get_webview_window(window::LABEL) else { return leave(app, None) };
    if shell.port() == 0 {
        return leave(app, None);
    }
    shell.heard.store(false, Ordering::Relaxed);
    let _ = w.eval("window.skalaClose?.()");
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(2));
        if !app.state::<Shell>().heard.load(Ordering::Relaxed) {
            leave(&app, None);
        }
    });
}

/// Закрывает программу: окна исчезают сразу, сервер останавливается следом.
fn leave(app: &AppHandle, next: Option<Version>) {
    let shell = app.state::<Shell>();
    if shell.leaving.swap(true, Ordering::Relaxed) {
        return;
    }
    hall::close(app);
    if let Some(w) = app.get_webview_window(window::LABEL) {
        if let Some(place) = window::place(&w) {
            let mut s = shell.settings.lock().unwrap();
            s.place = Some(place);
            s.save(&shell.home);
        }
        if next.is_none() {
            let _ = w.hide();
        } else {
            shell.say("", "Меняю версию программы…", &[]);
            window::splash(app);
        }
    }
    let app = app.clone();
    thread::spawn(move || {
        let shell = app.state::<Shell>();
        if let Some(mut s) = shell.server.lock().unwrap().take() {
            s.stop();
        }
        shell.updates.refresh_launcher();
        shell.updates.refresh_remover();
        if next.is_some() {
            window::end(&app);
            if let Err(e) = shell.updates.hand_over() {
                shell.log(&format!("запускатель не открылся: {e}"));
                win::tell("Новая версия готова, но не открылась сама. Откройте «Скалу» ярлыком.");
            }
        }
        shell.log("программа закрыта");
        app.exit(0);
    });
}

/// Папка установки. Нас запустили мимо запускателя: пусть он и решает, какую версию открыть.
fn root() -> Option<PathBuf> {
    if let Some(root) = env::var_os("SKALA_ROOT").map(PathBuf::from).filter(|r| r.is_dir()) {
        return Some(root);
    }
    let exe = env::current_exe().ok()?;
    let versions = exe.parent()?.parent().filter(|p| p.file_name().is_some_and(|n| n == "versions"))?;
    let launcher = versions.parent()?.join("Skala.exe");
    if launcher.is_file() && Command::new(launcher).args(env::args().skip(1)).spawn().is_ok() {
        std::process::exit(0);
    }
    None
}

/// Окна не будет, поэтому и страницу запуска показать негде: говорим обычным сообщением Windows.
fn no_window(home: &Path, why: &str, code: i32) -> ! {
    log::write(home, &format!("окно не создаётся: {why}"));
    if win::ask(
        "Окно программы не открылось. Чаще всего не хватает бесплатного компонента Microsoft Edge WebView2: в Windows 11 он обычно есть.\n\nСкачать его с сайта Microsoft? После установки откройте «Скалу» снова. Презентации на месте.",
    ) {
        let _ = Command::new("explorer.exe").arg("https://go.microsoft.com/fwlink/p/?LinkId=2124703").spawn();
    }
    std::process::exit(code);
}

/// Без чего окно не создаётся: своя папка в папке данных и WebView2. Версия здесь ни при чём, поэтому код 0:
/// с другим запускатель посоветовал бы переустановить программу или вернул бы прежнюю.
fn check_ground(home: &Path) {
    if let Err(t) = server::usable(home).and_then(|()| server::usable(&home.join("webview"))) {
        let (title, text) = t.story();
        win::tell(&format!("{title}\n{text}"));
        std::process::exit(0);
    }
    if let Err(e) = tauri::webview_version() {
        no_window(home, &e.to_string(), 0); // иначе то же самое, но по-английски, скажет Tauri
    }
}

fn main() {
    let (root, home) = (root(), server::home());
    let leave_now = env::args().any(|a| a == "--quit");
    // Замок держим до конца: по нему запускатель и установщик узнают, что окно открыто.
    let _open = root.as_deref().filter(|_| !leave_now).map(|r| Only::claim(&format!("skala-window-{}", win::short_name(r))));
    if !leave_now {
        check_ground(&home);
    }
    let shell = Shell {
        port: Arc::new(AtomicU16::new(0)),
        settings: Mutex::new(Settings::load(&home)),
        updates: Updates::new(root, &home),
        saved: Mutex::default(),
        server: Mutex::default(),
        splash: Mutex::new(Splash { text: "Открываю программу…".into(), ..Splash::default() }),
        starting: Mutex::default(),
        trial: Mutex::new(env::var("SKALA_TRIAL").ok()),
        leaving: AtomicBool::new(false),
        heard: AtomicBool::new(false),
        home,
    };
    let mut context = tauri::generate_context!();
    if env::var_os("SKALA_HOME").is_some() {
        // Другая папка данных: другая программа. Копия для проб не должна показывать окно настоящей.
        context.config_mut().identifier.push_str(&format!(".{}", win::short_name(&shell.home)));
    }
    let built = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| if args.iter().any(|a| a == "--quit") { close(app) } else { window::show(app) }))
        .manage(shell)
        .invoke_handler(tauri::generate_handler![
            about,
            close_hall,
            closing,
            news_seen,
            open_folder,
            open_hall,
            quit,
            ready,
            restart_server,
            save_file,
            settings,
            show_saved,
            splash,
            splash_action,
            updates,
            updates_apply,
            updates_check,
            updates_get,
            updates_remove,
            updates_stop,
            zoom
        ])
        .setup(move |app| {
            if leave_now {
                std::process::exit(0); // просили закрыть, а закрывать нечего
            }
            if let Err(e) = window::open(app.handle()) {
                let shell = app.state::<Shell>();
                give_up_trial(app.handle(), "не создаётся её окно");
                no_window(&shell.home, &e.to_string(), 2);
            }
            begin(app.handle(), false);
            Ok(())
        })
        .on_window_event(|w, event| {
            if w.label() == window::LABEL
                && let WindowEvent::CloseRequested { api, .. } = event
            {
                api.prevent_close();
                close(w.app_handle());
            }
        })
        .build(context);
    match built {
        Ok(app) => app.run(|_, _| {}),
        Err(e) => no_window(&server::home(), &e.to_string(), 2),
    }
}
