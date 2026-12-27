// Что бывает у людей: сняли диспетчером, упал сервер, занят порт, копия в браузере, пропали файлы, испорчена модель, не открывается папка данных, нет WebView2, браузер соседней версии ещё жив.
// node trouble.mjs [номер части]
import { attach, until, sleep, install, newHome, dropHome, open, main, words, processes, quiet, killAll, link, press, shot, step, state, log, ROOT, PROJECT, PYTHON, NOW, join, spawn, existsSync, writeFileSync, mkdirSync, failed } from "./lib.mjs";
import { ask, policy } from "../port.mjs";
import assert from "node:assert/strict"; import { renameSync, rmdirSync } from "node:fs"; import { createServer } from "node:net";
const home = newHome(); writeFileSync(join(home, "desktop.json"), JSON.stringify({ check: false }));
const pid = (tail) => processes().find((p) => p.path.endsWith(tail)).id;
const leave = async (p) => { void p.js("window.skalaClose()").catch(() => {}); await quiet(); };
const splash = async (text) => { const s = await attach("tauri.localhost", 15000); await until(`страница «${text}»`, async () => (await words(s)).includes(text), 20000); return s; };
const only = process.argv[2]; const part = async (name, f) => { if (only && only !== name) return; await f(); };
/** Две секунды гудка. Слов в нём нет, но до модели дело дойдёт. */
function tone(file) {
  const rate = 16000, size = rate * 4, wav = Buffer.alloc(44 + size);
  wav.write("RIFF"); wav.writeUInt32LE(36 + size, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(size, 40);
  for (let i = 0; i < size / 2; i++) wav.writeInt16LE(Math.round(8000 * Math.sin(i / 6)), 44 + i * 2);
  writeFileSync(file, wav);
  return file;
}
let extra;
try {
  install();
  await part("1", async () => {
    open(home); await main(); await sleep(6300);
    process.kill(pid(`${NOW}\\Skala.exe`)); await quiet(5000); step("окно сняли в диспетчере: сервер закрылся вместе с ним");
    open(home); let p = await main(); process.kill(pid("skala-server.exe")); p.close();
    const s = await splash("Программа неожиданно остановилась"); await sleep(300); await s.shot(shot("stopped"));
    const was = log(home).length; // люди щёлкают дважды: второе нажатие не должно поднимать второй сервер, пока первый открывается
    assert.equal(await s.js("(() => { const b = document.querySelector('#actions button'); b.click(); b.click(); return b.textContent; })()"), "Открыть снова"); s.close(); p = await main(); await sleep(1500);
    assert.equal(log(home).slice(was).match(/сервер/g).length, 1, log(home).slice(was)); assert.equal(processes().filter((x) => x.path.endsWith("skala-server.exe")).length, 1);
    step("сервер упал: окно объяснило, двойной щелчок открыл программу снова, и только один раз"); await leave(p);
  });
  await part("2", async () => {
    const taken = createServer().listen(8790, "127.0.0.1"); await sleep(200);
    open(home); let p = await main(); assert.match(p.url, /127.0.0.1:8791/); step("порт занят чужой программой: открылась на следующем"); await leave(p); taken.close();
    // копия в браузере, запущенная через start.bat
    extra = spawn(PYTHON, ["-X", "utf8", "-B", "-m", "skala", "--no-browser"], { cwd: join(PROJECT, "server"), env: { ...process.env, SKALA_HOME: home, SKALA_PORT: "8790" }, stdio: "ignore" });
    await until("копия в браузере", async () => (await fetch("http://127.0.0.1:8790/api/status").catch(() => null))?.ok, 20000); await sleep(400);
    open(home); const s = await splash("Скала уже открыта в браузере"); await sleep(300); await s.shot(shot("browser")); assert.equal(processes().filter((x) => x.path.includes("skala-server")).length, 0);
    await s.click({ css: "button", text: "Закрыть её и продолжить здесь" }); s.close(); p = await main(); assert.notEqual(extra.exitCode, null); step("копия в браузере: окно спросило, закрыло её и продолжило"); await leave(p);
  });
  await part("3", async () => {
    const exe = join(ROOT, "versions", NOW, "server", "skala-server.exe"); renameSync(exe, exe + ".нет");
    try { open(home); const s = await splash("Не хватает файлов программы"); await sleep(300); await s.shot(shot("files")); await s.click({ css: "button", text: "Закрыть" }); await quiet(); step("файлы удалил антивирус: сказано, что делать"); } finally { renameSync(exe + ".нет", exe); }
    // испорченная модель
    const m = join(home, "models", "gigaam-multilingual-v2"); mkdirSync(m, { recursive: true });
    for (const f of ["config.json", "multilingual_v2_rnnt_e2e_vocab.txt", ...["encoder", "e2e_decoder", "e2e_joint"].map((x) => `multilingual_v2_rnnt_${x}.int8.onnx`)]) writeFileSync(join(m, f), f === "config.json" ? "{}" : "испорчено");
    open(home); const p = await main();
    const data = { items: [], files: [tone(join(home, "гудок.wav"))], dragOperationsMask: 1 };
    for (const type of ["dragEnter", "dragOver", "drop"]) await p.send("Input.dispatchDragEvent", { type, x: 400, y: 300, data });
    await p.click({ css: ".languages .kk" }); await p.click({ css: "dialog footer button", text: "Распознать" });
    await until("объяснение про модель", async () => (await words(p)).includes("Файл модели распознавания повреждён"), 40000); await sleep(200); await p.shot(shot("damaged")); step("испорченная модель названа испорченной"); await leave(p);
  });
  await part("4", async () => {
    // Папку перенесли на другой диск, оставив ссылку, а диск отключили.
    const lost = (folder) => { const disk = newHome(); link(folder, disk); rmdirSync(disk); return folder; };
    const inside = newHome(), models = lost(join(inside, "models"));
    try {
      open(inside); const s = await splash("Не открывается папка"); assert.ok((await words(s)).includes(models), await words(s)); await sleep(300); await s.shot(shot("folder"));
      rmdirSync(models); await s.click({ css: "button", text: "Попробовать снова" }); s.close(); const p = await main(); step("ссылка models ведёт в никуда: папка названа сразу, после исправления программа открылась"); await leave(p);
    } finally { killAll(); await sleep(300); await dropHome(inside); }
    const whole = newHome(); rmdirSync(whole); lost(whole);
    try { open(whole); const said = press(1); assert.ok(said.includes("Не открывается папка") && said.includes(whole), said); await quiet(5000); step("сама папка данных ведёт в никуда: о ней сказало сообщение Windows, лишних советов нет"); } finally { rmdirSync(whole); }
  });
  await part("5", async () => {
    const nowhere = "C:\\нет такой папки"; policy("BrowserExecutableFolder", nowhere);
    try { open(home, { WEBVIEW2_BROWSER_EXECUTABLE_FOLDER: nowhere }); const said = press(7); assert.match(said, /не хватает бесплатного компонента Microsoft Edge WebView2/); await quiet(5000); step("нет WebView2: сказано по-русски и предложено скачать"); } finally { policy("BrowserExecutableFolder"); }
  });
  await part("6", async () => {
    // У соседних версий ключи браузера бывают разными. Пока жив браузер прежнего окна, WebView2 с другими ключами окно не создаёт.
    // Папка та же, но записана иначе: иначе второе окно просто уступило бы первому.
    open(home); let p = await main(); await sleep(6300);
    const before = pid(`${NOW}\\Skala.exe`), rows = log(home).length;
    open(home.replace(/\\(?=[^\\]+$)/, "\\.\\"), ask("--skala-other-version")); await until("второе окно", () => processes().filter((x) => x.path.endsWith(`${NOW}\\Skala.exe`)).length === 2); await sleep(1500);
    void p.js("window.skalaClose()").catch(() => {}); p.close(); await until("первое окно закрылось", () => !processes().some((x) => x.id === before));
    p = await main(); assert.doesNotMatch(log(home).slice(rows), /окно не создаётся/); step("браузер прежней версии ещё не закрылся: новое окно дождалось его"); await leave(p); ask();
  });
  await part("7", async () => {
    // Версия 1.2.0 ждать не умеет. Поэтому та, что уступает ей место, уходит, только когда её браузера уже нет: пока он жив, он держит файл lockfile.
    const lock = join(home, "webview", "EBWebView", "lockfile"), before = state();
    writeFileSync(join(ROOT, "state.json"), JSON.stringify({ ...before, pending: { version: NOW, attempts: 1, projects: 5 } })); // будто презентаций было пять
    const w = spawn(join(ROOT, "versions", NOW, "Skala.exe"), [], { env: { ...process.env, SKALA_HOME: home, SKALA_PORT: "8790", SKALA_ROOT: ROOT, SKALA_TRIAL: "проба", ...ask() }, stdio: "ignore" });
    const over = new Promise((r) => w.once("exit", (code) => r([code, existsSync(lock)]))); await until("окно", () => existsSync(lock));
    assert.deepEqual(await over, [3, false], "код выхода и жив ли браузер"); writeFileSync(join(ROOT, "state.json"), JSON.stringify(before)); step("версия не прошла испытание: ушла последней, прежней ничто не мешает");
  });
  console.log(log(home));
} catch (e) { await failed(e, home); } finally { extra?.kill(); killAll(); await sleep(500); await dropHome(home); }
process.exit();
