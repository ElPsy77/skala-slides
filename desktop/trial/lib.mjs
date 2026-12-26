/** Общее для проб: чистая установка, запуск программы, сайт обновлений, ожидание. */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { ASK } from "../port.mjs";
import { attach, sleep, targets, until } from "./cdp.mjs";

export { attach, existsSync, join, mkdirSync, readFileSync, sleep, spawn, targets, until, writeFileSync };

const HERE = import.meta.dirname;
export const PROJECT = join(HERE, "..", "..");
/** Собранное лежит вне папки проекта: она бывает в OneDrive. Сюда же кладёт make.py. */
const PLACE = join(homedir(), "SkalaSlides", "build", "trial"), SHOTS = join(PLACE, "shots");
export const ROOT = join(PLACE, "Скала для зала"), SITE = join(PLACE, "site");
/** Номера те же, что у make.py: нынешняя версия, следующая и заведомо сломанная. */
export const NOW = /__version__ = "([\d.]+)/.exec(readFileSync(join(PROJECT, "server", "skala", "__init__.py"), "utf8"))[1];
const [major, minor, patch] = NOW.split(".").map(Number);
export const NEXT = `${major}.${minor}.${patch + 1}`, BROKEN = `${major}.${minor}.${patch + 2}-beta.1`;

const venv = join(homedir(), "SkalaSlides", "venv", "Scripts", "python.exe");
/** Python с библиотеками сервера: из установки в браузере, а если её нет, тот, что в PATH. */
export const PYTHON = existsSync(venv) ? venv : "python";

export const step = (text) => console.log(`  ок: ${text}`);
export const state = () => JSON.parse(readFileSync(join(ROOT, "state.json"), "utf8"));
/** Куда сохранить снимок экрана. */
export const shot = (name) => join(SHOTS, `${name}.png`);
mkdirSync(SHOTS, { recursive: true });

const powershell = (command) => execFileSync("pwsh.exe", ["-NoProfile", "-Command", `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${command}`], { encoding: "utf8" });
const script = (name, ...args) => execFileSync("pwsh.exe", ["-NoProfile", "-File", join(HERE, name), ...args], { encoding: "utf8" });

// --- установка -----------------------------------------------------------------------
/** Что записано о программе в «Установленных приложениях». */
export const shown = (name) => powershell(`(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SkalaSlides' -ErrorAction Ignore).${name}`).trim();

/** Каждый сценарий начинает с чистой установки. */
export function install() {
  const there = shown("InstallLocation");
  if (there && there !== ROOT) throw new Error(`«Скала» уже установлена: ${there}. Проба заняла бы её ярлык и строку в «Установленных приложениях».`);
  // NSIS не понимает кавычек вокруг _?= и /D=, поэтому строка уходит как есть. SKALA_HOME: удаление не должно видеть настоящие данные.
  const run = (file, line) => spawnSync(file, [line], { windowsVerbatimArguments: true, env: { ...process.env, SKALA_HOME: join(PLACE, "home") } }).status;
  killAll();
  if (existsSync(join(ROOT, "uninstall.exe"))) run(join(ROOT, "uninstall.exe"), `/S _?=${ROOT}`);
  rmSync(ROOT, { recursive: true, force: true });
  const code = run(join(PLACE, "out", "Skala-Setup-x64.exe"), `/S /D=${ROOT}`);
  if (code !== 0) throw new Error(`Проба не установилась (${code}). Соберите её: python desktop/trial/make.py`);
}

// --- процессы ----------------------------------------------------------------------------
/** Процессы программы из папки установки: только наши, чужие не трогаем. */
export function processes() {
  const out = powershell(`Get-Process | Where-Object { $_.Path -like '${ROOT}\\*' } | ForEach-Object { "$($_.Id) $($_.Path.Substring(${ROOT.length + 1}))" }`);
  return out.split(/\r?\n/).filter(Boolean).map((l) => ({ id: +l.split(" ")[0], path: l.slice(l.indexOf(" ") + 1) }));
}
export const names = () => processes().map((p) => p.path).sort();
export async function quiet(ms = 20000) { await until("все процессы закрылись", () => processes().length === 0, ms); }
export function killAll() { void serve(false); for (const p of processes()) try { process.kill(p.id); } catch {} }

/** Нажимает кнопку в окне Windows, которое показала проба, и возвращает его текст. 1: «ОК» или «Сохранить», 2: «Отмена», 7: «Нет». */
export const press = (button) => script("press.ps1", "-Root", ROOT, "-Button", String(button));
/** Окна программы: где стоят и какое впереди. */
export const windows = () => script("windows.ps1", "-Id", String(processes().find((p) => p.path.endsWith(`${NOW}\\Skala.exe`)).id)).split(/\r?\n/).filter((l) => l.includes("Tauri Window"));

// --- папка данных ----------------------------------------------------------------------------
/** Ссылка на папку: так люди переносят данные на другой диск. */
export function link(from, to) {
  if (spawnSync("cmd", ["/c", "mklink", "/J", from, to]).status !== 0) throw new Error(`ссылка ${from} не создалась`);
}
export function newHome({ models = false } = {}) {
  const home = mkdtempSync(join(tmpdir(), "скала окно "));
  if (models) link(join(home, "models"), join(homedir(), "SkalaSlides", "models"));
  return home;
}
export async function dropHome(home) {
  if (lstatSync(join(home, "models"), { throwIfNoEntry: false })?.isSymbolicLink()) rmdirSync(join(home, "models")); // только ссылку
  for (let i = 0; i < 20; i++) { try { rmSync(home, { recursive: true, force: true }); return; } catch { await sleep(300); } }
}

// --- программа --------------------------------------------------------------------------------
export function open(home, env = {}, ...args) {
  return spawn(join(ROOT, "Skala.exe"), args, { env: { ...process.env, SKALA_HOME: home, SKALA_PORT: "8790", ...ASK, ...env }, stdio: "ignore" });
}
export async function main() {
  const p = await attach("127.0.0.1:87", 60000);
  await until("главная страница", () => p.js("!!document.querySelector('.home h1')"), 30000);
  return p;
}
export const words = (p) => p.js("document.body.innerText.replaceAll('\\u00a0', ' ')");
export const dialog = (p) => p.js("(document.querySelector('dialog[open]')?.innerText ?? '').replaceAll('\\u00a0', ' ')");
/** Команда окну в обход кнопок страницы. */
export const shell = (p, command, args = {}) => p.js(`window.__TAURI__.core.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`);
export const log = (home) => readFileSync(join(home, "logs", "window.log"), "utf8");
/** Презентация с одним названием: по ней видно, что смена версии ничего не потеряла. */
export const create = (p) => p.js(`fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ format: 'skala-slides', version: 1, title: 'Песня рассвета', songs: [] }) }).then((r) => r.json()).then((x) => x.id)`);

/** Сценарий сорвался: печатает всё, что поможет понять почему, и снимает экран. */
export async function failed(e, home) {
  process.exitCode = 1;
  console.error(e, names());
  try { console.error(JSON.stringify(state()), log(home)); } catch {}
  try {
    const p = await attach((await targets())[0].url, 1500);
    console.error(await words(p));
    await p.shot(shot(`${basename(process.argv[1], ".mjs")}-fail`));
  } catch {}
}

let site = null;
/** Сайт обновлений на этом же компьютере. speed: килобайт в секунду, 0 без ограничения. */
export async function serve(on, speed = 0) {
  site?.kill();
  site = on ? spawn(process.execPath, [join(HERE, "site.mjs"), SITE, String(speed)], { stdio: "ignore" }) : null;
  if (on) await sleep(400);
}
