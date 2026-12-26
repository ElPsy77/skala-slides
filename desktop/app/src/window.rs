//! Главное окно. Открывает только свою страницу запуска и страницы своего сервера.

use tauri::{
    AppHandle, Manager, Theme, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry,
    webview::{NewWindowResponse, PermissionKind, PermissionResponse},
    window::Color,
};

use crate::Shell;

pub const LABEL: &str = "main";

type Builder<'a> = WebviewWindowBuilder<'a, Wry, AppHandle>;

/// Своё: страница запуска внутри окна или сервер на нашем порту.
fn ours(url: &Url, port: u16) -> bool {
    match url.host_str() {
        Some("tauri.localhost") => true,
        Some("127.0.0.1") => url.scheme() == "http" && url.port() == Some(port),
        _ => false,
    }
}

/// Общее для всех окон. Папка данных у них одна: иначе показ не услышит пульт.
pub fn common<'a>(builder: Builder<'a>, shell: &Shell) -> Builder<'a> {
    let port = shell.port.clone();
    builder
        .theme(Some(Theme::Dark))
        .data_directory(shell.home.join("webview"))
        .disable_drag_drop_handler()
        .browser_accelerator_keys(false)
        .general_autofill_enabled(false)
        .on_navigation(move |url| ours(url, port.load(std::sync::atomic::Ordering::Relaxed)))
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_permission_request(|_, kind| match kind {
            PermissionKind::ClipboardRead | PermissionKind::Autoplay | PermissionKind::WindowManagement => PermissionResponse::Allow,
            _ => PermissionResponse::Deny,
        })
}

pub fn open(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let shell = app.state::<Shell>();
    common(WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into())), &shell)
        .title("Скала")
        .background_color(Color(26, 20, 18, 255))
        .inner_size(1360.0, 860.0)
        .min_inner_size(760.0, 520.0)
        .prevent_overflow()
        .center()
        .on_document_title_changed(|w, title| {
            let _ = w.set_title(&title);
        })
        .build()
}

pub fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}
