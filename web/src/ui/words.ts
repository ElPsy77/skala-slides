/** «3 песни», «5 слайдов»: число с правильной формой слова. */
export function plural(n: number, one: string, few: string, many: string): string {
  const [a, b] = [Math.abs(n) % 10, Math.abs(n) % 100];
  return `${n}\u00a0${b > 10 && b < 20 ? many : a === 1 ? one : a > 1 && a < 5 ? few : many}`;
}
export const slides = (n: number) => plural(n, "слайд", "слайда", "слайдов");
export const songs = (n: number) => plural(n, "песня", "песни", "песен");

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
