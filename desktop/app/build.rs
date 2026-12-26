use std::{fs, path::Path};

/// Команды, которые вообще существуют. Кому какая доступна, решают файлы в capabilities.
const COMMANDS: &[&str] = &["splash", "splash_action", "open_hall", "close_hall", "quit"];

fn main() {
    // Логотип и шрифт для страницы запуска лежат у сервера. Второй копии в репозитории нет.
    let brand = Path::new("../../server/skala/resources");
    for (from, to) in [
        ("brand/wordmark-milk.svg", "pages/wordmark.svg"),
        ("fonts/GolosText-Variable.woff2", "pages/golos.woff2"),
    ] {
        let from = brand.join(from);
        println!("cargo:rerun-if-changed={}", from.display());
        fs::copy(&from, to).expect("нет логотипа или шрифта");
    }
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("настройки окна не читаются");
}
