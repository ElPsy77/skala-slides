//! Экран для зала: отдельное окно на проекторе. Пульт остаётся в главном окне.

use std::time::{Duration, Instant};

use tauri::{
    AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
    window::{Color, Monitor},
};

use crate::{Shell, window};

pub const LABEL: &str = "hall";

/// Экран, на котором нет главного окна. Из нескольких лучше тот, что не основной: обычно это проектор.
fn other(main: &WebviewWindow) -> Option<Monitor> {
    let own = main.current_monitor().ok()??;
    let first = main.primary_monitor().ok().flatten();
    let mut rest: Vec<Monitor> = main.available_monitors().ok()?.into_iter().filter(|m| m.position() != own.position()).collect();
    rest.sort_by_key(|m| first.as_ref().is_some_and(|f| f.position() == m.position()));
    rest.into_iter().next()
}

/// `whole`: сразу на весь второй экран. Второго экрана нет или просили окно: обычное окно, которое переносят мышью.
/// Отвечает, занял ли зал весь экран.
pub fn open(app: &AppHandle, id: &str, whole: bool) -> Result<bool, Box<dyn std::error::Error>> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("неизвестная презентация".into());
    }
    let shell = app.state::<Shell>();
    let main = app.get_webview_window(window::LABEL).ok_or("нет главного окна")?;
    let place = if whole { other(&main) } else { None };
    close(app);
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
        let (at, size) = (m.position(), m.size());
        hall.set_position(PhysicalPosition::new(at.x, at.y))?;
        // Точка в середине экрана: у ноутбука и проектора бывает разный масштаб, по углу можно промахнуться.
        hall.set_fullscreen_on_monitor(PhysicalPosition::new(f64::from(at.x) + f64::from(size.width) / 2.0, f64::from(at.y) + f64::from(size.height) / 2.0))?;
    }
    hall.show()?;
    if let Some(m) = &place {
        main.set_focus()?; // клавиши и кликер управляют показом из пульта
        guard(app, &hall, *m.position());
    }
    Ok(place.is_some())
}

/// Проектор отключился: Windows переносит его окна на оставшийся экран, и зал закрыл бы собой пульт.
fn guard(app: &AppHandle, hall: &WebviewWindow, place: PhysicalPosition<i32>) {
    let (app, window, opened) = (app.clone(), hall.clone(), Instant::now());
    hall.on_window_event(move |event| {
        if !matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_)) || opened.elapsed() < Duration::from_secs(2) {
            return; // первые мгновения окно само едет на проектор
        }
        // Человек мог сам перенести зал на третий экран: тогда прежний на месте, и мешать незачем.
        if window.available_monitors().is_ok_and(|all| all.iter().all(|m| *m.position() != place)) {
            close(&app);
            if let Some(main) = app.get_webview_window(window::LABEL) {
                let _ = main.eval("window.skalaHallLost?.()");
            }
        }
    });
}

pub fn close(app: &AppHandle) {
    if let Some(hall) = app.get_webview_window(LABEL) {
        let _ = hall.destroy();
    }
}
