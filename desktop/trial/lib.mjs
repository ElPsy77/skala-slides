import { spawn, spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, readFileSync, existsSync, writeFileSync, rmdirSync, lstatSync } from "node:fs";
import { homedir, tmpdir } from "node:os"; import { join } from "node:path";
import { attach, until, sleep, targets, PORT } from "./cdp.mjs";
export { attach, until, sleep, targets };
export const HERE = import.meta.dirname, ROOT = process.env.SKALA_TEST_ROOT ?? join(homedir(), "SkalaSlides", "build", "проба", "Скала для зала");
export const SONG = process.env.SKALA_TEST_SONG, PYTHON = process.env.SKALA_TEST_PYTHON ?? join(homedir(), "SkalaSlides", "venv", "Scripts", "python.exe");
export const step = (t) => console.log(`  ок: ${t}`);
export const state = () => JSON.parse(readFileSync(join(ROOT, "state.json"), "utf8"));

/** Процессы программы из папки установки: только наши, чужие не трогаем. */
export function processes() {
  const out = execFileSync("pwsh.exe", ["-NoProfile", "-Command", `[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Process | Where-Object { $_.Path -like '${ROOT}\\*' } | ForEach-Object { "$($_.Id) $($_.Path.Substring(${ROOT.length + 1}))" }`], { encoding: "utf8" });
  return out.split(/\r?\n/).filter(Boolean).map((l) => ({ id: +l.split(" ")[0], path: l.slice(l.indexOf(" ") + 1) }));
}
export const names = () => processes().map((p) => p.path).sort();
export async function quiet(ms = 20000) { await until("все процессы закрылись", () => processes().length === 0, ms); }
export function killAll() { for (const p of processes()) try { process.kill(p.id); } catch {} }

export function newHome({ models = false } = {}) {
  const home = mkdtempSync(join(tmpdir(), "скала окно "));
  if (models) spawnSync("cmd", ["/c", "mklink", "/J", join(home, "models"), join(homedir(), "SkalaSlides", "models")]);
  return home;
}
export async function dropHome(home) {
  if (lstatSync(join(home, "models"), { throwIfNoEntry: false })?.isSymbolicLink()) rmdirSync(join(home, "models")); // только ссылку
  for (let i = 0; i < 20; i++) { try { rmSync(home, { recursive: true, force: true }); return; } catch { await sleep(300); } }
}
export function open(home, env = {}, ...args) {
  return spawn(join(ROOT, "Skala.exe"), args, { env: { ...process.env, SKALA_HOME: home, SKALA_PORT: "8790", WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`, ...env }, stdio: "ignore" });
}
export async function main() {
  const p = await attach("127.0.0.1:87", 60000);
  await until("главная страница", () => p.js("!!document.querySelector('.home h1')"), 30000);
  return p;
}
export const words = (p) => p.js("document.body.innerText.replaceAll('\\u00a0', ' ')");
export const dialog = (p) => p.js("(document.querySelector('dialog[open]')?.innerText ?? '').replaceAll('\\u00a0', ' ')");
export const log = (home) => readFileSync(join(home, "logs", "window.log"), "utf8");
export { spawn, join, existsSync, readFileSync, writeFileSync, mkdirSync, execFileSync };
