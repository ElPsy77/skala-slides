"""python -m skala. Окна консоли у программы нет, поэтому о сбое при запуске говорит окно Windows.
В настольной версии об этом говорит её окно, а сюда оно передаёт поток ошибок."""

import os
import sys
import traceback
from pathlib import Path


def _tell(text: str) -> None:
    if sys.stderr is not None:
        print(text, file=sys.stderr)
    elif sys.platform == "win32":
        import ctypes

        ctypes.windll.user32.MessageBoxW(None, text, "Скала", 0x10)


def _write_down() -> Path:
    from .config import default_paths

    paths = default_paths()
    paths.ensure()
    log = paths.logs / "запуск.log"
    log.write_text(traceback.format_exc(), encoding="utf-8")
    return log


def run() -> None:
    try:
        from .launcher import main

        main()
    except SystemExit as e:
        if isinstance(e.code, str):
            _tell(e.code)
        raise
    except Exception as e:
        log = _write_down()
        if os.environ.get("SKALA_SHELL"):
            _tell(f"{type(e).__name__}: {e}")
        else:
            _tell(f"Программа не запустилась. Запустите файл «install» в папке программы и попробуйте снова.\n\nПодробности: {log}")
        sys.exit(1)


if __name__ == "__main__":
    run()
