import { Check, CloudOff, LoaderCircle } from "lucide-react";
import { useEditor } from "../state/editor";

/** Сохранено ли то, что человек поправил. Кнопки «Сохранить» в программе нет, поэтому это видно всегда. */
export function SaveMark() {
  const saving = useEditor((s) => s.saving);
  const problem = useEditor((s) => s.problem);
  if (saving === "offline" || saving === "error") return <span className="save bad" title={problem} role="alert"><CloudOff size={16} /><span>{saving === "offline" ? "Программа закрыта, правки в браузере" : "Не сохранилось, пробую снова"}</span></span>;
  if (saving === "saved") return <span className="save"><Check size={16} /><span>Сохранено</span></span>;
  return <span className="save"><LoaderCircle size={16} className="spin" /><span>Сохраняю</span></span>;
}
