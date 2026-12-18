"use client";

import { useImperativeHandle, useLayoutEffect, useRef, type CSSProperties, type Ref } from "react";
import { baseKeymap } from "prosemirror-commands";
import { closeHistory, history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { Fragment, Schema, Slice, type Node as DocNode } from "prosemirror-model";
import { EditorState, Plugin, TextSelection, type Command } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { repairLimitVariable } from "@/lib/math/latex";
import { renderLatex, splitMath } from "./math-text";

export interface QuestionRange { start: number; end: number }

export interface QuestionInputHandle {
  getSelection: () => QuestionRange;
  replace: (range: QuestionRange, text: string, focus?: boolean) => void;
}

interface QuestionInputProps {
  ref: Ref<QuestionInputHandle>;
  label: string;
  value: string;
  readOnly: boolean;
  style: CSSProperties;
  onChange: (text: string) => void;
  onPaste: (clipboard: DataTransfer, range: QuestionRange) => void;
  onEditFormula: (start: number, end: number) => void;
}

function formulaButton(node: DocNode): HTMLButtonElement {
  const source: string = node.attrs.source;
  const [segment] = splitMath(source);
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.tex = source;
  button.contentEditable = "false";
  button.title = "点此编辑公式";
  button.setAttribute("aria-label", "编辑公式 " + segment.value);
  if (segment.kind === "math") {
    button.className = segment.display ? "question-formula question-formula-block" : "question-formula";
    try {
      button.innerHTML = renderLatex(segment.value, segment.display, true);
    } catch {
      button.textContent = "待修正公式";
    }
  }
  return button;
}

const schema = new Schema({
  nodes: {
    doc: { content: "paragraph" },
    paragraph: {
      content: "inline*", whitespace: "pre",
      parseDOM: [{ tag: "p" }], toDOM: () => ["p", 0],
    },
    text: { group: "inline" },
    hard_break: {
      inline: true, group: "inline", selectable: false, leafText: () => "\n",
      parseDOM: [{ tag: "br" }], toDOM: () => ["br"],
    },
    formula: {
      inline: true, group: "inline", atom: true, attrs: { source: {} },
      leafText: node => node.attrs.source, toDOM: formulaButton,
      parseDOM: [{ tag: "button[data-tex]", getAttrs: element => {
        const source = element.getAttribute("data-tex") ?? "";
        const segments = splitMath(source);
        return segments.length === 1 && segments[0].kind === "math" ? { source: repairLimitVariable(source) } : false;
      } }],
    },
  },
});

function questionContent(text: string): Fragment {
  const nodes: DocNode[] = [];
  const source = text.replace(/\r\n?/g, "\n");
  for (const part of splitMath(source)) {
    if (part.kind === "math") {
      nodes.push(schema.nodes.formula.create({ source: repairLimitVariable(source.slice(part.start, part.end)) }));
    } else {
      part.value.split("\n").forEach((line, i) => {
        if (i > 0) nodes.push(schema.nodes.hard_break.create());
        if (line) nodes.push(schema.text(line));
      });
    }
  }
  return Fragment.fromArray(nodes);
}

// Positions in the editor count a formula as one item. Clipboard repairs and
// the formula dialog use UTF-16 offsets in the delimited question sent to students.
function sourceOffset(doc: DocNode, position: number): number {
  return doc.textBetween(0, position).length;
}

function editorPosition(doc: DocNode, offset: number, rightEdge: boolean): number {
  const paragraph = doc.firstChild!;
  let pos = 1;
  let remaining = Math.max(0, offset);
  for (const child of paragraph.children) {
    if (!remaining) return pos;
    const length = child.textContent.length;
    if (remaining < length) return pos + (child.isText ? remaining : Number(rightEdge));
    remaining -= length;
    pos += child.nodeSize;
  }
  return pos;
}

function questionRange(state: EditorState): QuestionRange {
  return { start: sourceOffset(state.doc, state.selection.from), end: sourceOffset(state.doc, state.selection.to) };
}

// When a teacher types the closing delimiter, typeset the completed expression in
// the same undo transaction. Adjacent rendered formulas stay independent.
const typesetInput = new Plugin({
  appendTransaction(transactions, _old, state) {
    if (!transactions.some(tr => tr.docChanged)) return null;
    const tr = state.tr;
    let run = "";
    let start = 1;
    const typesetRun = () => {
      for (const part of splitMath(run)) {
        if (part.kind !== "math") continue;
        const formula = schema.nodes.formula.create({ source: repairLimitVariable(run.slice(part.start, part.end)) });
        tr.replaceWith(tr.mapping.map(start + part.start), tr.mapping.map(start + part.end), formula);
      }
      run = "";
    };
    state.doc.firstChild!.forEach((node, offset) => {
      if (node.type === schema.nodes.formula) {
        typesetRun();
        start = offset + 1 + node.nodeSize;
      } else {
        run += node.textContent;
      }
    });
    typesetRun();
    return tr.docChanged ? tr : null;
  },
});

const lineBreak: Command = (state, dispatch) => {
  dispatch?.(state.tr.replaceSelectionWith(schema.nodes.hard_break.create()).scrollIntoView());
  return true;
};

function editorState(value: string): EditorState {
  return EditorState.create({
    schema, doc: schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, questionContent(value))),
    plugins: [history(), keymap({ "Mod-z": undo, "Mod-Shift-z": redo, "Mod-y": redo, Enter: lineBreak, "Shift-Enter": lineBreak }), keymap(baseKeymap), typesetInput],
  });
}

export function QuestionInput({ ref, label, value, readOnly, style, onChange, onPaste, onEditFormula }: QuestionInputProps) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const latest = useRef({ value, readOnly, onChange, onPaste, onEditFormula });
  useLayoutEffect(() => { latest.current = { value, readOnly, onChange, onPaste, onEditFormula }; });

  useImperativeHandle(ref, () => ({
    getSelection: () => questionRange(editor.current!.state),
    replace(range, text, focus = true) {
      const view = editor.current;
      if (!view) return;
      const from = editorPosition(view.state.doc, range.start, false);
      const to = editorPosition(view.state.doc, range.end, range.start !== range.end);
      const content = questionContent(text);
      const tr = closeHistory(view.state.tr).replaceWith(from, to, content);
      tr.setSelection(TextSelection.create(tr.doc, from + content.size));
      view.dispatch(tr.scrollIntoView());
      if (focus && view.editable) view.focus();
    },
  }), []);

  useLayoutEffect(() => {
    const view = new EditorView(host.current!, {
      state: editorState(latest.current.value),
      editable: () => !latest.current.readOnly,
      attributes: state => ({
        role: "textbox", "aria-label": label, "aria-multiline": "true",
        "aria-readonly": String(latest.current.readOnly), "data-empty": String(!state.doc.firstChild!.content.size),
        "data-placeholder": "输入或粘贴题干和公式，也可以粘贴公式截图。", spellcheck: "false",
      }),
      nodeViews: {
        formula(node, view, getPos) {
          const dom = formulaButton(node);
          dom.onclick = () => {
            const pos = getPos();
            if (pos === undefined || latest.current.readOnly) return;
            const start = sourceOffset(view.state.doc, pos);
            latest.current.onEditFormula(start, start + node.textContent.length);
          };
          return { dom, stopEvent: event => event.type === "keydown" && ["Enter", " "].includes((event as KeyboardEvent).key) };
        },
      },
      handleDOMEvents: {
        paste(view, event) {
          if (!event.clipboardData) return false;
          event.preventDefault();
          if (view.editable) latest.current.onPaste(event.clipboardData, questionRange(view.state));
          return true;
        },
        beforeinput(view, event) {
          if (!view.editable || event.isComposing) return false;
          if (event.inputType === "insertText" && event.data && /[\r\n]/.test(event.data)) {
            event.preventDefault();
            const slice = new Slice(questionContent(event.data), 0, 0);
            view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
            return true;
          }
          if (!["insertParagraph", "insertLineBreak"].includes(event.inputType)) return false;
          event.preventDefault();
          return lineBreak(view.state, view.dispatch);
        },
      },
      dispatchTransaction(tr) {
        const state = view.state.apply(tr);
        view.updateState(state);
        if (tr.docChanged) latest.current.onChange(state.doc.textContent);
      },
    });
    editor.current = view;
    return () => { editor.current = null; view.destroy(); };
  }, [label]);

  useLayoutEffect(() => {
    const view = editor.current!;
    if (view.state.doc.textContent !== value) {
      view.updateState(editorState(value));
      if (view.state.doc.textContent !== value) latest.current.onChange(view.state.doc.textContent);
    }
  }, [value]);

  useLayoutEffect(() => {
    editor.current?.setProps({ editable: () => !latest.current.readOnly });
  }, [readOnly]);

  return <div ref={host} className="question-input rounded-lg border focus-within:ring-1" style={style} />;
}
