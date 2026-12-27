fn main() {
    // На новой Windows библиотек Visual C++ нет: запускатель носит нужное в себе. Окну то же самое делает tauri-build.
    static_vcruntime::metabuild();
    println!("cargo:rerun-if-env-changed=SKALA_VERSION");
    println!("cargo:rerun-if-changed=../icons/icon.ico");
    let version = std::env::var("SKALA_VERSION").unwrap_or_else(|_| env!("CARGO_PKG_VERSION").into());
    tauri_winres::WindowsResource::new()
        .set_icon("../icons/icon.ico")
        .set("ProductName", "Скала")
        .set("FileDescription", "Скала")
        .set("ProductVersion", &version)
        .set("FileVersion", &version)
        .set_language(0x0419)
        .set_manifest(MANIFEST)
        .compile()
        .expect("значок не вставился");
}

/// Без прав администратора, чёткие буквы на любом масштабе экрана.
const MANIFEST: &str = r#"<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security></trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1"><application><supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/></application></compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings><dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2</dpiAwareness></windowsSettings></application>
</assembly>"#;
