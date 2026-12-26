/** Пометки на сайтах и дисках, которые не относятся к названию песни. */
const NOISE = /\s*[([{][^)\]}]*(official|video|audio|lyric|live|clip|cover|remix|karaoke|remaster|prod|feat|ft\.|hd|hq|mp3|kbps|минус|плюс|караоке|клип|видео|аудио|текст|кавер|премьера|официальн|запись|слова)[^)\]}]*[)\]}]/giu;
const EMPTY = /^(aud(io)?|vid(eo)?|voice|recording?|record|track|song|untitled|new|message|запись|новая|аудио|трек|песня|голосовое|сообщение|без|названия|wa|ptt|img|\d+|[\s._-])+$/iu;

/** «03. Группа - Свят наш Бог (Official Video).mp3» → «Свят наш Бог». Пусто, если имя ни о чём не говорит. */
export function titleFromFile(file: string): string {
  let s = file.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/_+/g, " ").replace(NOISE, "").trim();
  if (EMPTY.test(s) || /^[0-9a-f]{12,}$/i.test(s)) return "";
  s = s.replace(/^\d{1,2}\s*[.)-]\s*/, "");
  const parts = s.split(/\s+[-–—]\s+/);
  s = (parts[parts.length - 1] ?? "").replace(/\s+/g, " ").trim();
  return s && s.charAt(0).toLocaleUpperCase("ru") + s.slice(1);
}

/** Название, которого ещё нет: «Прославление 27 декабря (2)». */
export function freeTitle(title: string, taken: Iterable<string>): string {
  const known = new Set(taken);
  let n = 1;
  let free = title;
  while (known.has(free)) free = `${title} (${++n})`;
  return free;
}
