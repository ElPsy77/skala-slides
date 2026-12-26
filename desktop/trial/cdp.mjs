// Маленький клиент протокола Chrome: Playwright подменяет полный экран, а здесь всё как у человека.
import { DEBUG as PORT } from "../port.mjs";
export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
export async function targets() {
  try { return (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter((t) => t.type === "page"); } catch { return []; }
}
export async function until(what, f, ms = 20000) {
  const end = Date.now() + ms;
  for (let last; ; ) {
    try { const r = await f(); if (r) return r; } catch (e) { last = e; }
    if (Date.now() > end) throw new Error(`не дождался: ${what}${last ? ` (${last.message})` : ""}`);
    await sleep(80);
  }
}
export async function attach(match, ms) {
  const t = await until(`страница ${match}`, async () => (await targets()).find((x) => x.url.includes(match)), ms);
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let n = 0; const wait = new Map(); const logs = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { const { ok, no } = wait.get(m.id); wait.delete(m.id); m.error ? no(new Error(m.error.message)) : ok(m.result); }
    else if (m.method === "Runtime.consoleAPICalled") logs.push(`${m.params.type}: ${m.params.args.map((a) => a.value ?? a.description).join(" ")}`);
    else if (m.method === "Runtime.exceptionThrown") logs.push(`исключение: ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`);
    else if (m.method === "Log.entryAdded") logs.push(`${m.params.entry.level}: ${m.params.entry.text} ${m.params.entry.url ?? ""}`);
  };
  const send = (method, params = {}) => new Promise((ok, no) => { const id = ++n; wait.set(id, { ok, no }); ws.send(JSON.stringify({ id, method, params })); });
  await send("Runtime.enable"); await send("Log.enable"); await send("Page.enable");
  const js = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const place = (sel) => js(`(() => { const all = [...document.querySelectorAll(${JSON.stringify(sel.css ?? sel)})]; const e = ${sel.text ? `all.find((x) => x.textContent.includes(${JSON.stringify(sel.text)}) && x.getClientRects().length)` : "all.find((x) => x.getClientRects().length)"}; if (!e) return null; e.scrollIntoView({block:'nearest'}); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  const click = async (sel) => {
    // Щёлкаем, когда кнопка перестала двигаться.
    const [x, y] = await until(`кнопка ${JSON.stringify(sel)}`, async () => { const a = await place(sel); await sleep(90); const b = await place(sel); return a && b && a[0] === b[0] && a[1] === b[1] ? b : null; }, 8000);
    for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  };
  const key = async (k, code = k, vk = 0) => { for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key: k, code, windowsVirtualKeyCode: vk }); };
  const shot = async (file) => { const { data } = await send("Page.captureScreenshot", { format: "png" }); (await import("node:fs")).writeFileSync(file, Buffer.from(data, "base64")); };
  return { js, click, key, shot, send, logs, place, close: () => ws.close(), url: t.url };
}
