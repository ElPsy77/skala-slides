/** Готовый интерфейс (web/dist) лежит в репозитории: у обычного пользователя нет Node.
 *  Сборка записывает рядом отпечаток исходников, а проверка сверяет: не забыли ли пересобрать.
 *    node fresh.mjs stamp | check */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const out = join(process.env.SKALA_WEB_OUT ?? join(root, "dist"), "source.txt");
const onlyTests = /\.(test|testing)\.tsx?$|^src\/core\/fixtures\//;

const sources = readdirSync(join(root, "src"), { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile())
  .map((f) => join(f.parentPath, f.name).slice(root.length).replaceAll("\\", "/"))
  .filter((f) => !onlyTests.test(f));
const hash = createHash("sha256");
for (const f of [...sources, "index.html", "package-lock.json", "vite.config.ts"].sort())
  hash.update(`${f}\n${readFileSync(join(root, f), "utf8").replaceAll("\r\n", "\n")}\n`);
const now = hash.digest("hex");

if (process.argv[2] === "stamp") writeFileSync(out, `${now}\n`);
else {
  let built = "";
  try {
    built = readFileSync(out, "utf8").trim();
  } catch {
    // отпечатка нет: значит, и сборки нет
  }
  if (built !== now) {
    console.error("Исходники интерфейса изменились, а web/dist прежний. Пересоберите: bash scripts/dev/web.sh build");
    process.exit(1);
  }
  console.log("web/dist собран из этих исходников.");
}
