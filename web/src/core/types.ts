/** Слово, услышанное в записи: текст, начало и конец в секундах, уверенность от 0 до 1. */
export interface Word {
  w: string;
  s: number;
  e: number;
  p: number;
}

export type PartKind = "verse" | "prechorus" | "chorus" | "bridge" | "intro" | "outro" | "other";

export type Align = "left" | "center" | "right";
export type Position = "top" | "middle" | "bottom";
export type BackgroundKind = "rock" | "sunset" | "color" | "image";

export interface Background {
  kind: BackgroundKind;
  /** Цвет заливки; под картинкой виден, пока она грузится. */
  color: string;
  image?: string;
  /** Затемнение картинки, 0…0.9. */
  dim: number;
}

/** Всё, что можно поменять и у всей презентации, и у отдельного слайда. */
export interface SlideStyle {
  font: string;
  /** Размер в пикселях кадра шириной 1920. */
  size: number;
  bold: boolean;
  color: string;
  align: Align;
  position: Position;
  /** Интервал в долях размера шрифта. */
  lineHeight: number;
  uppercase: boolean;
  shadow: boolean;
  background: Background;
}

export interface Style extends SlideStyle {
  /** Подпись внизу: название песни и номер слайда. */
  caption: boolean;
}

export interface Slide {
  id: string;
  lines: string[];
  style?: Partial<SlideStyle>;
}

export interface Part {
  id: string;
  kind: PartKind;
  /** Своё название вместо «Припев» или «2 куплет». */
  label?: string;
  slides: Slide[];
  /** Слайды разбиты вручную: смена числа строк их не трогает. */
  manual?: boolean;
}

/** Место части в песне. Припев хранится один раз, а встречается несколько. */
export interface Occurrence {
  id: string;
  part: string;
}

export interface SongAudio {
  id: string;
  name: string;
  duration: number;
}

export interface Song {
  id: string;
  title: string;
  parts: Part[];
  order: Occurrence[];
  audio?: SongAudio;
  words?: Word[];
}

export type TransitionKind = "none" | "fade" | "black";

export interface Project {
  format: "skala-slides";
  version: 1;
  id: string;
  rev: number;
  title: string;
  createdAt: string;
  updatedAt: string;
  style: Style;
  songs: Song[];
  /** Слайды с логотипом, как в образце: в начале, между песнями и в конце. */
  logo: { start: boolean; between: boolean; end: boolean };
  linesPerSlide: number;
  maxChars: number;
  transition: { kind: TransitionKind; ms: number };
  slideCount?: number;
  cover?: { lines: string[]; style: Style };
}

/** Текст песни до превращения в слайды: части и порядок их исполнения. */
export interface DraftPart {
  kind: PartKind;
  label?: string;
  lines: string[];
}

export interface Draft {
  title?: string;
  parts: DraftPart[];
  /** Номера частей по порядку; припев встречается несколько раз. */
  order: number[];
}
