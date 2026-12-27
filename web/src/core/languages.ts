/** Языки, на которых программа умеет слушать песни. Значения понимает сервер: LANGUAGES в asr/engine.py. */
export const LANGUAGES = {
  ru: "Русский",
  kk: "Казахский",
  en: "Английский",
  "ru-kk": "Русский + казахский",
  "ru-en": "Русский + английский",
  auto: "Не знаю, определить автоматически",
} as const;
export type Language = keyof typeof LANGUAGES;

export const isLanguage = (x: unknown): x is Language => typeof x === "string" && Object.hasOwn(LANGUAGES, x);

/** Строка для экрана ожидания. */
export const languageNote = (l: Language) => (l === "auto" ? "Язык программа определяет сама, поэтому дольше обычного" : `Язык: ${LANGUAGES[l].toLowerCase()}`);
