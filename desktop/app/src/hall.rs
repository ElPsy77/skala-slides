//! Экран для зала: отдельное окно на проекторе. Пульт остаётся в главном окне.

use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    window::{Color, Monitor},
};

use crate::{Shell, window};

pub const LABEL: &str = "hall";

/// Экран, на котором нет главного окна.
fn other(main: &WebviewWindow) -> Option<Monitor> {
    let own = main.current_monitor().ok()??;
    main.available_monitors().ok()?.into_iter().find(|m| m.position() != own.position())
}

/// `whole`: сразу на весь второй экран. Иначе обычное окно, которое переносят на проектор мышью.
pub fn open(app: &AppHandle, id: &str, whole: bool) -> Result<bool, Box<dyn std::error::Error>> {
    if !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') || id.is_empty() {
        return Ok(false);
    }
    let shell = app.state::<Shell>();
    let main = app.get_webview_window(window::LABEL).ok_or("нет главного окна")?;
    let place = if whole { other(&main) } else { None };
    if let Some(old) = app.get_webview_window(LABEL) {
        old.destroy()?;
    }
    let mark = if place.is_some() { "#whole" } else { "" };
    let url = format!("http://127.0.0.1:{}/show/{id}{mark}", shell.port()).parse()?;
    let hall = window::common(WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(url)), &shell)
        .title("Экран для зала")
        .decorations(place.is_none())
        .skip_taskbar(place.is_some())
        .background_color(Color(0, 0, 0, 255))
        .inner_size(960.0, 540.0)
        .focused(place.is_none())
        .visible(false)
        .build()?;
    if let Some(m) = &place {
        // Размер экрана в точках самого экрана: у ноутбука и проектора бывает разный масштаб.
        let PhysicalPosition { x, y } = *m.position();
        let PhysicalSize { width, height } = *m.size();
        hall.set_position(PhysicalPosition::new(x, y))?;
        hall.set_fullscreen_on_monitor(PhysicalPosition::new(f64::from(x) + f64::from(width) / 2.0, f64::from(y) + f64::from(height) / 2.0))?;
    }
    hall.show()?;
    if place.is_some() {
        // Клавиши и кликер управляют показом из пульта.
        main.set_focus()?;
    }
    Ok(place.is_some())
}

pub fn close(app: &AppHandle) {
    if let Some(hall) = app.get_webview_window(LABEL) {
        let _ = hall.destroy();
    }
}
