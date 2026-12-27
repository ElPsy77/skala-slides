import { produce } from "immer";
import { describe, expect, test } from "vitest";
import { parseLyrics } from "./lyrics";
import { flatten, newProject } from "./project";
import * as r from "./review";
import { voice } from "./voice.testing";

const words = voice(`утро встаёт [1] тает печась{0.4} [2]
  светел Ты всегда [1] светел Ты во всём{0.5} [3]
  снова слышу песню{0.3} Твою [2]
  светел Ты всегда [1] светел Ты во всём{0.55}`);
const draft = parseLyrics("1 куплет:\nУтро встаёт\nТает печась\n\nПрипев:\nСветел Ты всегда\nСветел Ты во всём\n\n2 куплет:\nСнова слышу песню Твою\n\nПрипев");
const make = () => r.reviewFromDraft(draft, { title: "Песня рассвета", words });

describe("время частей", () => {
  test("у каждого места в песне свои границы", () => {
    const t = r.timeline(make());
    expect(t.map((x) => x.name)).toEqual(["1 куплет", "Припев", "2 куплет", "Припев"]);
    expect(t[1]!.s).toBe(words[4]!.s);
    expect(t[3]!.e).toBe(words.at(-1)!.e);
    expect(t[2]!.lines[0]!.tokens.map((x) => x.text)).toEqual(["Снова", "слышу", "песню", "Твою"]);
  });
});

describe("что проверить", () => {
  test("неуверенные слова, кроме подтверждённых повтором", () => {
    const x = make();
    expect(r.doubts(x, r.timeline(x)).map((d) => d.text)).toEqual(["печась", "песню"]);
  });
  test("исправленное и принятое слово из списка уходит", () => {
    let x = make();
    x = produce(x, (d) => void (d.parts[0]!.text = d.parts[0]!.text.replace("печась", "печаль")));
    expect(r.doubts(x, r.timeline(x)).map((d) => d.text)).toEqual(["песню"]);
    const [left] = r.doubts(x, r.timeline(x));
    x = produce(x, (d) => void d.accepted.push(left!.key));
    expect(r.doubts(x, r.timeline(x))).toEqual([]);
  });
  test("место слова в тексте части", () => {
    const x = make();
    const d = r.doubts(x, r.timeline(x))[0]!;
    expect(x.parts[0]!.text.slice(d.from, d.to)).toBe("печась");
  });
});

describe("правка частей", () => {
  test("разделить часть по строке и соединить обратно", () => {
    let x = make();
    const [occ] = x.order;
    x = produce(x, (d) => r.splitPart(d, occ!.id, 1));
    expect(x.parts.map((p) => p.text)).toEqual(["Утро встаёт", "Светел Ты всегда\nСветел Ты во всём", "Снова слышу песню Твою", "Тает печась"]);
    expect(r.timeline(x).map((t) => t.name)).toEqual(["1 куплет", "2 куплет", "Припев", "3 куплет", "Припев"]);
    x = produce(x, (d) => r.joinWithPrevious(d, d.order[1]!.id));
    expect(x.order.length).toBe(4);
    expect(x.parts[0]!.text).toBe("Утро встаёт\nТает печась");
  });
  test("деление припева делит все его повторы", () => {
    const x = produce(make(), (d) => r.splitPart(d, d.order[1]!.id, 1));
    expect(x.order.map((o) => x.parts.find((p) => p.id === o.part)!.text)).toEqual([
      "Утро встаёт\nТает печась", "Светел Ты всегда", "Светел Ты во всём", "Снова слышу песню Твою", "Светел Ты всегда", "Светел Ты во всём",
    ]);
  });
  test("замена во всём тексте", () => {
    const x = make();
    expect(r.count(x, "светел")).toBe(2);
    const y = produce(x, (d) => r.replaceAll(d, "светел", "Славен"));
    expect(y.parts[1]!.text).toBe("Славен Ты всегда\nСлавен Ты во всём");
  });
});

describe("пустая строка в тексте части", () => {
  /** Курсор отмечен чертой. Возвращает тексты частей до припева, тоже с курсором. */
  const type = (marked: string) => {
    const caret = marked.indexOf("|");
    let place: { part: string; at: number } | null = null;
    const x = produce(make(), (d) => {
      place = r.retype(d, d.order[0]!.part, marked.replace("|", ""), caret);
    });
    const { part, at } = place ?? { part: x.order[0]!.part, at: caret };
    return x.order.slice(0, -3).map((o) => {
      const text = x.parts.find((p) => p.id === o.part)!.text;
      return o.part === part ? `${text.slice(0, at)}|${text.slice(at)}` : text;
    });
  };
  test("после одного Enter можно дописать строку", () => {
    expect(type("а\n|\nб")).toEqual(["а\n|\nб"]);
  });
  test("второй Enter делит часть, курсор уходит в новую", () => {
    expect(type("а\n\n|\nб")).toEqual(["а", "|б"]);
    expect(type("а\n\n|б")).toEqual(["а", "|б"]);
    expect(type("а\n\nб|")).toEqual(["а", "б|"]);
  });
  test("вставленный текст делится по всем пустым строкам", () => {
    expect(type("а\nб\n\nв\n \n\nг|\nд")).toEqual(["а\nб", "в", "г|\nд"]);
  });
  test("пустые строки с краю ничего не делят", () => {
    expect(type("\n\nа\n\n|")).toEqual(["\n\nа\n\n|"]);
  });
  test("припев делится везде, где он звучит", () => {
    const x = produce(make(), (d) => void r.retype(d, d.order[1]!.part, "а\n\nб", 4));
    expect(r.timeline(x).map((t) => t.name)).toEqual(["1 куплет", "1 припев", "2 припев", "2 куплет", "1 припев", "2 припев"]);
  });
});

describe("в презентацию", () => {
  test("новая песня добавляется в конец", () => {
    const p = produce(newProject(), (d) => void r.applyReview(d, make()));
    expect(p.songs[0]!.title).toBe("Песня рассвета");
    expect(flatten(p).filter((s) => s.type === "lyrics").map((s) => s.note)).toEqual(["1 куплет", "Припев", "2 куплет", "Припев"]);
    expect(p.songs[0]!.words?.length).toBe(words.length);
  });
  test("повторная сверка меняет только исправленные части", () => {
    let p = produce(newProject(), (d) => void r.applyReview(d, make()));
    p = produce(p, (d) => void (d.songs[0]!.parts[1]!.slides[0]!.style = { size: 90 }));
    const again = produce(r.reviewFromSong(p.songs[0]!), (d) => void (d.parts[0]!.text = "Утро встаёт\nТает печаль"));
    const q = produce(p, (d) => void r.applyReview(d, again));
    expect(q.songs.length).toBe(1);
    expect(q.songs[0]!.id).toBe(p.songs[0]!.id);
    expect(q.songs[0]!.parts[0]!.slides[0]!.lines[1]).toBe("Тает печаль");
    expect(q.songs[0]!.parts[1]).toEqual(p.songs[0]!.parts[1]);
  });
  test("песня помнит, чей на ней текст и сколько мест осталось проверить", () => {
    const heard = produce(newProject(), (d) => void r.applyReview(d, { ...make(), accepted: ["а"] }, { open: 2 }));
    expect(heard.songs[0]!.check).toEqual({ text: "heard", settled: ["а"], open: 2 });
    const given = produce(newProject(), (d) => void r.applyReview(d, { ...make(), given: true }, { open: 0 }));
    expect(given.songs[0]!.check).toMatchObject({ text: "given", open: 0 });
    // Сверку открыли снова: решения на месте, вопросы не повторяются.
    expect(r.reviewFromSong(given.songs[0]!)).toMatchObject({ given: true, named: true });
    expect(r.reviewFromSong(heard.songs[0]!).accepted).toEqual(["а"]);
    expect(r.reviewFromSong(heard.songs[0]!)).not.toHaveProperty("given");
  });
  test("песня без записи: сверять не с чем, но источник текста известен", () => {
    const p = produce(newProject(), (d) => void r.applyReview(d, r.reviewFromDraft(draft, { given: true })));
    expect(p.songs[0]!.check).toEqual({ text: "given", settled: [] });
  });
  test("песню можно поставить после выбранной", () => {
    let p = newProject();
    for (const title of ["Первая", "Вторая"]) p = produce(p, (d) => void r.applyReview(d, { ...make(), title }));
    p = produce(p, (d) => void r.applyReview(d, { ...make(), title: "Между" }, { after: p.songs[0]!.id }));
    expect(p.songs.map((s) => s.title)).toEqual(["Первая", "Между", "Вторая"]);
  });
  test("пустые части не становятся слайдами", () => {
    const x = produce(make(), (d) => void (d.parts[2]!.text = "  \n "));
    const p = produce(newProject(), (d) => void r.applyReview(d, x));
    expect(p.songs[0]!.parts.length).toBe(2);
    expect(p.songs[0]!.order.length).toBe(3);
  });
});
