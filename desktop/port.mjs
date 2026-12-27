/** Отладочный порт WebView2: через него проверки управляют настоящим окном программы.
 *
 *  Обычной программе порт задаёт переменная среды. Запущенная от имени администратора такие переменные не слушает,
 *  только раздел реестра HKLM: https://learn.microsoft.com/microsoft-edge/webview2/concepts/security. На машинах GitHub
 *  всё идёт от администратора, поэтому просим обоими путями. Без прав администратора запись в реестр не пройдёт, и это не беда. */
import { spawnSync } from "node:child_process";

export const DEBUG = 9333;

/** Настройка WebView2 для Skala.exe в реестре. Без значения: убирает её. */
export function policy(name, value) {
  const place = [`HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\${name}`, "/v", "Skala.exe", "/f"];
  spawnSync("reg", value ? ["add", ...place, "/d", value] : ["delete", ...place], { stdio: "ignore" });
}

/** Просит об этом для следующего запуска и возвращает для него переменные среды. more: ещё ключи браузеру. */
export function ask(more = "") {
  const keys = `--remote-debugging-port=${DEBUG} ${more}`.trim();
  policy("AdditionalBrowserArguments", keys);
  return { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: keys };
}
export const ASK = ask();
process.once("exit", () => policy("AdditionalBrowserArguments"));
