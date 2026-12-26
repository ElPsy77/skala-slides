"""Файлы установки и запуска. Их открывают двойным щелчком, поэтому испорченная кодировка ломает всё сразу."""

import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
BOM = b"\xef\xbb\xbf"
BAT = sorted(ROOT.glob("*.bat"))
PS1 = sorted((ROOT / "scripts").glob("*.ps1"))
SH = sorted([*ROOT.glob("*.sh"), *(ROOT / "scripts").rglob("*.sh")])


def only_crlf(data):
    return data.count(b"\n") == data.count(b"\r\n") > 0


def test_nothing_is_missing():
    assert [f.name for f in BAT] == ["install.bat", "start.bat", "update.bat"]
    assert [f.name for f in PS1] == ["common.ps1", "install.ps1", "update.ps1"]
    assert sorted(f.name for f in SH) == ["install.sh", "start.sh", "update.sh", "web.sh"]


@pytest.mark.parametrize("f", BAT, ids=lambda f: f.name)
def test_bat_is_readable_for_cmd(f):
    """cmd не понимает метку UTF-8, а при концах строк LF теряет метки переходов."""
    data = f.read_bytes()
    assert not data.startswith(BOM) and only_crlf(data)
    assert data.decode("utf-8").splitlines()[:2] == ["@echo off", "chcp 65001 >nul"]


@pytest.mark.parametrize("f", PS1, ids=lambda f: f.name)
def test_ps1_is_readable_for_old_powershell(f):
    """PowerShell 5.1 из Windows без метки UTF-8 принимает русские буквы за чужую кодировку."""
    data = f.read_bytes()
    assert data.startswith(BOM) and only_crlf(data)


@pytest.mark.parametrize("f", SH, ids=lambda f: f.name)
def test_sh_is_readable_for_bash(f):
    data = f.read_bytes()
    assert data.startswith(b"#!/usr/bin/env bash\n") and b"\r" not in data


@pytest.mark.skipif(sys.platform != "win32", reason="нужен PowerShell из Windows")
def test_powershell_files_have_no_syntax_errors():
    check = "$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($f, [ref]$null, [ref]$e); $e | ForEach-Object { \"$f : $($_.Message)\" }"
    lines = "; ".join(f"$f = '{f}'; {check}" for f in PS1)
    r = subprocess.run(["powershell.exe", "-NoProfile", "-Command", lines], capture_output=True, timeout=60)
    assert r.returncode == 0 and r.stdout.strip() == b"", r.stdout + r.stderr


@pytest.mark.skipif(sys.platform == "win32" or not shutil.which("bash"), reason="проверяется там, где эти файлы запускают")
def test_shell_files_have_no_syntax_errors():
    r = subprocess.run(["bash", "-n", *map(str, SH)], capture_output=True, text=True, timeout=30)
    assert r.returncode == 0, r.stderr
