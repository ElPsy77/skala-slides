/** Откуда берутся песни: вставленный текст, файл, ссылка. И какой текст к какой записи относится: это всегда говорит человек. */
import { FileText, FileUp, Link2 } from "lucide-react";
import { useRef, useState } from "react";
import { parseLyrics, splitSongs } from "../core/lyrics";
import { fromText, type SetItem, titleOf } from "../core/set";
import { decodeText } from "../core/text";
import { TEXT_ACCEPT } from "../state/files";
import { Button, Dialog } from "./bits";
import { clock, songs } from "./words";

export const EXAMPLE = "1 куплет\nВставьте сюда текст песни.\n\nПрипев\nПустая строка отделяет части.";

/** Названия песен, на которые похоже делится текст. Меньше двух: песня одна. */
export function useSeveral(text: string): { parts: string[]; names: string } {
  const parts = text.trim() ? splitSongs(text) : [];
  return { parts, names: parts.map((t) => `«${titleOf(fromText(t)) || parseLyrics(t).parts[0]?.lines[0] || "без названия"}»`).join(", ") };
}

/** Поле для текста и кнопки под ним. Похоже на несколько песен: спрашиваем, делить ли. */
export function PasteText({ text, onChange, onAdd }: { text: string; onChange: (text: string) => void; onAdd: (texts: string[]) => void }) {
  const { parts, names } = useSeveral(text);
  return (
    <>
      <textarea className="paste scroll" value={text} aria-label="Текст песни" placeholder={EXAMPLE} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.stopPropagation()} />
      {parts.length > 1 ? (
        <>
          <p role="status">Похоже, здесь {songs(parts.length)}: {names}.</p>
          <div className="row">
            <Button kind="primary" onClick={() => onAdd(parts)}>Разделить на {songs(parts.length)}</Button>
            <Button onClick={() => onAdd([text])}>Это одна песня</Button>
          </div>
        </>
      ) : <Button kind="primary" disabled={!text.trim()} onClick={() => onAdd([text])}>Разложить на части</Button>}
    </>
  );
}

/** Текст для одной песни: вставить, взять из файла или из тех, что уже есть в наборе. */
export function TextDialog({ name, text: start, free, onPick, onSave, onClose }: { name: string; text: string; free: SetItem[]; onPick: (id: string) => void; onSave: (text: string, file?: string) => void; onClose: () => void }) {
  const [text, setText] = useState(start);
  const [file, setFile] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const read = async (f: File) => {
    setText(decodeText(new Uint8Array(await f.arrayBuffer())));
    setFile(f.name);
  };
  return (
    <Dialog
      title={`Текст песни «${name}»`} onClose={onClose}
      footer={<><Button kind="quiet" className="aside" onClick={() => picker.current!.click()}><FileUp size={16} />Из файла</Button><Button onClick={onClose}>Отмена</Button><Button kind="primary" disabled={!text.trim()} onClick={() => onSave(text, file)}>Готово</Button></>}
    >
      {free.length > 0 && (
        <div className="free">
          <p className="muted small">Тексты, которые уже есть в наборе:</p>
          {free.map((x) => <Button key={x.id} onClick={() => onPick(x.id)}><FileText size={16} />{x.textFile ?? (titleOf(x) || "текст без названия")}</Button>)}
        </div>
      )}
      <textarea className="paste scroll" value={text} aria-label="Текст песни" placeholder={EXAMPLE} onChange={(e) => { setText(e.target.value); setFile(""); }} />
      <input ref={picker} type="file" hidden accept={TEXT_ACCEPT} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void read(f); }} />
    </Dialog>
  );
}

/** Какая запись у этой песни: из набора или новый файл. */
export function RecordDialog({ name, free, onPick, onFile, onClose }: { name: string; free: SetItem[]; onPick: (id: string) => void; onFile: () => void; onClose: () => void }) {
  return (
    <Dialog title={`Запись песни «${name}»`} onClose={onClose} footer={<><Button onClick={onClose}>Отмена</Button><Button kind="primary" onClick={onFile}><FileUp size={16} />Выбрать файл</Button></>}>
      <div className="free">
        <p className="muted small">Записи, которые уже есть в наборе:</p>
        {free.map((x) => <Button key={x.id} onClick={() => onPick(x.id)}>{x.audio!.name}, {clock(x.audio!.duration)}</Button>)}
      </div>
    </Dialog>
  );
}

export function LinkForm({ disabled, onLink }: { disabled: boolean; onLink: (url: string) => void }) {
  const [link, setLink] = useState("");
  return (
    <>
      <form className="by-link" onSubmit={(e) => { e.preventDefault(); if (link.trim()) { onLink(link.trim()); setLink(""); } }}>
        <label className="visually-hidden" htmlFor="link">Ссылка на аудиофайл</label>
        <input id="link" className="input" value={link} placeholder="Или ссылка на аудиофайл" inputMode="url" onChange={(e) => setLink(e.target.value)} />
        <Button type="submit" disabled={!link.trim() || disabled}><Link2 size={16} />Скачать</Button>
      </form>
      <p className="muted small">Подойдёт прямая ссылка на файл, Google Диск, Яндекс Диск или Dropbox с открытым доступом. С YouTube и музыкальных сервисов скачивать нельзя.</p>
    </>
  );
}
