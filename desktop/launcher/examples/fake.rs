//! Поддельное окно для проверок запускателя: ведёт себя так, как написано в behave.txt рядом с ним.

use std::{env, fs, thread, time::Duration};

fn main() {
    let folder = env::current_exe().unwrap().parent().unwrap().to_path_buf();
    let root = env::var("SKALA_ROOT").unwrap();
    let trial = env::var("SKALA_TRIAL").ok();
    let mut log = fs::read_to_string(folder.join("log.txt")).unwrap_or_default();
    log.push_str(if trial.is_some() { "испытание\n" } else { "запуск\n" });
    fs::write(folder.join("log.txt"), log).unwrap();
    match fs::read_to_string(folder.join("behave.txt")).unwrap().as_str() {
        "работает" => {
            if let Some(name) = trial {
                assert!(skala_core::win::Signal::send(&name));
            }
            thread::sleep(Duration::from_millis(500));
        }
        "закрыли" => {}
        "зависла" => thread::sleep(Duration::from_secs(60)),
        "объяснила" => {
            fs::write(format!("{root}/why.txt"), "нет нужной библиотеки").unwrap();
            std::process::exit(3);
        }
        _ => std::process::exit(3),
    }
}
