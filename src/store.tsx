import { createContext, useContext, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import type { Annotation, DocState, FormField, PageRef, Settings, Source, Tool, ToolStyle } from './lib/types';

export const defaultSettings = (): Settings => ({
  numbering: {
    enabled: false,
    template: '{n}',
    start: 1,
    digits: 1,
    position: 'br',
    size: 10,
    margin: 28,
    skipFirst: false,
    color: '#1B1A17',
    font: 'sans',
    box: false,
  },
  watermark: {
    enabled: false,
    text: 'CONFIDENCIAL',
    size: 64,
    opacity: 0.12,
    angle: 35,
    color: '#C0392B',
  },
});

export const emptyDoc = (): DocState => ({
  pages: [],
  annotations: [],
  settings: defaultSettings(),
  formValues: {},
});

export interface UIState {
  doc: DocState;
  past: DocState[];
  future: DocState[];
  fileName: string;
  tool: Tool;
  style: ToolStyle;
  selected: string | null;
  editing: string | null;
  zoom: number;
  fit: 'width' | 'page' | null;
  currentPage: number;
  selectedPages: string[];
  dirty: boolean;
  search: string;
  panel: 'pages' | null;
  modal: string | null;
}

type Action =
  | { type: 'commit'; fn: (d: DocState) => DocState }
  | { type: 'transient'; fn: (d: DocState) => DocState }
  | { type: 'checkpoint'; before: DocState }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'load'; doc: DocState; fileName: string }
  | { type: 'ui'; patch: Partial<Omit<UIState, 'doc' | 'past' | 'future'>> }
  | { type: 'style'; patch: Partial<ToolStyle> };

const HISTORY = 80;

const initial: UIState = {
  doc: emptyDoc(),
  past: [],
  future: [],
  fileName: 'documento',
  tool: 'select',
  style: { color: '#1B1A17', width: 2, size: 12, font: 'sans', highlight: '#FFE45C', fill: null },
  selected: null,
  editing: null,
  zoom: 1,
  fit: 'width',
  currentPage: 0,
  selectedPages: [],
  dirty: false,
  search: '',
  panel: 'pages',
  modal: null,
};

function reducer(s: UIState, a: Action): UIState {
  switch (a.type) {
    case 'commit': {
      const doc = a.fn(s.doc);
      if (doc === s.doc) return s;
      return { ...s, doc, past: [...s.past.slice(-HISTORY), s.doc], future: [], dirty: true };
    }
    case 'transient':
      return { ...s, doc: a.fn(s.doc) };
    case 'checkpoint':
      if (a.before === s.doc) return s;
      return { ...s, past: [...s.past.slice(-HISTORY), a.before], future: [], dirty: true };
    case 'undo': {
      if (!s.past.length) return s;
      const prev = s.past[s.past.length - 1];
      return { ...s, doc: prev, past: s.past.slice(0, -1), future: [s.doc, ...s.future], selected: null, editing: null };
    }
    case 'redo': {
      if (!s.future.length) return s;
      const [next, ...rest] = s.future;
      return { ...s, doc: next, past: [...s.past, s.doc], future: rest, selected: null, editing: null };
    }
    case 'load':
      return { ...initial, style: s.style, panel: s.panel, doc: a.doc, fileName: a.fileName };
    case 'ui':
      return { ...s, ...a.patch };
    case 'style':
      return { ...s, style: { ...s.style, ...a.patch } };
  }
}

export interface Store {
  state: UIState;
  dispatch: React.Dispatch<Action>;
  sources: Map<string, Source>;
  addSource: (s: Source) => void;
  formFields: FormField[];
  setFormFields: React.Dispatch<React.SetStateAction<FormField[]>>;
  /** Helpers */
  commit: (fn: (d: DocState) => DocState) => void;
  updateAnn: (id: string, patch: Partial<Annotation>) => void;
  addAnn: (a: Annotation, select?: boolean) => void;
  removeAnn: (id: string) => void;
  setPages: (fn: (p: PageRef[]) => PageRef[]) => void;
  toast: (msg: string, kind?: 'ok' | 'err' | 'info') => void;
  toasts: { id: number; msg: string; kind: string }[];
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initial);
  const sourcesRef = useRef(new Map<string, Source>());
  const [, bump] = useState(0);
  const [formFields, setFormFields] = useState<FormField[]>([]);
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: string }[]>([]);

  const store = useMemo<Store>(() => {
    const commit = (fn: (d: DocState) => DocState) => dispatch({ type: 'commit', fn });
    return {
      state,
      dispatch,
      sources: sourcesRef.current,
      addSource: (s) => {
        sourcesRef.current.set(s.id, s);
        bump((n) => n + 1);
      },
      formFields,
      setFormFields,
      commit,
      updateAnn: (id, patch) =>
        commit((d) => ({
          ...d,
          annotations: d.annotations.map((a) => (a.id === id ? ({ ...a, ...patch } as Annotation) : a)),
        })),
      addAnn: (a, select = true) => {
        commit((d) => ({ ...d, annotations: [...d.annotations, a] }));
        if (select) dispatch({ type: 'ui', patch: { selected: a.id } });
      },
      removeAnn: (id) => {
        commit((d) => ({ ...d, annotations: d.annotations.filter((a) => a.id !== id) }));
        dispatch({ type: 'ui', patch: { selected: null, editing: null } });
      },
      setPages: (fn) => commit((d) => ({ ...d, pages: fn(d.pages) })),
      toast: (msg, kind = 'info') => {
        const id = Date.now() + Math.random();
        setToasts((t) => [...t, { id, msg, kind }]);
        setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3800);
      },
      toasts,
    };
  }, [state, formFields, toasts]);

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error('Store missing');
  return s;
}
