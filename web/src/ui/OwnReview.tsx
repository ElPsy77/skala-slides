/** Сверка песни, которая уже есть в презентации. Черновика у неё нет: каждое решение сразу уходит в саму песню и сохраняется
 *  вместе с презентацией. Закрыть экран или программу можно в любой миг, а более новому тексту нечем затереться. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { wholeStep } from "../core/history";
import { uid } from "../core/project";
import { type Review, reviewed, reviewFromSong } from "../core/review";
import { leftIn } from "../core/set";
import type { Project } from "../core/types";
import { useEditor } from "../state/editor";
import { toast } from "../state/toasts";
import { ReviewScreen } from "./Review";
import { SaveMark } from "./SaveMark";

const songIn = (p: Project | null, id: string) => p?.songs.find((x) => x.id === id);

export function OwnReview({ id, onClose }: { id: string; onClose: () => void }) {
  const song = useEditor((s) => songIn(s.project, id));
  /** Песня до сверки. Правки считаем от неё, а не от прошлой буквы: дописали строку и стёрли, и своё деление на слайды цело. */
  const [before, setBefore] = useState(song);
  /** Песня, какой её оставила последняя правка отсюда. В презентации стоит другая: её поменяли не здесь. */
  const ours = useRef(song);
  const visit = useMemo(() => ({ start: before && reviewFromSong(before), key: wholeStep(uid()) }), [before]);

  useEffect(() => {
    if (song === ours.current) return;
    ours.current = song;
    if (song) {
      setBefore(song);
      toast("Здесь теперь текст из другого окна.");
    } else {
      toast("В версии из другого окна этой песни нет.");
      onClose();
    }
  }, [song]);

  const change = useCallback((r: Review) => {
    const { edit, project } = useEditor.getState();
    if (!before || songIn(project, id) !== ours.current) return;
    edit((p) => {
      // Стёрли всё до последней буквы: пустая песня на слайдах никому не нужна, остаётся прежняя.
      const now = r !== visit.start && r.parts.some((x) => x.text.trim()) ? reviewed(before, r, p, leftIn(r).open) : before;
      p.songs[p.songs.findIndex((x) => x.id === id)] = now;
    }, visit.key);
    ours.current = songIn(useEditor.getState().project, id);
  }, [id, before, visit]);

  if (!visit.start) return null;
  const leave = () => {
    if (song !== before) toast("Слайды обновлены", { action: { label: "Отменить", run: useEditor.getState().undo } });
    onClose();
  };
  return <ReviewScreen key={visit.key} start={visit.start} done="Готово" mark={<SaveMark />} onChange={change} onDone={leave} onBack={leave} />;
}
