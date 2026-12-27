import { AppWindow, ArrowLeft, Check, ChevronDown, CloudOff, Download, History, LoaderCircle, MonitorPlay, Play, Redo2, Undo2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { readProject } from "../core/project";
import { api, errorText } from "../state/api";
import { desktop } from "../state/desktop";
import { deckOf, settled, useEditor } from "../state/editor";
import { useIncoming } from "../state/incoming";
import { AUDIO_ACCEPT } from "../state/files";
import { useMarkDoing } from "../state/leaving";
import { go } from "../state/router";
import { useSet } from "../state/set";
import { toast, useToasts } from "../state/toasts";
import { AddSong, type Start } from "./AddSong";
import { Button, IconButton, Menu, Segmented } from "./bits";
import { DesignPanel } from "./DesignPanel";
import { ConflictDialog, ExportDialog, VersionsDialog } from "./dialogs";
import "./editor.css";
import { askScreens, knowScreens, launch, openHall, twoScreens, type Way, wayToShow } from "./launch";
import { DeskHost } from "./Operator";
import { ShowHost } from "./Show";
import { Stage } from "./Stage";
import { TextPanel } from "./TextPanel";

type Tab = "text" | "view" | "style";

function SaveMark() {
  const saving = useEditor((s) => s.saving);
  const problem = useEditor((s) => s.problem);
  if (saving === "offline" || saving === "error") return <span className="save bad" title={problem} role="alert"><CloudOff size={16} /><span>{saving === "offline" ? "Программа закрыта, правки в браузере" : "Не сохранилось, пробую снова"}</span></span>;
  if (saving === "saved") return <span className="save"><Check size={16} /><span>Сохранено</span></span>;
  return <span className="save"><LoaderCircle size={16} className="spin" /><span>Сохраняю</span></span>;
}

export function Editor({ id }: { id: string }) {
  const project = useEditor((s) => s.project);
  const saving = useEditor((s) => s.saving);
  const canUndo = useEditor((s) => s.canUndo);
  const canRedo = useEditor((s) => s.canRedo);
  const { edit, undo, redo, step, select } = useEditor.getState();
  const [problem, setProblem] = useState("");
  const [tab, setTab] = useState<Tab>("text");
  const [adding, setAdding] = useState<Start | null>(null);
  const recorder = useRef<HTMLInputElement>(null);
  const recorded = useRef("");
  const [dialog, setDialog] = useState<"export" | "versions" | null>(null);
  const [show, setShow] = useState<{ start: number; way: "second" | "here" | "window" } | null>(null);
  const incoming = useIncoming();
  useMarkDoing("show", !!show);

  const here = useRef(true);
  const load = useCallback(() => {
    setProblem("");
    settled().then(() => api.project(id)).then((raw) => {
      if (!here.current) return;
      useSet.getState().open(id);
      if (useEditor.getState().load(readProject(raw), (raw as { saved?: { by?: string } }).saved?.by) === "restored") toast("Вернул правки, которые не успели сохраниться", { action: { label: "Отменить", run: undo } });
    }, (e) => setProblem(errorText(e)));
  }, [id]);
  useEffect(() => {
    load();
    void knowScreens();
    return () => {
      here.current = false;
      useEditor.getState().close();
      useSet.getState().close();
    };
  }, [load]);
  useEffect(() => {
    if (project) document.title = `${project.title || "Без названия"} — Скала`;
  }, [project?.title]);
  useEffect(() => {
    if (!project || !incoming.song) return;
    setAdding(incoming.files.length ? { files: incoming.files } : {});
    useIncoming.setState({ files: [], song: false });
  }, [project, incoming]);

  const start = useCallback(async (from: "start" | "current", wish?: "here" | "window") => {
    const s = useEditor.getState();
    const deck = s.project ? deckOf(s.project) : [];
    if (!deck.length || show) return;
    let way: Way = wish ?? wayToShow();
    if (way === "ask") {
      toast("Разрешите браузеру управлять окнами: слайды уйдут на проектор, а пульт останется здесь.", { ms: 20000 });
      way = (await askScreens()) ? wayToShow() : "ask";
      useToasts.setState({ list: [] });
      if (way === "ask") return toast("Без разрешения слайды можно вывести в отдельном окне: перенесите его на проектор.", { action: { label: "Открыть окно", run: () => void start(from, "window") }, ms: 15000 });
    }
    (document.activeElement as HTMLElement | null)?.blur();
    if (way === "window") {
      if (!openHall(id)) return toast("Браузер не дал открыть окно. Разрешите всплывающие окна в строке адреса справа.", { tone: "error" });
    } else launch(id, way);
    setShow({ way, start: from === "start" ? 0 : Math.max(0, deck.findIndex((x) => x.key === s.selected)) });
  }, [id, show]);

  const end = useCallback((index: number) => {
    const s = useEditor.getState();
    const key = s.project && deckOf(s.project)[index]?.key;
    if (key) select(key);
    setShow(null);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }, []);

  useEffect(() => {
    if (!project || show || adding || dialog) return;
    const down = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).matches?.("input:not([type=range],[type=checkbox],[type=radio]), textarea, select");
      const ctrl = e.ctrlKey || e.metaKey;
      if (e.key === "F5") void start(e.shiftKey ? "current" : "start");
      else if (ctrl && e.code === "KeyZ" && !e.shiftKey) undo();
      else if (ctrl && (e.code === "KeyY" || (e.code === "KeyZ" && e.shiftKey))) redo();
      else if (ctrl && e.code === "KeyS") void useEditor.getState().saveNow().then((ok) => ok && toast("Сохранено. Программа делает это и сама, после каждой правки"));
      else if (!typing && !ctrl && !e.altKey && !(e.target as HTMLElement).closest?.("[role=radiogroup], [popover]") && ["ArrowRight", "ArrowDown", "PageDown"].includes(e.key)) step(1);
      else if (!typing && !ctrl && !e.altKey && !(e.target as HTMLElement).closest?.("[role=radiogroup], [popover]") && ["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) step(-1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [!!project, show, adding, dialog, start]);

  if (problem) {
    return (
      <main className="broken">
        <h1>Презентация не открылась</h1>
        <p className="muted">{problem}</p>
        <div className="row"><Button kind="primary" onClick={load}>Повторить</Button><Button onClick={() => go("/")}>К списку презентаций</Button></div>
      </main>
    );
  }
  if (!project) return <main className="broken"><p className="muted" role="status">Открываю презентацию…</p></main>;

  return (
    <>
      <main className="editor" data-tab={tab} inert={!!show || !!adding}>
        <header className="top">
          <IconButton label="К списку презентаций" onClick={() => go("/")}><ArrowLeft size={18} /></IconButton>
          <input className="deck-title" value={project.title} aria-label="Название презентации" placeholder="Без названия" onChange={(e) => edit((p) => void (p.title = e.target.value), "title")} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
          <SaveMark />
          <span className="grow" />
          <IconButton label="Отменить (Ctrl+Z)" disabled={!canUndo} onClick={undo}><Undo2 size={18} /></IconButton>
          <IconButton label="Вернуть (Ctrl+Y)" disabled={!canRedo} onClick={redo}><Redo2 size={18} /></IconButton>
          <IconButton label="Прежние версии" onClick={() => setDialog("versions")}><History size={18} /></IconButton>
          <Button className="get" aria-label={desktop ? "Сохранить как файл" : "Скачать"} onClick={() => setDialog("export")}><Download size={16} /><span>{desktop ? "В файл" : "Скачать"}</span></Button>
          <div className="split-button">
            <Button kind="primary" title="F5" aria-label="Показать" disabled={!project.songs.length} onClick={() => void start("start")}><Play size={16} fill="currentColor" /><span>Показать</span></Button>
            <Menu
              label="Как начать показ" className="button primary"
              items={[
                { label: "С начала", hint: "F5", icon: <Play size={16} />, disabled: !project.songs.length, run: () => void start("start") },
                { label: "С этого слайда", hint: "Shift+F5", icon: <Play size={16} />, disabled: !project.songs.length, run: () => void start("current") },
                ...(twoScreens() ? [{ label: "На этом экране, без пульта", icon: <MonitorPlay size={16} />, apart: true, disabled: !project.songs.length, run: () => void start("start", "here") }] : []),
                ...(desktop && twoScreens() ? [] : [{ label: "В отдельном окне для проектора", icon: <AppWindow size={16} />, apart: !twoScreens(), disabled: !project.songs.length, run: () => void start("start", "window") }]),
              ]}
            >
              <ChevronDown size={16} />
            </Menu>
          </div>
        </header>
        <TextPanel onAdd={(after) => setAdding(after ? { after } : {})} onReview={(song) => setAdding({ song })} onRecord={(song) => { recorded.current = song; recorder.current!.click(); }} />
        <input ref={recorder} type="file" hidden accept={AUDIO_ACCEPT} aria-label="Запись песни" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setAdding({ song: recorded.current, files: [f] }); }} />
        <Stage />
        <DesignPanel />
        <nav className="tabs">
          <Segmented<Tab> label="Раздел" value={tab} onChange={setTab} options={[{ value: "text", label: "Текст" }, { value: "view", label: "Просмотр" }, { value: "style", label: "Стиль" }]} />
        </nav>
      </main>
      {adding && <AddSong start={adding} onClose={() => setAdding(null)} />}
      {dialog === "export" && <ExportDialog onClose={() => setDialog(null)} />}
      {dialog === "versions" && <VersionsDialog onClose={() => setDialog(null)} />}
      {saving === "conflict" && <ConflictDialog />}
      {show && (show.way === "window"
        ? <DeskHost project={project} start={show.start} onEnd={end} />
        : <ShowHost project={project} start={show.start} onEnd={end} expand={() => launch(id, show.way as "second" | "here")} />)}
    </>
  );
}
