//! Главное окно. Открывает только свою страницу запуска и страницы своего сервера.

use std::{
    sync::{atomic::Ordering, mpsc},
    thread,
    time::{Duration, Instant},
};

use skala_core::win;
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, Theme, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry,
    webview::{NewWindowResponse, PermissionKind, PermissionResponse},
    window::{Color, Monitor},
};

use crate::{Shell, settings::Place, taskbar};

pub const LABEL: &str = "main";
const SPLASH: &str = "http://tauri.localhost/index.html";
/// Ключи браузера в окне. Последний наш: без него WebView2 при запуске сам обращается к Microsoft за списком своих опытов,
/// а программа обещает не выходить в сеть без просьбы. Остальные wry ставит сам, но только пока ему не дали других.
const SWITCHES: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required --disable-background-networking";

/// Так WebView2 отказывает, пока на той же папке работает браузер с другими ключами. После смены версии это браузер прежней:
/// он закрывается чуть позже своего окна.
const BUSY: &str = "0x8007139F";

type Builder<'a> = WebviewWindowBuilder<'a, Wry, AppHandle>;

/// Своё: страница запуска внутри окна или сервер на нашем порту.
fn ours(url: &Url, port: u16) -> bool {
    match url.host_str() {
        Some("tauri.localhost") => true,
        Some("127.0.0.1") => url.scheme() == "http" && port != 0 && url.port() == Some(port),
        _ => false,
    }
}

/// Общее для всех окон. Папка данных у них одна: иначе показ не услышит пульт. С одной папкой и ключи обязаны совпадать.
pub fn common<'a>(builder: Builder<'a>, shell: &Shell) -> Builder<'a> {
    let port = shell.port.clone();
    builder
        .theme(Some(Theme::Dark))
        .data_directory(shell.home.join("webview"))
        .additional_browser_args(SWITCHES)
        .disable_drag_drop_handler() // иначе перетаскивание слайдов и записей до страницы не доходит
        .browser_accelerator_keys(false) // F5 начинает показ, а не обновляет страницу
        .general_autofill_enabled(false)
        .devtools(cfg!(debug_assertions))
        .on_navigation(move |url| ours(url, port.load(Ordering::Relaxed)))
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_permission_request(|_, kind| match kind {
            PermissionKind::ClipboardRead | PermissionKind::Autoplay | PermissionKind::WindowManagement => PermissionResponse::Allow,
            _ => PermissionResponse::Deny,
        })
}

pub fn open(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let (shell, started) = (app.state::<Shell>(), Instant::now());
    let w = loop {
        let built = common(WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into())), &shell)
            .title("Скала")
            .background_color(Color(26, 20, 18, 255))
            .inner_size(1360.0, 860.0)
            .min_inner_size(820.0, 480.0) // уже начинается раскладка для телефона
            .prevent_overflow()
            .center()
            .visible(false)
            .on_document_title_changed(|w, title| {
                let _ = w.set_title(&title);
            })
            .build();
        match built {
            Err(e) if e.to_string().contains(BUSY) && started.elapsed() < Duration::from_secs(20) => thread::sleep(Duration::from_millis(100)),
            built => break built?,
        }
    };
    if let Some(root) = &shell.updates.root {
        let _ = taskbar::introduce(&w, root);
    }
    if let Some(p) = shell.settings.lock().unwrap().place
        && w.available_monitors()?.iter().any(|m| on(m, &p))
    {
        w.set_position(PhysicalPosition::new(p.x, p.y))?;
        w.set_size(PhysicalSize::new(p.width, p.height))?;
        if p.whole {
            w.maximize()?;
        }
    }
    w.show()?;
    Ok(w)
}

/// Закрывает страницу и ждёт конца браузера, который её рисовал. Обычно он живёт чуть дольше программы,
/// а пока он жив, другая версия своё окно не создаст. Поэтому, уступая ей место, уходим последними.
pub fn end(app: &AppHandle) {
    let Some(w) = app.get_webview_window(LABEL) else { return };
    let (tell, answer) = mpsc::channel();
    let _ = w.with_webview(move |w| {
        let (page, mut id) = (w.controller(), 0);
        // SAFETY: мы в потоке окна, страница жива, номер ложится в нашу переменную.
        unsafe {
            if page.CoreWebView2().and_then(|b| b.BrowserProcessId(&mut id)).is_ok() {
                let _ = tell.send(id);
            }
            let _ = page.Close();
        }
    });
    if let Ok(id) = answer.recv_timeout(Duration::from_secs(5)) {
        win::wait_for_exit(id, Duration::from_secs(20));
    }
}

/// Заголовок окна виден на этом экране: монитор с прошлого раза могли отключить.
fn on(m: &Monitor, p: &Place) -> bool {
    let (x, y) = (p.x + p.width as i32 / 2, p.y + 20);
    let (at, size) = (m.position(), m.size());
    (at.x..at.x + size.width as i32).contains(&x) && (at.y..at.y + size.height as i32).contains(&y)
}

/// Где окно стоит сейчас. Свёрнутое и полноэкранное не запоминаем.
pub fn place(w: &WebviewWindow) -> Option<Place> {
    if w.is_minimized().ok()? || w.is_fullscreen().ok()? {
        return None;
    }
    let (at, size, whole) = (w.outer_position().ok()?, w.inner_size().ok()?, w.is_maximized().ok()?);
    Some(Place { x: at.x, y: at.y, width: size.width, height: size.height, whole })
}

pub fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Открывает программу. Замена, а не переход: «назад» не должно возвращать на страницу запуска.
pub fn enter(app: &AppHandle, port: u16) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let zoom = app.state::<Shell>().settings.lock().unwrap().zoom;
        let _ = w.set_zoom(zoom);
        let _ = w.eval(format!("location.replace('http://127.0.0.1:{port}/')"));
    }
}

/// Возвращает страницу запуска: на ней видно, что случилось.
pub fn splash(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL)
        && w.url().is_ok_and(|u| u.host_str() != Some("tauri.localhost"))
    {
        let _ = w.navigate(SPLASH.parse().expect("адрес страницы запуска"));
    }
}
