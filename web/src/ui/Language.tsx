import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { isLanguage, type Language, LANGUAGES } from "../core/languages";
import type { Ask } from "../state/set";
import { Button, Dialog, Switch } from "./bits";
import { clock, songs as howMany } from "./words";

const KEY = "skala:language";
const last = (): Language | null => {
  const x = localStorage.getItem(KEY);
  return isLanguage(x) ? x : null;
};

export interface Recording {
  id: string;
  name: string;
  duration: number;
  /** Готовый текст уже приложен. */
  text: boolean;
}

interface LanguageProps {
  songs: Recording[];
  /** Отделить ли голос: человек уже пробовал без этого. */
  separate: boolean;
  canSeparate: boolean;
  slow: boolean;
  onBack: () => void;
  onOther: () => void;
  /** text: готовый текст, если его вставили здесь же. */
  onStart: (asks: Ask[], text: string) => void;
}

/** Вопрос перед распознаванием. Прошлый ответ отмечен заранее, но без нажатия «Распознать» ничего не начинается. */
export function LanguageDialog({ songs, separate: wanted, canSeparate, slow, onBack, onOther, onStart }: LanguageProps) {
  const [language, setLanguage] = useState(last);
  const [own, setOwn] = useState<Record<string, Language | undefined>>({});
  const [separate, setSeparate] = useState(wanted);
  const [text, setText] = useState("");
  const list = useRef<HTMLFieldSetElement>(null);
  const [only] = songs;
  const one = songs.length === 1;
  // Окно само ставит фокус на крестик: переносим его на языки, чтобы выбирать стрелками и начинать клавишей Enter.
  useEffect(() => (list.current!.querySelector<HTMLElement>("input:checked") ?? list.current!.querySelector<HTMLElement>("input"))?.focus(), []);
  const start = () => {
    if (!language) return;
    localStorage.setItem(KEY, language);
    onStart(songs.map(({ id }) => ({ id, language: own[id] ?? language, separate })), text);
  };
  return (
    <Dialog
      title={one ? "На каком языке эта песня?" : "На каком языке эти песни?"} onClose={onBack}
      footer={<>{one && <Button kind="quiet" className="aside" onClick={onOther}>Другой файл</Button>}<Button onClick={onBack}>Назад</Button><Button kind="primary" type="submit" disabled={!language} onClick={start}>{one ? "Распознать" : `Распознать ${howMany(songs.length)}`}</Button></>}
    >
      {one && <p className="muted asked">{only!.name}, {clock(only!.duration)}</p>}
      <fieldset className="languages" ref={list}>
        <legend className="visually-hidden">{one ? "Язык песни" : "Язык песен"}</legend>
        {(Object.keys(LANGUAGES) as Language[]).map((l) => (
          <label key={l} className={l}>
            <input type="radio" name="language" value={l} checked={l === language} onChange={() => setLanguage(l)} />
            <span>{LANGUAGES[l]}{l === "auto" && <small>Программа попробует определить язык сама. Это может занять больше времени.</small>}</span>
          </label>
        ))}
      </fieldset>
      {!one && (
        <ul className="asked-list">
          {songs.map((s) => (
            <li key={s.id}>
              <span className="grow">{s.name}, {clock(s.duration)}</span>
              <select className="select" aria-label={`Язык: ${s.name}`} value={own[s.id] ?? ""} onChange={(e) => setOwn({ ...own, [s.id]: isLanguage(e.target.value) ? e.target.value : undefined })}>
                <option value="">Как у всех</option>
                {(Object.keys(LANGUAGES) as Language[]).map((l) => <option key={l} value={l}>{l === "auto" ? "Определить сам" : LANGUAGES[l]}</option>)}
              </select>
            </li>
          ))}
        </ul>
      )}
      {one && !only!.text && (
        <details className="have-text">
          <summary><ChevronDown size={16} />Есть готовый текст этой песни?</summary>
          <p className="muted small">Вставьте его, и на слайды пойдёт он. А запись программа послушает, чтобы показать, где слова расходятся.</p>
          <textarea className="paste scroll" value={text} aria-label="Готовый текст песни" placeholder={"1 куплет\nТекст песни\n\nПрипев\n…"} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.stopPropagation()} />
        </details>
      )}
      {canSeparate && (
        <div>
          <Switch label="Сначала отделить голос от музыки" checked={separate} onChange={setSeparate} />
          <p className="muted small">Помогает, когда музыка громче голоса. {slow ? `Без видеокарты это ещё около двух минут${one ? "" : " на каждую песню"}.` : "Займёт немного дольше."}</p>
        </div>
      )}
      {!one && <p className="muted small">Песни слушаются по очереди. Готовые можно проверять, не дожидаясь остальных.</p>}
    </Dialog>
  );
}
