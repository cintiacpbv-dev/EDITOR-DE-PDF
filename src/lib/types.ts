import type { PDFDocumentProxy } from 'pdfjs-dist';

/** A PDF loaded into the session. Pages reference it by id. */
export interface Source {
  id: string;
  name: string;
  bytes: Uint8Array;
  pdf: PDFDocumentProxy;
}

/** Page box in PDF user space: [x0, y0, width, height]. */
export type Box = [number, number, number, number];

export interface OcrWord {
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
}

export interface OcrResult {
  /** Rotation (degrees) of the page view the words were measured in. */
  rot: number;
  lines: OcrWord[];
  text: string;
  confidence: number;
}

export interface PageRef {
  id: string;
  /** null for a blank page created in the editor. */
  sourceId: string | null;
  index: number;
  /** Rotation stored in the original file. */
  baseRotation: number;
  /** Extra rotation added by the user. */
  rotation: number;
  box: Box;
  ocr?: OcrResult;
  /** Embedded images the user detached (moved/deleted): hidden from the page. */
  removedImages?: { op: number; rect: [number, number, number, number] }[];
}

export type FontFamily = 'sans' | 'serif' | 'mono';

interface AnnBase {
  id: string;
  pageId: string;
}

export interface TextAnn extends AnnBase {
  type: 'text';
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  size: number;
  color: string;
  font: FontFamily;
  bold: boolean;
  italic: boolean;
  align: 'left' | 'center' | 'right';
  /** Background fill; used to cover the original text when editing it. */
  bg: string | null;
  /** Grow the width with the content until the user resizes it. */
  auto?: boolean;
  /** Never shrink below this width (keeps the original text covered). */
  minW?: number;
}

export interface BoxAnn extends AnnBase {
  type: 'rect' | 'ellipse';
  x: number;
  y: number;
  w: number;
  h: number;
  stroke: string;
  fill: string | null;
  width: number;
  opacity: number;
}

export interface LineAnn extends AnnBase {
  type: 'line' | 'arrow';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stroke: string;
  width: number;
  opacity: number;
}

export interface InkAnn extends AnnBase {
  type: 'ink';
  points: [number, number][];
  stroke: string;
  width: number;
  opacity: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HighlightAnn extends AnnBase {
  type: 'highlight';
  rects: Rect[];
  color: string;
  style: 'highlight' | 'underline' | 'strike';
}

export interface ImageAnn extends AnnBase {
  type: 'image';
  x: number;
  y: number;
  w: number;
  h: number;
  src: string; // data URL (png/jpeg)
  signature?: boolean;
  /** Came from an image already inside the PDF. */
  fromPdf?: boolean;
}

export interface NoteAnn extends AnnBase {
  type: 'note';
  x: number;
  y: number;
  text: string;
  color: string;
}

export interface CoverAnn extends AnnBase {
  type: 'whiteout' | 'redact';
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}

export type Annotation =
  | TextAnn
  | BoxAnn
  | LineAnn
  | InkAnn
  | HighlightAnn
  | ImageAnn
  | NoteAnn
  | CoverAnn;

export type Position = 'tl' | 'tc' | 'tr' | 'bl' | 'bc' | 'br';

export interface NumberingSettings {
  enabled: boolean;
  template: string; // uses {n} and {total}
  start: number;
  digits: number;
  position: Position;
  size: number;
  margin: number;
  skipFirst: boolean;
  color: string;
  font: FontFamily;
  /** Draw a white label behind the number (useful on scans). */
  box: boolean;
}

export interface WatermarkSettings {
  enabled: boolean;
  text: string;
  size: number;
  opacity: number;
  angle: number;
  color: string;
}

export interface FormField {
  id: string;
  sourceId: string;
  name: string;
  kind: 'text' | 'checkbox' | 'dropdown' | 'radio';
  options?: string[];
  /** Original page index inside its source. */
  pageIndex: number;
  /** Widget rectangle in PDF user space [x0, y0, x1, y1]. */
  rect: [number, number, number, number];
  multiline?: boolean;
  /** Value for radio widgets. */
  exportValue?: string;
}

export interface Settings {
  numbering: NumberingSettings;
  watermark: WatermarkSettings;
}

export interface DocState {
  pages: PageRef[];
  annotations: Annotation[];
  settings: Settings;
  formValues: Record<string, string | boolean>;
}

export type Tool =
  | 'select'
  | 'text'
  | 'edit'
  | 'highlight'
  | 'underline'
  | 'strike'
  | 'draw'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'note'
  | 'whiteout'
  | 'redact';

export interface ToolStyle {
  color: string;
  width: number;
  size: number;
  font: FontFamily;
  highlight: string;
  fill: string | null;
}
