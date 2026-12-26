/** Отладочный порт WebView2: через него проверки управляют настоящим окном программы.
 *
 *  Обычной программе порт задаёт переменная среды. Запущенная от имени администратора такие переменные не слушает,
 *  только раздел реестра HKLM: https://learn.microsoft.com/microsoft-edge/webview2/concepts/security. На машинах GitHub
 *  всё идёт от администратора, поэтому просим обоими путями. Без прав администратора запись в реестр не пройдёт, и это не беда. */
import { spawnSync } from "node:child_process";

export const DEBUG = 9333;
export const ASK = { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${DEBUG}` };

/** Настройка WebView2 для Skala.exe в реестре. Без значения: убирает её. */
export function policy(name, value) {
  const place = [`HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\${name}`, "/v", "Skala.exe", "/f"];
  spawnSync("reg", value ? ["add", ...place, "/d", value] : ["delete", ...place], { stdio: "ignore" });
}
policy("AdditionalBrowserArguments", ASK.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS);
process.once("exit", () => policy("AdditionalBrowserArguments"));
