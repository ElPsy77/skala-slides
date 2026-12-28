/** Что это за файл: запись, презентация или картинка. */
const AUDIO = /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|wma|webm|mp4|m4v|mov|mka|mkv|aif|aiff|amr|3gp)$/i;
const DECK = /\.(pptx|ppt|pptm|ppsx|potx|skala|json|zip)$/i;
const TEXT = /\.(txt|md|lrc)$/i;

export const AUDIO_ACCEPT = "audio/*,video/mp4,video/webm,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac,.wma,.webm,.mp4,.mov,.aiff,.amr";
export const TEXT_ACCEPT = ".txt,.md,.lrc,text/plain";
export const DECK_ACCEPT = ".pptx,.ppsx,.skala,.json";

export function kindOf(file: File): "audio" | "deck" | "text" | "picture" | "other" {
  if (DECK.test(file.name)) return "deck";
  if (AUDIO.test(file.name) || /^(audio|video)\//.test(file.type)) return "audio";
  if (TEXT.test(file.name)) return "text";
  return file.type.startsWith("image/") ? "picture" : "other";
}
