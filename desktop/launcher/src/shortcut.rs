//! Ярлыки в меню «Пуск» и на рабочем столе. Имя программы в них то же, что у окна (app/src/taskbar.rs):
//! тогда закреплённый на панели задач ярлык и открытое окно не двоятся.

use std::path::Path;

use windows::{
    Win32::{
        Storage::EnhancedStorage::PKEY_AppUserModel_ID,
        System::Com::{CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, IPersistFile, StructuredStorage::PROPVARIANT},
        UI::Shell::{FOLDERID_Desktop, FOLDERID_Programs, IShellLinkW, KF_FLAG_DEFAULT, PropertiesSystem::IPropertyStore, SHGetKnownFolderPath, ShellLink},
    },
    core::{HSTRING, Interface, Result},
};

pub fn create(target: &Path, desktop: bool) -> Result<()> {
    // SAFETY: обычные вызовы COM в одном потоке, все строки живут до конца вызова.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        link.SetPath(&HSTRING::from(target))?;
        link.SetWorkingDirectory(&HSTRING::from(target.parent().unwrap_or(target)))?;
        link.SetDescription(&HSTRING::from("Слайды с текстами песен"))?;
        let store: IPropertyStore = link.cast()?;
        store.SetValue(&PKEY_AppUserModel_ID, &PROPVARIANT::from(skala_core::APP_ID))?;
        store.Commit()?;
        let file: IPersistFile = link.cast()?;
        for folder in [Some(FOLDERID_Programs), desktop.then_some(FOLDERID_Desktop)].into_iter().flatten() {
            let path = SHGetKnownFolderPath(&folder, KF_FLAG_DEFAULT, None)?;
            file.Save(&HSTRING::from(format!("{}\\Скала.lnk", path.to_string()?)), true)?;
        }
    }
    Ok(())
}
