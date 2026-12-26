"""Короткие настоящие файлы в разных форматах, собранные на лету."""

from fractions import Fraction
from pathlib import Path

import av
import numpy as np

FORMATS = {
    "mp3": ("mp3", "mp3", "libmp3lame"),
    "wav": ("wav", "wav", "pcm_s16le"),
    "m4a": ("m4a", "mp4", "aac"),
    "ogg": ("ogg", "ogg", "vorbis"),
    "opus": ("opus", "ogg", "libopus"),
    "flac": ("flac", "flac", "flac"),
    "wma": ("wma", "asf", "wmav2"),
    "webm": ("webm", "webm", "libopus"),
}


def tone(seconds=2.0, rate=44100, freq=440.0):
    t = np.arange(int(seconds * rate)) / rate
    x = (0.4 * np.sin(2 * np.pi * freq * t)).astype(np.float32)
    return np.stack([x, x])


def write_audio(path: Path, kind: str, seconds=2.0) -> Path:
    ext, container, codec = FORMATS[kind]
    rate = 48000 if "opus" in codec else 44100
    f = path / f"проба.{ext}"
    x = tone(seconds, rate)
    with av.open(str(f), "w", format=container) as c:
        s = c.add_stream(codec, rate=rate, layout="stereo")
        if not codec.startswith("pcm"):
            s.codec_context.bit_rate = 128_000
        if codec == "vorbis":  # встроенный кодировщик помечен экспериментальным
            s.codec_context.options = {"strict": "experimental"}
        s.codec_context.open()
        fmt = s.codec_context.format.name if s.codec_context.format else "fltp"
        frame = av.AudioFrame.from_ndarray(x, format="fltp", layout="stereo")
        frame.sample_rate, frame.pts, frame.time_base = rate, 0, Fraction(1, rate)
        rs = av.AudioResampler(format=fmt, layout="stereo", rate=rate, frame_size=s.codec_context.frame_size or None)
        for piece in rs.resample(frame) + rs.resample(None):
            c.mux(s.encode(piece))
        c.mux(s.encode(None))
    return f


def write_silent_video(path: Path) -> Path:
    f = path / "немое.mp4"
    with av.open(str(f), "w") as c:
        s = c.add_stream("mpeg4", rate=10)
        s.cctx.width, s.cctx.height, s.cctx.pix_fmt = 64, 64, "yuv420p"
        for _ in range(10):
            c.mux(s.encode(av.VideoFrame.from_ndarray(np.zeros((64, 64, 3), np.uint8), format="rgb24")))
        c.mux(s.encode(None))
    return f
