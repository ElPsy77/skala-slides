/** «3 песни», «5 слайдов»: число с правильной формой слова. */
export function plural(n: number, one: string, few: string, many: string): string {
  const [a, b] = [Math.abs(n) % 10, Math.abs(n) % 100];
  return `${n}\u00a0${b > 10 && b < 20 ? many : a === 1 ? one : a > 1 && a < 5 ? few : many}`;
}
export const slides = (n: number) => plural(n, "слайд", "слайда", "слайдов");
export const songs = (n: number) => plural(n, "песня", "песни", "песен");
export const places = (n: number) => plural(n, "место", "места", "мест");

/** «870 МБ», «2,8 ГБ». Считаем как Проводник скачиваний: в миллионах байт. */
export function megabytes(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1).replace(".", ",")}\u00a0ГБ` : `${Math.max(bytes ? 1 : 0, Math.round(bytes / 1e6))}\u00a0МБ`;
}

/** «, осталось около 4 минут». Первые секунды молчим: скорость ещё непонятна. */
export function timeLeft(start: { at: number; done: number }, done: number, total: number, now = Date.now()): string {
  const passed = (now - start.at) / 1000;
  if (passed < 4 || done <= start.done) return "";
  const minutes = Math.ceil(((total - done) * passed) / (done - start.done) / 60);
  return minutes <= 1 ? ", осталось меньше минуты" : `, осталось около ${plural(minutes, "минуты", "минут", "минут")}`;
}

/** «27 декабря 2026» из «2026-12-27». */
export function day(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("ru", { day: "numeric", month: "long", year: "numeric" }).replace(/\s*г\.$/, "");
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `сегодня, ${time}`;
  if (days === 1) return `вчера, ${time}`;
  return d.toLocaleDateString("ru", { day: "numeric", month: "long", ...(d.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });
}
