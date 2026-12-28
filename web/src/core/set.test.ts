import { produce } from "immer";
import { describe, expect, test } from "vitest";
import { compare, keepMine } from "./check";
import { applyReview } from "./review";
import * as s from "./set";
import { flatten, newProject, songTitle } from "./project";
import { voice } from "./voice.testing";

const audio = (name: string) => ({ id: name.padEnd(24, "0").replace(/[^0-9a-f]/g, "a").slice(0, 24), name, duration: 200 });
const A = "1 куплет\nУтро встаёт над горой\nСвет разливается вдаль\n\nПрипев\nРадость моя в Тебе\nВечная песня моя\n\n2 куплет\nВечер укроет долины\nЗвёзды зажгутся вверху\n\nПрипев";
const SUNG = "утро встаёт над горой [1] свет разливается вдаль [2] радость моя в Тебе [1] вечная песня моя [2] вечер укроет долины [1] звёзды зажгутся вверху [2] радость моя в Тебе [1] вечная песня моя";
const rules = { linesPerSlide: 4, maxChars: 40 };

describe("что из чего получится", () => {
  test("запись без текста: слова из записи", () => {
    const chorus = "радость моя навеки в Тебе [1] сердце моё опять поёт [1] Ты на моей стороне всегда [2]";
    const sung = `утро встаёт над спящей горой [1] свет разливается тихо вдаль [2] ${chorus} вечер укроет долины внизу [1] звёзды зажгутся опять вверху [2] ${chorus}`;
    const r = s.reviewOf({ ...s.fromAudio(audio("Великий Бог.mp3")), words: voice(sung) }, rules)!;
    expect(r).not.toHaveProperty("given");
    expect(r.title).toBe("Великий Бог");
    expect(r.parts.map((p) => p.kind)).toEqual(["verse", "chorus", "verse"]);
  });
  test("запись и текст: на слайды идёт текст человека, даже если услышано другое", () => {
    const item = { ...s.fromAudio(audio("запись 1.mp3")), text: `Песня рассвета\n\n${A}`, words: voice(SUNG.replaceAll("горой", "рекой")) };
    const r = s.reviewOf(item, rules)!;
    expect(r).toMatchObject({ given: true, title: "Песня рассвета" });
    const p = produce(newProject(), (d) => void applyReview(d, r));
    const lines = flatten(p).flatMap((x) => (x.type === "lyrics" ? x.lines : []));
    expect(lines).toContain("Утро встаёт над горой");
    expect(lines.join(" ")).not.toContain("рекой");
  });
  test("только текст: распознавание не нужно", () => {
    const r = s.reviewOf(s.fromText(A, { file: "Песня рассвета.txt" }), rules)!;
    expect(r).toMatchObject({ given: true, title: "Песня рассвета" });
    expect(r).not.toHaveProperty("words");
  });
  test("запись ещё не слушали: показывать нечего", () => {
    expect(s.reviewOf(s.fromAudio(audio("а.mp3")), rules)).toBeNull();
    expect(s.reviewOf({ ...s.fromAudio(audio("а.mp3")), text: A }, rules)).toBeNull();
  });
  test("название, которое дал человек, важнее имени файла и первой строки", () => {
    expect(s.reviewOf({ ...s.fromText(`Песня рассвета\n\n${A}`), title: "Моё название" }, rules)!.title).toBe("Моё название");
  });
});

describe("к какой песне какой текст", () => {
  const set = () => [s.fromAudio(audio("01. Великий Бог.mp3")), s.fromAudio(audio("В Твоих руках.mp3")), s.fromText("Раз\n\nДва", { file: "великий бог.txt" }), s.fromText("Три\n\nЧетыре", { file: "заметки.txt" })];

  test("сами не соединяются: ни по порядку, ни по имени", () => {
    expect(set().filter((x) => x.audio && x.text)).toEqual([]);
  });
  test("одинаковые имена только предлагаются", () => {
    const x = set();
    expect(s.twins(x)).toEqual([{ audio: x[0]!.id, text: x[2]!.id }]);
    expect(s.twins([s.fromAudio(audio("запись 1.mp3")), s.fromText("Раз", { file: "запись 1.txt" })])).toHaveLength(1);
    expect(s.twins([s.fromAudio(audio("а.mp3")), s.fromText("Раз")])).toEqual([]);
  });
  test("соединить и разъединить: ничего не теряется", () => {
    const x = set();
    const joined = produce(x, (d) => s.join(d, x[1]!.id, x[3]!.id));
    expect(joined).toHaveLength(3);
    expect(joined[1]).toMatchObject({ audio: x[1]!.audio, text: "Три\n\nЧетыре", textFile: "заметки.txt" });
    const apart = produce(joined, (d) => s.split(d, x[1]!.id));
    expect(apart.map((i) => [i.audio?.name ?? "", i.text ?? ""])).toEqual([["01. Великий Бог.mp3", ""], ["В Твоих руках.mp3", ""], ["", "Три\n\nЧетыре"], ["", "Раз\n\nДва"]]);
  });
  test("новый текст вместо прежнего: прежний остаётся в наборе отдельной песней", () => {
    const x = produce(set(), (d) => s.join(d, d[0]!.id, d[2]!.id));
    const y = produce(x, (d) => s.join(d, x[0]!.id, x[2]!.id));
    expect(y[0]!.text).toBe("Три\n\nЧетыре");
    expect(y.map((i) => i.text).filter(Boolean).sort()).toEqual(["Раз\n\nДва", "Три\n\nЧетыре"]);
  });
  test("текст приложили к уже прослушанной записи: слушать заново не нужно, проверка начинается сначала", () => {
    const heard = { ...s.fromAudio(audio("а.mp3")), words: voice(SUNG), checked: true };
    const x = produce([heard, s.fromText(A)], (d) => s.join(d, heard.id, d[1]!.id));
    expect(x[0]).toMatchObject({ text: A });
    expect(x[0]!.words).toHaveLength(heard.words.length);
    expect(x[0]).not.toHaveProperty("checked");
    expect(s.reviewOf(x[0]!, rules)).toMatchObject({ given: true });
  });
});

describe("правки человека идут за его текстом", () => {
  const edited = (): s.SetItem => {
    const x = s.fromText(A, { file: "слова.txt" });
    return { ...x, review: produce(s.reviewOf(x, rules)!, (r) => void (r.parts[0]!.text = r.parts[0]!.text.replace("горой", "рекой"))) };
  };
  const first = (x: s.SetItem) => s.reviewOf(x, rules)!.parts[0]!.text.split("\n")[0];

  test("к поправленному тексту приложили запись и прослушали её", () => {
    const [x] = produce([{ ...edited(), audio: audio("а.mp3"), job: "j1" }], (d) => s.heard(d[0]!, voice(SUNG)));
    expect(first(x!)).toBe("Утро встаёт над рекой");
    expect(s.toCheck(x!, rules).open).toBe(1);
    expect(s.reviewOf(x!, rules)).toMatchObject({ given: true, audio: { name: "а.mp3" } });
    expect(x).not.toHaveProperty("job");
  });
  test("запись распознали заново: решённое второй раз не спрашивают", () => {
    const x = { ...edited(), audio: audio("а.mp3"), words: voice(SUNG) };
    const again = produce([x], (d) => {
      s.heard(d[0]!, voice(SUNG));
      keepMine(d[0]!.review!, compare(d[0]!.review!).parts[0]!.rows[0]!);
      s.heard(d[0]!, voice(SUNG));
    });
    expect(s.toCheck(again[0]!, rules).open).toBe(0);
  });
  test("текста не было, запись распознали заново: прежний черновик уступает новым словам", () => {
    const x: s.SetItem = { ...s.fromAudio(audio("а.mp3")), words: voice("раз два три") };
    const [y] = produce([{ ...x, review: s.reviewOf(x, rules)! }], (d) => s.heard(d[0]!, voice(SUNG)));
    expect(first(y!)).toBe("Утро встаёт над горой");
  });
  test("поправленный текст приложили к записи, а потом отделили", () => {
    const rec = { ...s.fromAudio(audio("а.mp3")), words: voice(SUNG) };
    const joined = produce([rec, edited()], (d) => s.join(d, rec.id, d[1]!.id));
    expect(first(joined[0]!)).toBe("Утро встаёт над рекой");
    expect(s.toCheck(joined[0]!, rules).open).toBe(1);
    const apart = produce(joined, (d) => s.split(d, rec.id));
    expect(first(apart[1]!)).toBe("Утро встаёт над рекой");
    expect(s.reviewOf(apart[1]!, rules)).not.toHaveProperty("words");
    expect(first(apart[0]!)).toBe("Утро встаёт над горой");
  });
  test("вместо текста приложили другой: прежний уходит в набор вместе с правками", () => {
    const rec = { ...edited(), audio: audio("а.mp3"), words: voice(SUNG) };
    const x = produce([rec, s.fromText("Три\n\nЧетыре")], (d) => s.join(d, rec.id, d[1]!.id));
    expect(first(x[0]!)).toBe("Три");
    expect(first(x[1]!)).toBe("Утро встаёт над рекой");
  });
  test("«Изменить текст» показывает его с правками", () => {
    expect(s.textOf(edited())).toContain("1 куплет\nУтро встаёт над рекой\n");
    expect(s.textOf(s.fromText(A))).toBe(A);
  });
});

describe("набор", () => {
  test("порядок, удаление одной песни", () => {
    let x = [s.fromText("Раз"), s.fromText("Два"), s.fromText("Три")];
    x = produce(x, (d) => s.move(d, 2, 0));
    expect(x.map((i) => i.text)).toEqual(["Три", "Раз", "Два"]);
    x = produce(x, (d) => s.remove(d, x[1]!.id));
    expect(x.map((i) => i.text)).toEqual(["Три", "Два"]);
  });
  test("на каком шаге песня", () => {
    const a = s.fromAudio(audio("а.mp3"));
    expect(s.stepOf(a)).toBe("wait");
    expect(s.stepOf({ ...a, job: "j1" })).toBe("listen");
    expect(s.stepOf({ ...a, problem: "Голос в записи не найден." })).toBe("wait");
    expect(s.stepOf({ ...a, text: A })).toBe("wait");
    // Голоса в записи нет, но текст-то есть: слайды из него сделать можно.
    expect(s.stepOf({ ...a, text: A, problem: "Голос в записи не найден." })).toBe("ready");
    expect(s.stepOf({ ...a, words: voice(SUNG) })).toBe("ready");
    expect(s.stepOf(s.fromText(A))).toBe("ready");
    expect(s.stepOf(s.fromText(" "))).toBe("empty");
  });
  test("сколько мест проверить, видно ещё в списке", () => {
    const item = { ...s.fromAudio(audio("а.mp3")), text: A, words: voice(SUNG.replaceAll("горой", "рекой")) };
    expect(s.toCheck(item, rules)).toEqual({ open: 1, unsure: 0, stranger: false });
    expect(s.toCheck({ ...item, text: "Другая\nПесня совсем\n\nДорога домой\nВетер по полю" }, rules)).toMatchObject({ stranger: true });
    expect(s.toCheck({ ...s.fromAudio(audio("а.mp3")), words: voice(SUNG.replace("горой", "горой{0.3}")) }, rules)).toMatchObject({ open: 1 });
    expect(s.toCheck(s.fromText(A), rules)).toMatchObject({ open: 0 });
  });
});

test("разные источники в одной презентации: каждая песня сама по себе и на своём месте", () => {
  const items = [
    { ...s.fromAudio(audio("Первая.mp3")), words: voice(SUNG) },
    s.fromText("Ветер по полю листья несёт\n\nДом мой не здесь", { file: "Вторая.txt" }),
    { ...s.fromAudio(audio("Третья.mp3")), text: A, words: voice(SUNG) },
  ];
  let p = newProject();
  p = produce(p, (d) => void s.addAll(d, items, null));
  expect(p.songs.map(songTitle)).toEqual(["Первая", "Вторая", "Третья"]);
  expect(p.songs.map((x) => [x.check!.text, !!x.audio, !!x.words])).toEqual([["heard", true, true], ["given", false, false], ["given", true, true]]);
  expect(new Set(flatten(p).flatMap((x) => (x.type === "lyrics" ? [x.songIndex] : [])))).toEqual(new Set([0, 1, 2]));
  // Ещё набор: встаёт после выбранной песни, порядок внутри набора сохраняется.
  p = produce(p, (d) => void s.addAll(d, [s.fromText("Раз", { file: "А1.txt" }), s.fromText("Два", { file: "А2.txt" })], d.songs[0]!.id));
  expect(p.songs.map(songTitle)).toEqual(["Первая", "А1", "А2", "Вторая", "Третья"]);
});

describe("незаконченный набор", () => {
  test("читается обратно", () => {
    const x = [{ ...s.fromAudio(audio("а.mp3")), text: A, words: voice(SUNG), job: "j1", language: "ru" as const }, s.fromText("Раз")];
    expect(s.readSet(JSON.parse(JSON.stringify(x)))).toEqual(JSON.parse(JSON.stringify(x)));
  });
  test("испорченное не мешает целому", () => {
    const good = s.fromText("Раз");
    expect(s.readSet([null, 5, { id: 7 }, good, { id: "x", audio: { id: "../../etc" } }])).toEqual([good]);
    expect(s.readSet("мусор")).toEqual([]);
  });
  test("копирование оборвалось вместе со страницей: программа просит файл снова", () => {
    const [x] = s.readSet([{ id: "a", copying: "Великий Бог.mp3", text: A }]);
    expect(x!.problem).toContain("Великий Бог.mp3");
    expect(x!.text).toBe(A);
  });
});

describe("запись к песне, которая уже есть в презентации", () => {
  const deck = () => produce(newProject(), (p) => {
    for (const title of ["Первая", "Вторая"]) applyReview(p, { ...s.reviewOf(s.fromText(A), rules)!, title });
  });
  const attached = (p: ReturnType<typeof deck>): s.SetItem => ({ ...s.forSong(p.songs[0]!), audio: audio("запись.mp3"), words: voice(SUNG.replaceAll("горой", "рекой")) });

  test("текст берём из презентации, какой он сейчас, а не каким был, когда прикладывали запись", () => {
    const p = deck();
    const x = attached(p);
    const later = produce(p, (d) => void (d.songs[0]!.parts[0]!.slides[0]!.lines[0] = "Утро встаёт над морем"));
    expect(s.reviewOf(x, p)!.parts[0]!.text).toContain("над горой");
    expect(s.reviewOf(x, later)!.parts[0]!.text).toContain("над морем");
    expect(s.reviewOf(x, later)).toMatchObject({ song: p.songs[0]!.id, given: true, audio: { name: "запись.mp3" } });
  });
  test("запись ложится в эту песню, а новые песни набора встают своим чередом", () => {
    const p = deck();
    const x = attached(p);
    const after = produce(p, (d) => void s.addAll(d, [s.fromText("В\n\nРаз\n\nДва"), x, s.fromText("Г\n\nТри\n\nЧетыре")], null));
    expect(after.songs.map(songTitle)).toEqual(["Первая", "Вторая", "В", "Г"]);
    expect(after.songs[0]).toMatchObject({ audio: { name: "запись.mp3" }, check: { text: "given", open: 1 } });
    expect(after.songs[0]!.parts).toEqual(p.songs[0]!.parts);
  });
  test("песню удалили: остаются запись и текст, какой она была", () => {
    const p = deck();
    const x = attached(p);
    const without = { ...p, songs: p.songs.slice(1) };
    const r = s.reviewOf(x, without)!;
    expect(r).not.toHaveProperty("song");
    expect(r.title).toBe("Первая");
    expect(r.parts[0]!.text).toContain("над горой");
  });
  test("запись не далась: слушать её заново, а не делать из текста вторую такую же песню", () => {
    const { words: _, ...x } = attached(deck());
    expect(s.stepOf({ ...x, problem: "Голос в записи не найден." })).toBe("wait");
  });
  test("после закрытой страницы помнит, к какой песне запись", () => {
    const x = attached(deck());
    expect(s.readSet(JSON.parse(JSON.stringify([x])))).toEqual([x]);
  });
});
