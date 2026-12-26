// Что бывает у людей: сняли диспетчером, упал сервер, занят порт, копия в браузере, пропали файлы, испорчена модель.
import { attach, until, sleep, targets, newHome, dropHome, open, main, words, names, processes, quiet, killAll, step, log, HERE, ROOT, SONG, PYTHON, join, spawn, writeFileSync, mkdirSync } from "./lib.mjs";
import assert from "node:assert/strict"; import { renameSync } from "node:fs"; import { createServer } from "node:net";
const home = newHome(); writeFileSync(join(home, "desktop.json"), JSON.stringify({ check: false }));
const pid = (tail) => processes().find((p) => p.path.endsWith(tail)).id;
const leave = async (p) => { void p.js("window.skalaClose()").catch(() => {}); await quiet(); };
const splash = async (text) => { const s = await attach("tauri.localhost", 15000); await until(`страница «${text}»`, async () => (await words(s)).includes(text), 20000); return s; };
const only = process.argv[2]; const part = async (name, f) => { if (only && only !== name) return; await f(); };
let extra;
try {
  await part("1", async () => {
    open(home); await main(); await sleep(6300);
    process.kill(pid("1.2.0\\Skala.exe")); await quiet(5000); step("окно сняли в диспетчере: сервер закрылся вместе с ним");
    open(home); let p = await main(); process.kill(pid("skala-server.exe")); p.close();
    const s = await splash("Программа неожиданно остановилась"); await sleep(300); await s.shot(join(HERE, "shot-stopped.png"));
    await s.click({ css: "button", text: "Открыть снова" }); s.close(); p = await main(); step("сервер упал: окно объяснило и открыло программу снова"); await leave(p);
  });
  await part("2", async () => {
    const taken = createServer().listen(8790, "127.0.0.1"); await sleep(200);
    open(home); let p = await main(); assert.match(p.url, /127.0.0.1:8791/); step("порт занят чужой программой: открылась на следующем"); await leave(p); taken.close();
    // копия в браузере, запущенная через start.bat
    extra = spawn(PYTHON, ["-X", "utf8", "-B", "-m", "skala", "--no-browser"], { cwd: join(HERE, "..", "..", "server"), env: { ...process.env, SKALA_HOME: home, SKALA_PORT: "8790" }, stdio: "ignore" });
    await until("копия в браузере", async () => (await fetch("http://127.0.0.1:8790/api/status").catch(() => null))?.ok, 20000); await sleep(400);
    open(home); const s = await splash("Скала уже открыта в браузере"); await sleep(300); await s.shot(join(HERE, "shot-browser.png")); assert.equal(processes().filter((x) => x.path.includes("skala-server")).length, 0);
    await s.click({ css: "button", text: "Закрыть её и продолжить здесь" }); s.close(); p = await main(); assert.notEqual(extra.exitCode, null); step("копия в браузере: окно спросило, закрыло её и продолжило"); await leave(p);
  });
  await part("3", async () => {
    const exe = join(ROOT, "versions", "1.2.0", "server", "skala-server.exe"); renameSync(exe, exe + ".нет");
    try { open(home); const s = await splash("Не хватает файлов программы"); await sleep(300); await s.shot(join(HERE, "shot-files.png")); await s.click({ css: "button", text: "Закрыть" }); await quiet(); step("файлы удалил антивирус: сказано, что делать"); } finally { renameSync(exe + ".нет", exe); }
    // испорченная модель
    const m = join(home, "models", "gigaam-multilingual-v2"); mkdirSync(m, { recursive: true });
    for (const f of ["config.json", "multilingual_v2_rnnt_e2e_vocab.txt", ...["encoder", "e2e_decoder", "e2e_joint"].map((x) => `multilingual_v2_rnnt_${x}.int8.onnx`)]) writeFileSync(join(m, f), f === "config.json" ? "{}" : "испорчено");
    open(home); let p = await main();
    const data = { items: [], files: [SONG], dragOperationsMask: 1 };
    for (const type of ["dragEnter", "dragOver", "drop"]) await p.send("Input.dispatchDragEvent", { type, x: 400, y: 300, data });
    await p.click({ css: ".languages .kk" }); await p.click({ css: "dialog footer button", text: "Распознать" });
    await until("объяснение про модель", async () => (await words(p)).includes("Файл модели распознавания повреждён"), 40000); await sleep(200); await p.shot(join(HERE, "shot-damaged.png")); step("испорченная модель названа испорченной"); await leave(p);
  });
  console.log(log(home));
} catch (e) { console.error(e); process.exitCode = 1; console.error(names()); try { console.error(log(home)); const q = (await targets())[0]; if (q) { const x = await attach(q.url, 1500); console.error(await words(x)); } } catch {} } finally { extra?.kill(); killAll(); await sleep(500); await dropHome(home); }
process.exit();
