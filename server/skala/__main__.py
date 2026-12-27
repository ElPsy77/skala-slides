"""python -m skala. Окна консоли у программы нет, поэтому о сбое при запуске говорит окно Windows.
В настольной версии об этом говорит её окно, а сюда оно передаёт поток ошибок."""

import os
import sys
import tempfile
import traceback
from pathlib import Path


def _tell(text: str) -> None:
    if sys.stderr is not None:
        print(text, file=sys.stderr)
    elif sys.platform == "win32":
        import ctypes

        ctypes.windll.user32.MessageBoxW(None, text, "Скала", 0x10)


def _write_down() -> Path | None:
    """Журнал лежит в папке данных. Если дело в ней самой, то рядом с временными файлами."""
    from .config import default_paths

    for folder in (default_paths().logs, Path(tempfile.gettempdir())):
        try:
            folder.mkdir(parents=True, exist_ok=True)
            log = folder / "запуск.log"
            log.write_text(traceback.format_exc(), encoding="utf-8")
            return log
        except OSError:
            continue
    return None


def run() -> None:
    try:
        from .launcher import main

        main()
    except SystemExit as e:
        if isinstance(e.code, str):
            _tell(e.code)
            sys.exit(1)  # с текстом вместо кода Python напечатал бы его ещё раз
        raise
    except Exception as e:
        log = _write_down()
        if os.environ.get("SKALA_SHELL"):
            _tell(f"{type(e).__name__}: {e}")
        else:
            _tell(f"Программа не запустилась. Запустите файл «install» в папке программы и попробуйте снова.\n\nПодробности: {log or e}")
        sys.exit(1)


if __name__ == "__main__":
    run()
