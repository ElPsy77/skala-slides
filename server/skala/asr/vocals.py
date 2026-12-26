"""Отделение голоса от музыки: UVR MDX-Net Voc FT в ONNX."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

import numpy as np

RATE = 44100
MODEL_FILE = "UVR-MDX-NET-Voc_FT.onnx"

_FFT, _HOP, _BINS, _FRAMES, _GAIN = 7680, 1024, 3072, 256, 1.021
_CHUNK = _HOP * (_FRAMES - 1)
_TRIM = _FFT // 2


class VocalSeparator:
    def __init__(self, path: Path, providers: list, options=None):
        import onnxruntime as ort

        self._session = ort.InferenceSession(str(path), options, providers=providers)
        self._input = self._session.get_inputs()[0].name
        self._window = np.hanning(_FFT + 1)[:-1].astype(np.float32)

    def _spectrum(self, x: np.ndarray) -> np.ndarray:
        x = np.pad(x, ((0, 0), (_TRIM, _TRIM)), mode="reflect")
        frames = np.lib.stride_tricks.sliding_window_view(x, _FFT, axis=-1)[:, ::_HOP]
        s = np.fft.rfft(frames * self._window, axis=-1).transpose(0, 2, 1)[:, :_BINS]
        out = np.empty((1, 4, _BINS, _FRAMES), np.float32)
        out[0, 0], out[0, 1], out[0, 2], out[0, 3] = s[0].real, s[0].imag, s[1].real, s[1].imag
        out[:, :, :3] = 0
        return out

    def _sound(self, y: np.ndarray) -> np.ndarray:
        s = np.zeros((2, _FRAMES, _FFT // 2 + 1), np.complex64)
        s[0, :, :_BINS] = (y[0, 0] + 1j * y[0, 1]).T
        s[1, :, :_BINS] = (y[0, 2] + 1j * y[0, 3]).T
        frames = np.fft.irfft(s, n=_FFT, axis=-1).astype(np.float32) * self._window
        size = _FFT + _HOP * (_FRAMES - 1)
        out, norm = np.zeros((2, size), np.float32), np.zeros(size, np.float32)
        weight = self._window**2
        for t in range(_FRAMES):
            a = t * _HOP
            out[:, a : a + _FFT] += frames[:, t]
            norm[a : a + _FFT] += weight
        out /= np.maximum(norm, 1e-8)
        return out[:, _TRIM : size - _TRIM]

    def __call__(self, x: np.ndarray, step: Callable[[float], None]) -> np.ndarray:
        """x: стерео 44,1 кГц. step(доля) вызывается перед каждым куском и может прервать работу."""
        n = x.shape[1]
        useful = _CHUNK - 2 * _TRIM
        pad = useful - n % useful
        padded = np.concatenate([np.zeros((2, _TRIM), np.float32), x, np.zeros((2, pad + _TRIM), np.float32)], axis=1)
        out = np.empty((2, n + pad), np.float32)
        for i in range(0, n + pad, useful):
            step(i / (n + pad))
            y = self._session.run(None, {self._input: self._spectrum(padded[:, i : i + _CHUNK])})[0]
            out[:, i : i + useful] = self._sound(y)[:, _TRIM:-_TRIM]
        return out[:, :n] * _GAIN
