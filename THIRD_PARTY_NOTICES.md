# Чужие работы в программе

Здесь перечислено всё чужое, что есть в репозитории или скачивается при установке, и на каких условиях.
Лицензия самой программы лежит в файле [LICENSE](LICENSE) и на эти части не распространяется.

## Лежит в репозитории

**Библиотеки интерфейса.** Они попали в собранные файлы `web/dist`. Полные тексты их лицензий собирает сама сборка: [web/dist/licenses.md](web/dist/licenses.md). Это React, React DOM, Scheduler, Zustand, Immer и dnd kit (MIT), значки Lucide (ISC).

**Шрифты**, папка `server/skala/resources/fonts`. Все под SIL Open Font License 1.1, текст лицензии каждого лежит рядом с ним.

| Шрифт | Автор | Что с ним сделано |
| --- | --- | --- |
| Montserrat | The Montserrat.Git Project Authors | оставлены латиница и кириллица, сделаны обычный и жирный |
| Roboto Condensed | The Roboto Project Authors | то же |
| Golos Text | The Golos Text Project Authors | то же |
| Oswald | The Oswald Project Authors | то же |
| Arimo | The Arimo Project Authors | то же; подменяет Arial там, где его нет |
| PT Serif | ParaType Ltd. | ничего: автор зарезервировал имя, изменённый шрифт так называть нельзя |

**Значок GitHub** в документах, на сайте и в программе: набор [Octicons](https://github.com/primer/octicons), MIT, © GitHub Inc. Сам знак принадлежит GitHub и стоит только там, где ведёт на страницу проекта.

**Сайт и видеоинструкция**, папка `site`. Шрифты те же, что в программе. Песни в видео свои, а поёт их синтезатор RHVoice, голос Anna (© Ольга Яковлева, LGPL 2.1 или новее): в репозитории его нет, есть только звук в видео. Инструменты, которые собирают и проверяют: Playwright (Apache 2.0), Mermaid (MIT), PyWorld (MIT, внутри WORLD под BSD), NumPy (BSD), Pillow (MIT-CMU), FFmpeg. Людям они не раздаются.

**Слова гимна Казахстана** в тестах: официальный текст и то, что услышала программа. Сама запись в репозиторий не входит.

## Едет внутри программы для Windows

Это всё, что лежит в `Skala-Setup-x64.exe` и в обновлениях. Полные тексты лицензий кладёт рядом с программой сама сборка: папка `licenses` в папке версии, в программе «Настройки», «Лицензии».

| Что | Зачем | Лицензия |
| --- | --- | --- |
| Python и пакеты из таблицы ниже, кроме библиотек NVIDIA и инструментов разработки | сервер программы | у каждого своя, см. таблицу |
| загрузчик PyInstaller | запускает сервер без установленного Python | GPL 2 с исключением: на саму программу не распространяется |
| Tauri, WRY, TAO и около трёхсот библиотек Rust | окно, обновление, подпись | в основном MIT или Apache 2.0; cssparser, cssparser-macros, dtoa-short, option-ext, selectors: MPL 2.0 |
| библиотеки Microsoft Visual C++ (`msvcp140.dll`, `vcruntime140.dll`) | нужны движку распознавания | условия Microsoft для распространяемых файлов |
| FFmpeg 9.1 внутри пакета av | читает MP3, M4A и другие записи | LGPL 3 или новее |
| библиотеки рядом с FFmpeg | кодеки и служебное | LAME: LGPL 2; libiconv, FriBidi: LGPL 2.1; libstdc++, libgcc: GPL 3 с исключением для готовых программ; dav1d, SVT-AV1, libvpx, Opus, WebP, libvmaf: BSD; HarfBuzz, oneVPL, winpthreads: MIT; FreeType: FTL; libass: ISC; libunibreak, zlib: zlib |

**FFmpeg.** Программа использует его без изменений, отдельными файлами в `server\_internal\av.libs`: их можно заменить своей сборкой с теми же именами. Исходники: [ffmpeg.org](https://ffmpeg.org/download.html), сценарий, которым собраны эти файлы: [PyAV-Org/pyav-ffmpeg](https://github.com/PyAV-Org/pyav-ffmpeg).

**x264 и x265 не раздаются.** В пакете av лежат эти кодировщики видео под GPL. Программе они не нужны: она только читает звук. При сборке вместо них кладётся пустышка с теми же именами (`desktop/silent`), это проверяет `desktop/check_server.py`.

**Библиотеки NVIDIA не раздаются.** Программа скачивает их с PyPI сама, если человек нажмёт «Ускорить на видеокарте», или берёт из прежней установки.

## Скачивается при установке

В репозитории этого нет: установщик берёт файлы с официальных страниц авторов, и вы получаете их на условиях авторов.

**Модели распознавания**

| Модель | Автор | Лицензия | Откуда |
| --- | --- | --- | --- |
| GigaAM Multilingual v2 | Giga (ai-sage), перевод в ONNX: istupakov | MIT | [huggingface.co/istupakov/gigaam-multilingual-v2-onnx](https://huggingface.co/istupakov/gigaam-multilingual-v2-onnx) |
| UVR-MDX-NET Voc FT, отделение голоса | авторы проекта Ultimate Vocal Remover | отдельная лицензия не указана | [github.com/TRvlvr/model_repo](https://github.com/TRvlvr/model_repo/releases/tag/all_public_uvr_models) |

Про вторую модель важно знать: код Ultimate Vocal Remover открыт под MIT, но его авторы пишут, что на модели эта лицензия не распространяется, и просят проверять условия каждой и указывать авторов. В их каталоге у этой модели лицензия не названа (проверено 26 декабря 2026 года). Программа её не раздаёт и по умолчанию не использует: она нужна только переключателю «Сначала отделить голос от музыки». Если собираетесь зарабатывать на программе, уточните условия у авторов или удалите файл `models/vocals` из папки данных: переключатель исчезнет, остальное продолжит работать.

**Библиотеки Python** из каталога PyPI, версии указаны в `server/requirements*.txt`

| Лицензия | Пакеты |
| --- | --- |
| MIT | annotated-doc, annotated-types, anyio, fastapi, fonttools, h11, onnx-asr, onnxruntime, onnxruntime-gpu, pydantic, pydantic-core, python-pptx, typing-inspection, pytest, ruff |
| BSD | av, click, httpcore, httpx, idna, lxml, numpy, protobuf, segno, starlette, uvicorn, xlsxwriter |
| Apache 2.0 | flatbuffers, opentelemetry-api, packaging, python-multipart |
| MPL 2.0 | certifi |
| PSF 2.0 | typing-extensions |
| MIT-CMU | pillow |
| только для сборки программы для Windows | altgraph, pefile (MIT); pywin32-ctypes (BSD); pyinstaller, pyinstaller-hooks-contrib (GPL 2 с исключением для собранных программ); setuptools (MIT) |
| Лицензия NVIDIA, не открытая | nvidia-cublas, nvidia-cuda-nvrtc, nvidia-cuda-runtime, nvidia-cudnn-cu13, nvidia-cufft, nvidia-curand, nvidia-nvjitlink |

- Пакеты NVIDIA ставятся, только если в компьютере есть подходящая видеокарта. Раздавать их вместе со своей сборкой программы без разрешения NVIDIA нельзя.
- В готовые файлы пакета av входят библиотеки FFmpeg, x264 и x265 под LGPL и GPL. Для установки у себя это ничего не меняет. Если вы раздаёте готовый образ или сборку, где они уже лежат, выполняйте условия этих лицензий.

**Программы для Windows**, если их ещё нет: Python с python.org (лицензия PSF) и Microsoft Visual C++ Redistributable (условия Microsoft). Установщик спрашивает разрешения перед каждой.

## Оформление церкви «Скала»

Логотип (`server/skala/resources/brand`), значок программы, фон «Камень» (`server/skala/resources/backgrounds/rock.png`) и рисунок гор из оформления «Закат над Скалой» взяты из материалов церкви «Скала». Лицензия программы на них не распространяется: пользуйтесь ими вместе с программой, а для своих проектов замените своими.
