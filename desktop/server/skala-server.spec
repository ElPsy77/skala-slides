# Сервер настольной версии: PyInstaller, папкой. Запускает сборку desktop/build.py, он же чистит PATH.
import os
import re
import shutil
from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files, copy_metadata
from PyInstaller.utils.win32.versioninfo import FixedFileInfo, StringFileInfo, StringStruct, StringTable, VarFileInfo, VarStruct, VSVersionInfo

root = Path(SPECPATH).parents[1]
server = root / "server"
version = re.search(r'__version__ = "([^"]+)"', (server / "skala" / "__init__.py").read_text(encoding="utf-8"))[1]
numbers = tuple(int(x) for x in (*re.findall(r"\d+", version), 0, 0, 0, 0)[:4])

# Имя «Скала» человек увидит в диспетчере задач и в вопросе брандмауэра, когда откроет вход с телефона.
info = VSVersionInfo(
    ffi=FixedFileInfo(filevers=numbers, prodvers=numbers),
    kids=[
        StringFileInfo([StringTable("041904B0", [StringStruct(k, v) for k, v in {
            "FileDescription": "Скала", "ProductName": "Скала", "FileVersion": version, "ProductVersion": version, "OriginalFilename": "skala-server.exe",
        }.items()])]),
        VarFileInfo([VarStruct("Translation", [0x0419, 1200])]),
    ],
)

a = Analysis(
    ["skala_server.py"],
    pathex=[str(server)],
    datas=[
        (str(server / "skala" / "resources"), "skala/resources"),
        *collect_data_files("onnx_asr"),  # без них нет разбора звука
        *copy_metadata("onnx-asr"),  # без них распознавание падает, хотя статус говорит «готово»
    ],
    excludes=["tkinter", "onnxruntime.transformers", "onnxruntime.quantization", "onnxruntime.tools"],
)
# Кодировщики видео x264 и x265 под GPL не раздаём: вместо них пустышка с теми же именами, см. desktop/silent.
silent = os.environ["SKALA_SILENT"]
a.binaries = [(name, silent if Path(name).name.startswith(("libx264-", "libx265-")) else source, kind) for name, source, kind in a.binaries]
exe = EXE(
    PYZ(a.pure), a.scripts, [("X utf8", None, "OPTION")],  # как python -X utf8 в start.bat
    exclude_binaries=True, name="skala-server", console=False, icon=str(root / "desktop" / "icons" / "icon.ico"), version=info,
)
COLLECT(exe, a.binaries, a.datas, name="server")
# config.py ищет интерфейс на две папки выше себя, то есть рядом с exe, а не внутри _internal
shutil.copytree(root / "web" / "dist", Path(DISTPATH) / "server" / "web" / "dist")
