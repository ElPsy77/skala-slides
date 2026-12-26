use std::{env, fs, path::Path};

/// Команды, которые вообще существуют. Кому какая доступна, решают файлы в capabilities.
const COMMANDS: &[&str] = &[
    "about",
    "closing",
    "close_hall",
    "news_seen",
    "open_folder",
    "open_hall",
    "quit",
    "ready",
    "restart_server",
    "save_file",
    "settings",
    "show_saved",
    "splash",
    "splash_action",
    "updates",
    "updates_apply",
    "updates_check",
    "updates_get",
    "updates_remove",
    "updates_stop",
    "zoom",
];

fn main() {
    // Логотип и шрифт для страницы запуска лежат у сервера. Второй копии в репозитории нет.
    let brand = Path::new("../../server/skala/resources");
    for (from, to) in [("brand/wordmark-milk.svg", "pages/wordmark.svg"), ("fonts/GolosText-Variable.woff2", "pages/golos.woff2")] {
        let from = brand.join(from);
        println!("cargo:rerun-if-changed={}", from.display());
        fs::copy(&from, to).expect("нет логотипа или шрифта");
    }
    // Номер версии один на всю программу: его передаёт desktop/build.py.
    println!("cargo:rerun-if-env-changed=SKALA_VERSION");
    if let Ok(version) = env::var("SKALA_VERSION") {
        // SAFETY: сборочная программа однопоточная.
        unsafe { env::set_var("TAURI_CONFIG", serde_json::json!({ "version": version }).to_string()) };
    }
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest)).expect("настройки окна не читаются");
}
