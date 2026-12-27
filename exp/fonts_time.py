"""Сколько читается список шрифтов: первый раз, когда файлы ещё не в памяти Windows, и ещё дважды с чистого листа."""
import sys, tempfile, time
from pathlib import Path
sys.path.insert(0, "server")
from skala import fonts
from skala.config import RESOURCES
files = fonts._registry_files(); size = sum(f.stat().st_size for f in files if f.is_file())
spent = []
for i in range(3):
    c, w = time.process_time(), time.time()
    found = fonts.FontList(RESOURCES, Path(tempfile.mkdtemp()) / "fonts.json").installed()
    spent.append(f"{time.time() - w:.1f} с (процессор {time.process_time() - c:.1f})")
print(f"ОТВЕТ: файлов {len(files)}, {size / 1e6:.0f} МБ, семейств {len(found)}: " + ", ".join(spent))
