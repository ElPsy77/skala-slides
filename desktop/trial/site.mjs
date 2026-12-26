// Сайт обновлений на этом компьютере: отдаёт файлы с докачкой. site.mjs <папка> [кбайт в секунду]
import { createServer } from "node:http"; import { createReadStream, existsSync, statSync, appendFileSync } from "node:fs"; import { join } from "node:path";
const [root, speed] = [process.argv[2], +(process.argv[3] ?? 0)];
createServer((q, r) => {
  const f = join(root, decodeURIComponent(q.url)); const from = +(/bytes=(\d+)-/.exec(q.headers.range ?? "")?.[1] ?? 0);
  appendFileSync(join(root, "log.txt"), `${q.url} ${from}\n`);
  if (!existsSync(f)) return r.writeHead(404).end();
  const size = statSync(f).size;
  r.writeHead(from ? 206 : 200, { "content-length": size - from, ...(from && { "content-range": `bytes ${from}-${size - 1}/${size}` }) });
  const s = createReadStream(f, { start: from, highWaterMark: 65536 });
  if (!speed) return s.pipe(r);
  s.on("data", (c) => { r.write(c); s.pause(); setTimeout(() => s.resume(), c.length / speed); }); s.on("end", () => r.end());
}).listen(8899, "127.0.0.1");
