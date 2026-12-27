import { useEffect, useRef, useState } from "react";
import { isLanguage, type Language, LANGUAGES } from "../core/languages";
import type { SongAudio } from "../core/types";
import { Button, Dialog, Switch } from "./bits";
import { clock } from "./words";

const KEY = "skala:language";
const last = (): Language | null => {
  const x = localStorage.getItem(KEY);
  return isLanguage(x) ? x : null;
};

/** Вопрос перед распознаванием. Прошлый ответ отмечен заранее, но без нажатия «Распознать» ничего не начинается. */
export function LanguageDialog({ audio, separate, slow, onSeparate, onBack, onOther, onStart }: { audio: SongAudio; separate: boolean; slow: boolean; onSeparate?: (on: boolean) => void; onBack: () => void; onOther: () => void; onStart: (l: Language) => void }) {
  const [language, setLanguage] = useState(last);
  const list = useRef<HTMLFieldSetElement>(null);
  // Окно само ставит фокус на крестик: переносим его на языки, чтобы выбирать стрелками и начинать клавишей Enter.
  useEffect(() => (list.current!.querySelector<HTMLElement>("input:checked") ?? list.current!.querySelector<HTMLElement>("input"))?.focus(), []);
  const start = () => {
    if (!language) return;
    localStorage.setItem(KEY, language);
    onStart(language);
  };
  return (
    <Dialog
      title="На каком языке эта песня?" onClose={onBack}
      footer={<><Button kind="quiet" className="aside" onClick={onOther}>Другой файл</Button><Button onClick={onBack}>Назад</Button><Button kind="primary" type="submit" disabled={!language} onClick={start}>Распознать</Button></>}
    >
      <p className="muted asked">{audio.name}, {clock(audio.duration)}</p>
      <fieldset className="languages" ref={list}>
        <legend className="visually-hidden">Язык песни</legend>
        {(Object.keys(LANGUAGES) as Language[]).map((l) => (
          <label key={l} className={l}>
            <input type="radio" name="language" value={l} checked={l === language} onChange={() => setLanguage(l)} />
            <span>{LANGUAGES[l]}{l === "auto" && <small>Программа попробует определить язык сама. Это может занять больше времени.</small>}</span>
          </label>
        ))}
      </fieldset>
      {onSeparate && (
        <div>
          <Switch label="Сначала отделить голос от музыки" checked={separate} onChange={onSeparate} />
          <p className="muted small">Помогает, когда музыка громче голоса. {slow ? "Без видеокарты это ещё около двух минут." : "Займёт немного дольше."}</p>
        </div>
      )}
    </Dialog>
  );
}
