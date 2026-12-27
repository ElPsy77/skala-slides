//! Панель задач. Окно открывает файл из папки версии, а закрепить человек должен запускатель:
//! иначе после обновления закреплённый значок открывал бы старую версию.

use std::path::Path;

use tauri::WebviewWindow;
use windows::{
    Win32::{
        Foundation::PROPERTYKEY,
        Storage::EnhancedStorage::{
            PKEY_AppUserModel_ID, PKEY_AppUserModel_RelaunchCommand, PKEY_AppUserModel_RelaunchDisplayNameResource, PKEY_AppUserModel_RelaunchIconResource,
        },
        System::Com::StructuredStorage::PROPVARIANT,
        UI::Shell::PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow},
    },
    core::Result,
};

pub fn introduce(window: &WebviewWindow, root: &Path) -> Result<()> {
    let Ok(hwnd) = window.hwnd() else { return Ok(()) };
    let launcher = root.join("Skala.exe");
    // SAFETY: окно живо, строки копируются внутрь PROPVARIANT.
    unsafe {
        let store: IPropertyStore = SHGetPropertyStoreForWindow(hwnd)?;
        let set = |key: &PROPERTYKEY, text: &str| store.SetValue(key, &PROPVARIANT::from(text));
        set(&PKEY_AppUserModel_RelaunchCommand, &format!("\"{}\"", launcher.display()))?;
        set(&PKEY_AppUserModel_RelaunchDisplayNameResource, "Скала")?;
        set(&PKEY_AppUserModel_RelaunchIconResource, &format!("{},0", launcher.display()))?;
        set(&PKEY_AppUserModel_ID, skala_core::APP_ID)?; // последним: он и включает остальные
        store.Commit()
    }
}
