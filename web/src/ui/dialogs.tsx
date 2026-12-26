import { Download, FileType } from "lucide-react";
import { useEffect, useState } from "react";
import { onlyHere } from "../core/compare";
import { readProject } from "../core/project";
import { buildDeck } from "../core/scene";
import type { Project } from "../core/types";
import { api, download, errorText, type FontInfo, type Version } from "../state/api";
import { desktop } from "../state/desktop";
import { deckOf, useEditor } from "../state/editor";
import { loadFont, measure } from "../state/fonts";
import { toast } from "../state/toasts";
import { Button, Dialog } from "./bits";
import { fontsOf } from "./Show";
import { slides, songs, when } from "./words";

/** Файл на месте: в браузере он в «Загрузках», настольная версия покажет его в Проводнике. */
export function tellSaved(name: string | null): void {
  if (!name) return;
  if (desktop) toast(`Сохранено: «${name}»`, { action: { label: "Показать в папке", run: () => void desktop!.showSaved() } });
  else toast(`Скачан файл «${name}»`);
}

const GET = desktop ? "Сохранить" : "Скачать";

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project)!;
  const [busy, setBusy] = useState("");
  const [fonts, setFonts] = useState<FontInfo[]>([]);
  useEffect(() => void api.fonts().then(setFonts, () => {}), []);
  const used = [...new Set([...fontsOf(project), ...(project.style.caption && project.style.background.kind === "sunset" ? ["Roboto Condensed"] : [])])].filter((f) => f !== "Arial");
  const run = async (what: string, work: () => Promise<string | null>) => {
    setBusy(what);
    try {
      tellSaved(await work());
    } catch (e) {
      toast(errorText(e), { tone: "error" });
    }
    setBusy("");
  };
  const pptx = async () => {
    await Promise.all(["Roboto Condensed", ...fontsOf(project)].map(loadFont));
    return download("/api/export/pptx", buildDeck(project, measure));
  };
  const file = async () => {
    // Файл проекта собирает сервер, поэтому сначала дожидаемся, пока последние правки окажутся на диске.
    if (!(await useEditor.getState().saveNow())) throw new Error("not saved");
    return download(`/api/projects/${project.id}/file`);
  };
  return (
    <Dialog title={`${GET} презентацию`} onClose={onClose}>
      <section className="export">
        <div className="grow">
          <h3>PowerPoint, .pptx</h3>
          <p className="muted">{slides(deckOf(project).length)}. Текст остаётся текстом, его можно править в PowerPoint.</p>
          {used.map((f) => (
            <p key={f} className="small note">
              Шрифт {f} должен стоять на том компьютере, где откроют файл, иначе PowerPoint заменит его.
              {fonts.some((x) => x.family === f && x.bundled) && <> <button type="button" className="link" disabled={!!busy} onClick={() => void run("font", () => download(`/api/fonts/files?family=${encodeURIComponent(f)}`))}>{GET} шрифт</button></>}
            </p>
          ))}
        </div>
        <Button kind="primary" disabled={!!busy || !project.songs.length} onClick={() => void run("pptx", pptx)}><Download size={16} />{busy === "pptx" ? "Готовлю…" : GET}</Button>
      </section>
      <section className="export">
        <div className="grow">
          <h3>Файл проекта, .skala</h3>
          <p className="muted">Всё вместе с картинками. Откроется в этой же программе на другом компьютере.</p>
        </div>
        <Button disabled={!!busy} onClick={() => void run("file", file)}><FileType size={16} />{GET}</Button>
      </section>
    </Dialog>
  );
}

export function VersionsDialog({ onClose }: { onClose: () => void }) {
  const id = useEditor((s) => s.project!.id);
  const [list, setList] = useState<Version[] | null>(null);
  useEffect(() => void api.versions(id).then(setList, (e) => { toast(errorText(e), { tone: "error" }); onClose(); }), [id]);
  const take = async (v: Version) => {
    try {
      const old = readProject(await api.version(id, v.name));
      useEditor.getState().replace(old);
      toast(`Открыта версия: ${when(v.savedAt)}`, { action: { label: "Вернуть как было", run: useEditor.getState().undo } });
      onClose();
    } catch (e) {
      toast(errorText(e), { tone: "error" });
    }
  };
  return (
    <Dialog title="Прежние версии" onClose={onClose}>
      {list?.length === 0 && <p className="muted">Прежних версий пока нет. Программа сохраняет их сама, пока вы работаете.</p>}
      <ul className="versions">{list?.map((v) => <li key={v.name}><span className="grow">{when(v.savedAt)}<span className="muted small">{v.songs ? [songs(v.songs), v.slides ? slides(v.slides) : ""].filter(Boolean).join(", ") : "без песен"}</span></span><Button onClick={() => void take(v)}>Вернуться к ней</Button></li>)}</ul>
    </Dialog>
  );
}

function Side({ name, project, against }: { name: string; project: Project; against: Project }) {
  const own = onlyHere(project, against);
  return (
    <li>
      <span className="grow">
        <strong>{name}</strong>
        <span className="muted small">{project.songs.length ? songs(project.songs.length) : "без песен"}, {slides(deckOf(project).length)}{project.title !== against.title && `, «${project.title}»`}</span>
        {own.length > 0 && <span className="small">Только здесь: {own.slice(0, 3).map((l) => `«${l}»`).join(", ")}{own.length > 3 && ` и ещё ${own.length - 3}`}</span>}
      </span>
    </li>
  );
}

export function ConflictDialog() {
  const project = useEditor((s) => s.project)!;
  const other = useEditor((s) => s.other)!;
  const { resolve } = useEditor.getState();
  return (
    <Dialog
      title="Презентацию изменили в другом окне"
      footer={<><Button onClick={() => resolve("theirs")}>Взять другую</Button><Button kind="primary" onClick={() => resolve("mine")}>Оставить эту</Button></>}
    >
      <p>Выберите, с какой версией продолжить. Вторая останется в «Прежних версиях».</p>
      <ul className="versions sides">
        <Side name="Эта, открытая здесь" project={project} against={other} />
        <Side name={`Другая, сохранена ${when(other.updatedAt)}`} project={other} against={project} />
      </ul>
    </Dialog>
  );
}
