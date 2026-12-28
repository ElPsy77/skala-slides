"""Склеивает инструкцию из того, что снял record.mjs: python montage.py <папка съёмки> [ширина] [кадров в секунду]

Кадры настоящие и ничем не дорисованы. Монтаж добавляет указатель мыши (в кадрах его нет), подписи, приближение, заставки
и сжимает ожидание, честно подписывая, сколько оно длилось. Звучит то место песни, которое в программе включили.
Рядом ложатся субтитры, оглавление, обложка и снимки для сайта."""

import json
import subprocess
import sys
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

TAKE = Path(sys.argv[1])
WIDTH = int(sys.argv[2]) if len(sys.argv) > 2 else 1920
FPS = int(sys.argv[3]) if len(sys.argv) > 3 else 30
K = WIDTH / 1920
HEIGHT, SCREEN, BAND = round(1080 * K), round(960 * K), round(120 * K)
FONTS = Path(__file__).resolve().parents[2] / "server/skala/resources/fonts"
NIGHT, PANEL, MILK, SAND, AMBER = (26, 20, 18), (33, 25, 22), (255, 246, 236), (242, 199, 155), (255, 138, 61)
TITLE, END, FADE, RATE = 4.0, 6.0, 0.35, 44100

log = json.loads((TAKE / "log.json").read_text(encoding="utf-8"))
OUT = TAKE / "out"
OUT.mkdir(exist_ok=True)


def font(size: float, bold: bool = False) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONTS / ("Montserrat-Bold.ttf" if bold else "GolosText-Regular.ttf"), round(size * K))


# --- время: съёмка и готовое видео ------------------------------------------------------------------
def timeline() -> tuple[np.ndarray, np.ndarray, list[dict]]:
    """Узлы времени: момент съёмки и момент в видео. Отрезки ожидания сжаты."""
    source, target = [log["start"]], [TITLE]
    slow = []
    for f in sorted(log["fast"], key=lambda x: x["from"]):
        real = f["to"] - f["from"]
        if real <= f["seconds"]:
            continue
        a = target[-1] + f["from"] - source[-1]
        source += [f["from"], f["to"]]
        target += [a, a + f["seconds"]]
        slow.append({"from": a, "to": a + f["seconds"], "real": real})
    source.append(log["end"])
    target.append(target[-1] + log["end"] - source[-2])
    return np.array(source), np.array(target), slow


SOURCE, TARGET, SLOW = timeline()
LENGTH = float(TARGET[-1]) + END


def shown(t: float) -> float:
    """Когда в видео виден этот момент съёмки."""
    return float(np.interp(t, SOURCE, TARGET))


# --- картинка ---------------------------------------------------------------------------------------------
STAMPS = {name: np.array([t for t, _ in frames]) for name, frames in log["frames"].items()}


def frame_at(name: str, t: float) -> str:
    i = int(np.searchsorted(STAMPS[name], t, "right")) - 1
    return log["frames"][name][max(0, i)][1]


@lru_cache(maxsize=4)
def picture(file: str) -> Image.Image:
    return Image.open(TAKE / file).convert("RGB")


@lru_cache(maxsize=6)
def cut(file: str, box: tuple[float, float, float, float], size: tuple[int, int]) -> Image.Image:
    im = picture(file)
    k = im.width / log["width"]
    x, y, w, h = (v * k for v in box)
    return im.resize(size, Image.LANCZOS, box=(x, y, min(im.width, x + w), min(im.height, y + h)))


def smooth(k: float) -> float:
    k = min(1.0, max(0.0, k))
    return k * k * (3 - 2 * k)


WHOLE = (0.0, 0.0, float(log["width"]), float(log["height"]))


def box_at(t: float) -> tuple[float, float, float, float]:
    now = WHOLE
    for z in log["zoom"]:
        if t < z["t"]:
            break
        k = smooth((t - z["t"]) / 0.8)
        to = tuple(z["box"]) if z["box"] else WHOLE
        now = tuple(a + (b - a) * k for a, b in zip(now, to))
    return tuple(round(v, 1) for v in now)


def pointer(size: float) -> Image.Image:
    s = 4
    im = Image.new("RGBA", (round(34 * size * s), round(46 * size * s)))
    shape = [(3, 3), (3, 34), (11, 27), (16, 39), (22, 36.5), (17, 25), (28, 25)]
    points = [(x * size * s, y * size * s) for x, y in shape]
    d = ImageDraw.Draw(im)
    d.polygon(points, fill=(255, 255, 255, 255))
    d.line([*points, points[0], points[1]], fill=(20, 14, 12, 255), width=round(2.6 * size * s), joint="curve")
    return im.resize((im.width // s, im.height // s), Image.LANCZOS)


POINTER = pointer(1.15 * K)
MOUSE = np.array(log["mouse"])
VIEWS = [(shown(v["t"]), v["name"]) for v in log["views"]]


def draw_mouse(im: Image.Image, t: float, box: tuple[float, float, float, float]) -> None:
    x, y = np.interp(t, MOUSE[:, 0], MOUSE[:, 1]), np.interp(t, MOUSE[:, 0], MOUSE[:, 2])
    k = WIDTH / box[2]
    px, py = (x - box[0]) * k, (y - box[1]) * k
    d = ImageDraw.Draw(im, "RGBA")
    for at, cx, cy in log["clicks"]:
        age = (t - at) / 0.45
        if 0 <= age < 1:
            r = (10 + 30 * smooth(age)) * K
            qx, qy = (cx - box[0]) * k, (cy - box[1]) * k
            d.ellipse((qx - r, qy - r, qx + r, qy + r), outline=(*AMBER, round(230 * (1 - age))), width=max(2, round(4 * K)))
    carried = next((g["names"] for g in reversed(log["drag"]) if g["t"] <= t), [])
    for i, name in enumerate(carried):
        f = font(25)
        w = d.textlength(name, font=f)
        top = py + (34 + i * 54) * K
        d.rounded_rectangle((px + 26 * K, top, px + 26 * K + w + 36 * K, top + 46 * K), 10 * K, fill=(*SAND, 245))
        d.text((px + 44 * K, top + 23 * K), name, font=f, fill=NIGHT, anchor="lm")
    im.paste(POINTER, (round(px - 3 * K), round(py - 3 * K)), POINTER)


def single(t: float) -> Image.Image:
    box = box_at(t)
    im = cut(frame_at("main", t), box, (WIDTH, SCREEN)).copy()
    draw_mouse(im, t, box)
    return im


def both(t: float) -> Image.Image:
    """Два окна рядом: экран зала и пульт. Сняты одновременно."""
    im = Image.new("RGB", (WIDTH, SCREEN), NIGHT)
    d = ImageDraw.Draw(im)
    hall, desk = (round(1000 * K), round(562 * K)), (round(844 * K), round(422 * K))
    a, b = (round(24 * K), round(206 * K)), (round(1052 * K), round(346 * K))
    im.paste(picture(frame_at("hall", t)).resize(hall, Image.LANCZOS), a)
    im.paste(cut(frame_at("main", t), WHOLE, desk), b)
    for (x, y), text in ((a, "Экран в зале"), (b, "Ваш экран: пульт")):
        d.text((x, y - 18 * K), text, font=font(30), fill=SAND, anchor="ls")
    return im


def view_at(out: float, name: str, t: float) -> Image.Image:
    return both(t) if name == "both" else single(t)


# --- подписи ------------------------------------------------------------------------------------------------
CAPTIONS = [{**c, "from": shown(c["t"])} for c in log["captions"]]
for one, after in zip(CAPTIONS, [*CAPTIONS[1:], {"from": LENGTH - END}]):
    one["to"] = after["from"]


@lru_cache(maxsize=64)
def band(i: int) -> Image.Image:
    im = Image.new("RGB", (WIDTH, BAND), PANEL)
    if i < 0:
        return im
    d, c = ImageDraw.Draw(im), CAPTIONS[i]
    left = 48 * K
    d.text((left, BAND / 2), c["chapter"], font=font(27, bold=True), fill=SAND, anchor="lm")
    x = left + max(d.textlength(c["chapter"], font=font(27, bold=True)), 250 * K) + 44 * K
    f, rows = font(31), [""]
    for w in c["text"].split():
        if d.textlength(f"{rows[-1]} {w}", font=f) > WIDTH - x - 48 * K:
            rows.append("")
        rows[-1] = f"{rows[-1]} {w}".strip()
    assert len(rows) <= 2, f"подпись не поместилась в две строки: {c['text']}"
    for n, row in enumerate(rows):
        d.text((x, BAND / 2 + (n - (len(rows) - 1) / 2) * 40 * K), row, font=f, fill=MILK, anchor="lm")
    return im


def band_at(out: float) -> Image.Image:
    i = max((n for n, c in enumerate(CAPTIONS) if c["from"] <= out), default=-1)
    k = (out - CAPTIONS[i]["from"]) / 0.25 if i >= 0 else 1
    return Image.blend(band(i - 1), band(i), smooth(k)) if k < 1 and i > 0 else band(i)


CARDS = {n: Image.open(TAKE / f"{n}.png").convert("RGB").resize((WIDTH, HEIGHT), Image.LANCZOS) for n in ("title", "end")}


def compose(out: float) -> Image.Image:
    if out >= LENGTH - END:
        return CARDS["end"]
    if out < TITLE:
        return CARDS["title"]
    t = float(np.interp(out, TARGET, SOURCE))
    n = max((i for i, (at, _) in enumerate(VIEWS) if at <= out), default=0)
    im = view_at(out, VIEWS[n][1], t)
    since = out - VIEWS[n][0]
    if n and since < FADE:
        im = Image.blend(view_at(out, VIEWS[n - 1][1], t), im, smooth(since / FADE))
    for s in SLOW:
        if s["from"] <= out < s["to"] and s["real"] > 2 * (s["to"] - s["from"]):
            d, f = ImageDraw.Draw(im), font(27)
            text = f"Ускорено: на самом деле {s['real']:.0f} с"
            w = d.textlength(text, font=f)
            d.rounded_rectangle((WIDTH - w - 88 * K, 84 * K, WIDTH - 36 * K, 138 * K), 10 * K, fill=SAND)
            d.text((WIDTH - 62 * K, 111 * K), text, font=f, fill=NIGHT, anchor="rm")
    page = Image.new("RGB", (WIDTH, HEIGHT), PANEL)
    page.paste(im, (0, 0))
    page.paste(band_at(out), (0, SCREEN))
    return page


def finished(out: float) -> Image.Image:
    for edge, before in ((TITLE, "title"), (LENGTH - END, None)):
        if 0 <= out - edge < FADE:
            return Image.blend(CARDS[before] if before else compose(edge - 0.01), compose(out), smooth((out - edge) / FADE))
    return compose(out)


# --- звук ------------------------------------------------------------------------------------------------------
def tune(name: str) -> np.ndarray:
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(TAKE / "songs" / name), "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32)


def soundtrack() -> np.ndarray:
    size = int(LENGTH * RATE)
    song, quiet = np.zeros(size, np.float32), np.ones(size, np.float32)
    events = log["sound"]
    for on, off in ((e, next((x for x in events[i + 1 :] if not x["on"]), None)) for i, e in enumerate(events) if e["on"]):
        a, b = shown(on["t"]), shown(off["t"]) if off else shown(on["t"]) + 5
        y = tune(on["file"])[int(on["at"] * RATE) : int((on["at"] + b - a) * RATE)].copy()
        edge = min(len(y) // 2, RATE // 12)
        y[:edge] *= np.linspace(0, 1, edge)
        y[-edge:] *= np.linspace(1, 0, edge)
        i = int(a * RATE)
        song[i : i + len(y)] += y[: size - i]
        quiet[max(0, i - RATE // 3) : i + len(y) + RATE // 2] = 0.12
    back = np.resize(tune("фон.mp3"), size)
    quiet = np.convolve(quiet, np.ones(RATE // 4) / (RATE // 4), "same")
    t = np.arange(size) / RATE
    loud = 0.11 + 0.10 * np.clip(1 - np.abs(t - TITLE / 2) / TITLE, 0, 1) + 0.10 * np.clip((t - LENGTH + END) / 2, 0, 1)
    ends = np.clip(t / 1.2, 0, 1) * np.clip((LENGTH - t) / 2.5, 0, 1)
    return (song * 0.75 + back * quiet * loud * ends).clip(-0.98, 0.98)


# --- рядом с видео -----------------------------------------------------------------------------------------------
def clock(s: float, hours: bool = True) -> str:
    return f"{int(s // 3600):02}:{int(s // 60 % 60):02}:{s % 60:06.3f}" if hours else f"{int(s // 60)}:{int(s % 60):02}"


def texts() -> list[dict]:
    cues = [f"{clock(c['from'])} --> {clock(c['to'])}\n{c['text']}" for c in CAPTIONS]
    (OUT / "tutorial.vtt").write_text("WEBVTT\n\n" + "\n\n".join(cues) + "\n", encoding="utf-8")
    chapters: list[dict] = []
    for c in CAPTIONS:
        if not chapters or chapters[-1]["title"] != c["chapter"]:
            chapters.append({"at": round(c["from"], 1), "title": c["chapter"], "lines": []})
        chapters[-1]["lines"].append(c["text"])
    (OUT / "tutorial.json").write_text(json.dumps({"length": round(LENGTH, 1), "chapters": chapters}, ensure_ascii=False, indent=1), encoding="utf-8")
    return chapters


def main() -> None:
    chapters = texts()
    (soundtrack() * 32767).astype("<i2").tofile(OUT / "sound.raw")
    video = subprocess.Popen(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{WIDTH}x{HEIGHT}", "-r", str(FPS), "-i", "-",
         "-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", str(OUT / "sound.raw"),
         "-c:v", "libx264", "-preset", "slow", "-crf", "25", "-tune", "animation", "-pix_fmt", "yuv420p", "-g", str(FPS * 5),
         "-c:a", "aac", "-b:a", "80k", "-movflags", "+faststart", "-shortest", str(OUT / "tutorial.mp4")],
        stdin=subprocess.PIPE,
    )  # fmt: skip
    for n in range(int(LENGTH * FPS)):
        video.stdin.write(finished(n / FPS).tobytes())
    video.stdin.close()
    assert video.wait() == 0
    (OUT / "sound.raw").unlink()
    CARDS["title"].resize((1280, 720), Image.LANCZOS).save(OUT / "tutorial.webp", quality=84)
    for f in sorted((TAKE / "shots").glob("*.png")):
        im = Image.open(f).convert("RGB")
        im.save(OUT / f"{f.stem}.webp", quality=84, method=6)
    size = (OUT / "tutorial.mp4").stat().st_size
    print(f"Видео {clock(LENGTH, False)}, {size / 1e6:.1f} МБ, частей {len(chapters)}: {', '.join(c['title'] for c in chapters)}")


if __name__ == "__main__":
    main()
