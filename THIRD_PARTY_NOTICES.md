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

**Слова гимна Казахстана** в тестах: официальный текст и то, что услышала программа. Сама запись в репозиторий не входит.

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
| Лицензия NVIDIA, не открытая | nvidia-cublas, nvidia-cuda-nvrtc, nvidia-cuda-runtime, nvidia-cudnn-cu13, nvidia-cufft, nvidia-curand, nvidia-nvjitlink |

- Пакеты NVIDIA ставятся, только если в компьютере есть подходящая видеокарта. Раздавать их вместе со своей сборкой программы без разрешения NVIDIA нельзя.
- В готовые файлы пакета av входят библиотеки FFmpeg, x264 и x265 под LGPL и GPL. Для установки у себя это ничего не меняет. Если вы раздаёте готовый образ или сборку, где они уже лежат, выполняйте условия этих лицензий.

**Программы для Windows**, если их ещё нет: Python с python.org (лицензия PSF) и Microsoft Visual C++ Redistributable (условия Microsoft). Установщик спрашивает разрешения перед каждой.

## Оформление церкви «Скала»

Логотип (`server/skala/resources/brand`), значок программы, фон «Камень» (`server/skala/resources/backgrounds/rock.png`) и рисунок гор из оформления «Закат над Скалой» взяты из материалов церкви «Скала». Лицензия программы на них не распространяется: пользуйтесь ими вместе с программой, а для своих проектов замените своими.
