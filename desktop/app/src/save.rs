//! «Сохранить как»: презентации и файлы проекта попадают туда, куда указал человек.

use std::{
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    process::Command,
};

use rfd::FileDialog;
use tauri::{
    AppHandle, Manager,
    ipc::{InvokeBody, Request},
};

use crate::{Shell, window};

const KINDS: &[(&str, &str)] = &[("pptx", "Презентация PowerPoint"), ("skala", "Проект «Скалы»"), ("zip", "Архив")];

/// Возвращает имя сохранённого файла. None: человек передумал.
pub fn save(app: &AppHandle, request: &Request<'_>) -> Result<Option<String>, String> {
    let name = request.headers().get("name").and_then(|h| h.to_str().ok()).map(decode).ok_or("нет имени файла")?;
    let data: Vec<u8> = match request.body() {
        InvokeBody::Raw(bytes) => bytes.clone(),
        InvokeBody::Json(list) => serde_json::from_value(list.clone()).map_err(|e| e.to_string())?,
    };
    let shell = app.state::<Shell>();
    let kind = name.rsplit('.').next().unwrap_or_default().to_lowercase();
    let mut dialog = FileDialog::new().set_title("Сохранить").set_file_name(&name);
    if let Some((_, title)) = KINDS.iter().find(|(k, _)| *k == kind) {
        dialog = dialog.add_filter(*title, &[kind.as_str()]);
    }
    if let Some(folder) = shell.settings.lock().unwrap().folder.clone().filter(|f| f.is_dir()) {
        dialog = dialog.set_directory(folder);
    }
    if let Some(w) = app.get_webview_window(window::LABEL) {
        dialog = dialog.set_parent(&w);
    }
    let Some(path) = dialog.save_file() else { return Ok(None) };
    replace(&path, &data).map_err(|e| format!("Не получилось сохранить файл. Возможно, он открыт в другой программе или на диске нет места. ({e})"))?;
    {
        let mut s = shell.settings.lock().unwrap();
        s.folder = path.parent().map(PathBuf::from);
        s.save(&shell.home);
    }
    let shown = path.file_name().map(|n| n.to_string_lossy().into_owned());
    *shell.saved.lock().unwrap() = Some(path);
    Ok(shown)
}

/// Пишет рядом и подменяет разом: кончится место на диске, и прежний файл останется целым.
pub fn replace(path: &Path, data: &[u8]) -> io::Result<()> {
    let temp = path.with_file_name(format!("skala-{}.tmp", std::process::id()));
    let done = File::create(&temp).and_then(|mut f| f.write_all(data).and_then(|()| f.sync_all())).and_then(|()| fs::rename(&temp, path));
    if done.is_err() {
        let _ = fs::remove_file(&temp);
    }
    done
}

/// Показывает в Проводнике последний сохранённый файл.
pub fn show(app: &AppHandle) {
    if let Some(path) = app.state::<Shell>().saved.lock().unwrap().as_ref() {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("explorer.exe").raw_arg(format!("/select,\"{}\"", path.display())).spawn();
    }
}

/// Имя приходит в заголовке запроса, а там бывают только латинские буквы: русские закодированы процентами.
fn decode(text: &str) -> String {
    let mut out = Vec::new();
    let mut bytes = text.bytes();
    while let Some(b) = bytes.next() {
        let pair = (b == b'%').then(|| [bytes.next().unwrap_or(b'0'), bytes.next().unwrap_or(b'0')]);
        out.push(pair.and_then(|p| u8::from_str_radix(str::from_utf8(&p).ok()?, 16).ok()).unwrap_or(b));
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use std::{
        fs,
        io::{Read, Seek},
    };

    use super::{decode, replace};

    #[test]
    fn old_file_stays_whole_until_the_new_one_is_written() {
        let folder = std::env::temp_dir().join(format!("скала сохранение {}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let file = folder.join("Песня рассвета.pptx");
        replace(&file, "прежний файл".as_bytes()).unwrap();
        let mut old = fs::File::open(&file).unwrap(); // держим прежний: если писать прямо в него, он на глазах опустеет
        replace(&file, "новый".as_bytes()).unwrap();
        let mut seen = String::new();
        old.rewind().unwrap();
        old.read_to_string(&mut seen).unwrap();
        drop(old);
        let (now, files) = (fs::read_to_string(&file).unwrap(), fs::read_dir(&folder).unwrap().count());
        fs::remove_dir_all(&folder).unwrap();
        assert_eq!((seen.as_str(), now.as_str(), files), ("прежний файл", "новый", 1));
    }

    #[test]
    fn russian_name_survives_the_header() {
        assert_eq!(decode("%D0%9F%D0%B5%D1%81%D0%BD%D1%8F%201.pptx"), "Песня 1.pptx");
        assert_eq!(decode("a-b_c.zip"), "a-b_c.zip");
    }
}
