"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { MathfieldElement } from "mathlive";
import type { ThemePreset } from "@/lib/theme";
import { classroomFormulaLatex, loadFormulaGroups, QUICK_FORMULA_GROUPS, visualFormulaLatex } from "@/lib/math/formula-palette";
import { MathFormula, renderLatex, splitMath } from "./math-text";

export interface FormulaEdit {
  start: number;
  end: number;
  latex: string;
  display: boolean;
}

interface FormulaEditorProps {
  initial: FormulaEdit;
  theme: ThemePreset;
  onCancel: () => void;
  onSave: (latex: string, display: boolean) => void;
}

const EMPTY_SLOT = "\\placeholder{}";

export function FormulaEditor({ initial, theme, onCancel, onSave }: FormulaEditorProps) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const keyboardHost = useRef<HTMLDivElement>(null);
  const mathfield = useRef<MathfieldElement | null>(null);
  const sourceInput = useRef<HTMLTextAreaElement>(null);
  const [latex, setLatex] = useState(initial.latex);
  const [display, setDisplay] = useState(initial.display);
  const [mode, setMode] = useState<"visual" | "latex">("visual");
  const [ready, setReady] = useState(false);
  const [loadNotice, setLoadNotice] = useState("");
  const [groups, setGroups] = useState(QUICK_FORMULA_GROUPS);
  const [groupLabel, setGroupLabel] = useState(QUICK_FORMULA_GROUPS[0].label);
  const group = groups.find(item => item.label === groupLabel) ?? groups[0];
  const questionLatex = classroomFormulaLatex(latex.trim());

  useEffect(() => {
    const modal = dialog.current!;
    const container = host.current!;
    const keyboardContainer = keyboardHost.current!;
    modal.showModal();
    let disposed = false;
    let releaseField: (() => void) | undefined;

    void loadFormulaGroups().then(result => {
      if (!disposed) setGroups(result);
    }).catch(() => {
      if (!disposed) setLoadNotice("完整公式库加载失败，常用结构和课程公式仍可使用。");
    });

    void import("mathlive").then(({ MathfieldElement: Field }) => {
      if (disposed) return;
      // The classroom already serves the KaTeX fonts used by MathLive.
      Field.fontsDirectory = null;
      Field.soundsDirectory = null;
      Field.locale = "zh-CN";
      const field = new Field();
      field.mathVirtualKeyboardPolicy = window.self === window.top ? "manual" : "sandboxed";
      field.defaultMode = initial.display ? "math" : "inline-math";
      field.setAttribute("aria-label", "可视化公式输入框");
      field.setAttribute("aria-describedby", titleId + "-hint");
      container.append(field);
      field.menuItems = [];
      const shortcuts = field.inlineShortcuts;
      if (typeof shortcuts.lim === "string") {
        field.inlineShortcuts = { ...shortcuts, lim: visualFormulaLatex(shortcuts.lim) };
      }
      field.setValue(visualFormulaLatex(initial.latex), { silenceNotifications: true });
      mathfield.current = field;
      const keyboard = window.mathVirtualKeyboard;
      const oldContainer = keyboard.container;
      keyboard.container = keyboardContainer;
      const resizeKeyboard = () => {
        keyboardContainer.style.height = keyboard.visible ? Math.ceil(keyboard.boundingRect.height) + "px" : "";
      };
      keyboard.addEventListener("geometrychange", resizeKeyboard);
      keyboard.addEventListener("virtual-keyboard-toggle", resizeKeyboard);
      const update = () => setLatex(field.getValue("latex-expanded"));
      field.addEventListener("input", update);
      releaseField = () => {
        field.removeEventListener("input", update);
        keyboard.removeEventListener("geometrychange", resizeKeyboard);
        keyboard.removeEventListener("virtual-keyboard-toggle", resizeKeyboard);
        keyboard.hide();
        keyboard.container = oldContainer ?? document.body;
        field.remove();
        mathfield.current = null;
      };
      setReady(true);
      if (!container.hidden) field.focus();
    }).catch(() => {
      if (disposed) return;
      setMode("latex");
      setLoadNotice("可视化编辑器加载失败，可以继续使用 LaTeX 输入。");
    });

    return () => {
      disposed = true;
      releaseField?.();
      modal.close();
    };
  }, [initial, titleId]);

  useEffect(() => {
    if (mathfield.current) mathfield.current.defaultMode = display ? "math" : "inline-math";
  }, [display, ready]);

  const preview = useMemo(() => {
    if (!questionLatex) return { html: "", message: "" };
    try {
      const incomplete = /\\placeholder\b/.test(questionLatex);
      const html = renderLatex(questionLatex.replaceAll(EMPTY_SLOT, "\\square"), display, true);
      return { html, message: incomplete ? "请填写公式中的空位。" : "" };
    } catch {
      return { html: "", message: "这条公式暂时无法排版，请检查括号或 LaTeX 命令。" };
    }
  }, [display, questionLatex]);

  const changeMode = (next: typeof mode) => {
    if (next === mode) return;
    if (next === "visual") mathfield.current?.setValue(visualFormulaLatex(latex), { silenceNotifications: true });
    else {
      window.mathVirtualKeyboard?.hide();
      setLatex(classroomFormulaLatex(latex));
    }
    setMode(next);
    requestAnimationFrame(() => {
      if (next === "visual") mathfield.current?.focus();
      else sourceInput.current?.focus();
    });
  };

  const insertKey = (template: string) => {
    if (mode === "visual") {
      const field = mathfield.current;
      if (!field) return;
      const selected = field.getValue(field.selection, "latex");
      const wrapSelection = !field.selectionIsCollapsed && selected && !selected.includes("\\placeholder");
      const withSelection = wrapSelection ? template.replace("⬚", "#0") : template;
      field.insert(visualFormulaLatex(withSelection).replaceAll("⬚", "#?"), { format: "latex", selectionMode: "placeholder", focus: true });
      setLatex(field.getValue("latex-expanded"));
      return;
    }
    const input = sourceInput.current!;
    const selected = input.value.slice(input.selectionStart, input.selectionEnd);
    const withSelection = selected && selected !== EMPTY_SLOT ? template.replace("⬚", () => selected) : template;
    const insertion = withSelection.replaceAll("⬚", EMPTY_SLOT);
    const start = input.selectionStart;
    input.setRangeText(insertion, start, input.selectionEnd, "end");
    setLatex(input.value);
    input.focus();
    const firstSlot = insertion.indexOf(EMPTY_SLOT);
    if (firstSlot >= 0) input.setSelectionRange(start + firstSlot, start + firstSlot + EMPTY_SLOT.length);
  };

  const cancel = () => {
    dialog.current?.close();
    onCancel();
  };
  const canSave = Boolean(latex.trim() && preview.html && !preview.message && (ready || mode === "latex"));
  const inputStyle = { backgroundColor: theme.inputBg, borderColor: theme.inputBorder, color: theme.bodyText };
  const action = initial.start === initial.end ? "插入题目" : "替换所选公式";

  return (
    <dialog ref={dialog} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); cancel(); }}
      className="fixed inset-0 m-auto max-h-[92dvh] w-[min(42rem,calc(100vw-1.25rem))] overflow-y-auto rounded-xl border p-0 shadow-xl backdrop:bg-black/40"
      style={{ backgroundColor: theme.cardBg, borderColor: theme.inputBorder, color: theme.bodyText }}>
      <div className="space-y-4 p-4 sm:p-5">
        <header className="flex items-center justify-between gap-3">
          <h3 id={titleId} className="font-serif text-lg font-bold" style={{ color: theme.titleColor }}>公式编辑器</h3>
          <div className="flex rounded-lg border p-0.5 text-xs" style={inputStyle}>
            {(["visual", "latex"] as const).map(item => (
              <button key={item} type="button" aria-pressed={mode === item} disabled={item === "visual" && !ready}
                className="rounded-md px-2.5 py-1.5 font-medium disabled:opacity-60"
                style={{ backgroundColor: mode === item ? theme.accentLight : "transparent", color: theme.accentColor }}
                onClick={() => changeMode(item)}>{item === "visual" ? "可视化" : "LaTeX"}</button>
            ))}
          </div>
        </header>

        <div>
          {!ready && mode === "visual" && <p role="status" className="text-sm">正在加载公式编辑器…</p>}
          <div ref={host} hidden={mode !== "visual"} className="exercise-formula-field rounded-lg border focus-within:ring-1" style={inputStyle} />
          {mode === "latex" && (
            <>
              <textarea ref={sourceInput} value={latex} aria-label="LaTeX 公式" rows={3} spellCheck={false}
                className="w-full resize-y rounded-lg border p-2.5 font-mono text-sm" style={inputStyle}
                onChange={event => {
                  const value = event.currentTarget.value;
                  const segments = splitMath(value.trim());
                  if (segments.length === 1 && segments[0].kind === "math") {
                    setLatex(segments[0].value);
                    setDisplay(segments[0].display);
                  } else setLatex(value);
                }} />
              {preview.html && <div aria-label="公式预览" className="overflow-x-auto px-2 py-2"
                dangerouslySetInnerHTML={{ __html: preview.html }} />}
            </>
          )}
          <div ref={keyboardHost} className="relative" />
          <p id={titleId + "-hint"} className="mt-1.5 text-xs" style={{ color: theme.mutedText }}>
            {mode === "visual" ? "点选模板后填写方框，可按 Tab 切换空位。" : "输入 LaTeX，或点选下方模板和符号。"}
          </p>
        </div>

        <div>
          <label className="mb-2 flex items-center gap-2 text-xs font-semibold">
            公式分类
            <select value={group.label} onChange={event => setGroupLabel(event.currentTarget.value)}
              className="min-w-0 rounded-md border px-2 py-1.5 text-sm font-normal" style={inputStyle}>
              <optgroup label="公式模板">{groups.filter(item => !item.symbols).map(item => <option key={item.label}>{item.label}</option>)}</optgroup>
              <optgroup label="数学符号">{groups.filter(item => item.symbols).map(item => <option key={item.label}>{item.label}</option>)}</optgroup>
            </select>
          </label>
          <div className={"grid max-h-[30dvh] gap-1.5 overflow-y-auto p-0.5 " + (group.symbols ? "grid-cols-6 sm:grid-cols-10" : "grid-cols-2 sm:grid-cols-4")}>
            {group.keys.map(([label, template]) => (
              <button key={label} type="button" aria-label={label} title={label} disabled={!ready && mode === "visual"}
                onMouseDown={event => event.preventDefault()} onClick={() => insertKey(template)}
                className="min-w-0 rounded-md border px-1.5 py-1.5 text-center hover:brightness-95 focus-visible:outline-2 disabled:opacity-50"
                style={inputStyle}>
                {group.symbols ? <span className="text-lg">{label}</span> : (
                  <>
                    <span aria-hidden="true" className="block overflow-x-auto text-sm"><MathFormula latex={template.replaceAll("⬚", "\\square ")} /></span>
                    <span className="mt-1 block text-[11px]" style={{ color: theme.mutedText }}>{label}</span>
                  </>
                )}
              </button>
            ))}
          </div>
        </div>

        {loadNotice && <p role="status" className="text-xs" style={{ color: theme.mutedText }}>{loadNotice}</p>}
        {preview.message && <p role="status" className="text-xs" style={{ color: theme.accentColor }}>{preview.message}</p>}
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t pt-3" style={{ borderColor: theme.inputBorder }}>
          <label className="flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={display} onChange={event => setDisplay(event.currentTarget.checked)} />
            独占一行
          </label>
          <div className="flex items-center gap-2">
            <button type="button" className="rounded-md border px-3 py-1.5 text-sm" style={inputStyle} onClick={cancel}>取消</button>
            <button type="button" disabled={!canSave} className="rounded-md px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
              style={{ backgroundColor: theme.accentColor }} onClick={() => {
                if (!canSave) return;
                dialog.current?.close();
                onSave(questionLatex, display);
              }}>{action}</button>
          </div>
        </footer>
      </div>
    </dialog>
  );
}
