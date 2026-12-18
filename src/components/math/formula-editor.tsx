"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { MathfieldElement } from "mathlive";
import type { ThemePreset } from "@/lib/theme";
import { classroomFormulaLatex, formulaSourceText, hasFormulaSlots, loadFormulaGroups, QUICK_FORMULA_GROUPS, visualFormulaLatex } from "@/lib/math/formula-palette";
import { findFlattenedLimit, MISSING_FORMULA, readExercisePaste, type LimitLayoutChoice } from "@/lib/math/exercise-clipboard";
import { MathFormula, MathText, renderLatex, splitMath } from "./math-text";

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

function singleFormula(text: string) {
  const segments = splitMath(text);
  return segments.length === 1 && segments[0].kind === "math" ? segments[0] : null;
}

function readFormulaPaste(clipboard: DataTransfer) {
  const parts = readExercisePaste(clipboard);
  const value = (parts?.every(part => typeof part === "string") ? parts.join("") : clipboard.getData("text/plain")).trim();
  const layout = findFlattenedLimit(value);
  if (layout && layout.start === 0 && layout.end === value.length) return layout;
  return singleFormula(value);
}

function selectSourceSlot(event: KeyboardEvent<HTMLTextAreaElement>) {
  if (event.key !== "Tab") return;
  const input = event.currentTarget;
  const index = event.shiftKey
    ? input.value.slice(0, input.selectionStart).lastIndexOf("⬚")
    : input.value.indexOf("⬚", input.selectionEnd);
  if (index < 0) return;
  event.preventDefault();
  input.setSelectionRange(index, index + 1);
}

function insertSource(input: HTMLTextAreaElement, latex: string): string {
  const start = input.selectionStart;
  input.setRangeText(latex, start, input.selectionEnd, "end");
  input.focus();
  const slot = latex.indexOf("⬚");
  if (slot >= 0) input.setSelectionRange(start + slot, start + slot + 1);
  return input.value;
}

export function FormulaEditor({ initial, theme, onCancel, onSave }: FormulaEditorProps) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const keyboardHost = useRef<HTMLDivElement>(null);
  const mathfield = useRef<MathfieldElement | null>(null);
  const sourceInput = useRef<HTMLTextAreaElement>(null);
  const [latex, setLatex] = useState(() => formulaSourceText(initial.latex));
  const [display, setDisplay] = useState(initial.display);
  const [mode, setMode] = useState<"visual" | "latex">("visual");
  const [ready, setReady] = useState(false);
  const [loadNotice, setLoadNotice] = useState("");
  const [groups, setGroups] = useState(QUICK_FORMULA_GROUPS);
  const [groupLabel, setGroupLabel] = useState(QUICK_FORMULA_GROUPS[0].label);
  const [pastedLimit, setPastedLimit] = useState<LimitLayoutChoice | null>(null);
  const lastTemplate = useRef<{ template: string; value: string; selection: string } | null>(null);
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
      const update = () => {
        const value = formulaSourceText(field.getValue("latex-expanded"));
        // MathLive also emits input after a palette insertion, on the next frame.
        if (lastTemplate.current?.value !== value) lastTemplate.current = null;
        setPastedLimit(null);
        setLatex(value);
      };
      const paste = (event: ClipboardEvent) => {
        if (!event.clipboardData) return;
        const pasted = readFormulaPaste(event.clipboardData);
        if (!pasted) return;
        event.preventDefault();
        if ("quotient" in pasted) { setPastedLimit(pasted); return; }
        field.insert(visualFormulaLatex(pasted.value), { format: "latex", selectionMode: "after", focus: true });
        update();
      };
      field.addEventListener("input", update);
      field.addEventListener("paste", paste);
      releaseField = () => {
        field.removeEventListener("input", update);
        field.removeEventListener("paste", paste);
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
      if (questionLatex.includes(MISSING_FORMULA)) return { html: "", message: "请在题面补全缺失的公式。" };
      const incomplete = hasFormulaSlots(questionLatex);
      const html = renderLatex(formulaSourceText(questionLatex).replaceAll("⬚", "{\\square}"), display, true);
      return { html, message: incomplete ? "请填写公式中的空位。" : "" };
    } catch {
      return { html: "", message: "这条公式暂时无法排版，请检查括号或 LaTeX 命令。" };
    }
  }, [display, questionLatex]);

  const changeMode = (next: typeof mode) => {
    if (next === mode) return;
    lastTemplate.current = null;
    setPastedLimit(null);
    if (next === "visual") mathfield.current?.setValue(visualFormulaLatex(latex), { silenceNotifications: true });
    else {
      window.mathVirtualKeyboard?.hide();
      setLatex(classroomFormulaLatex(latex));
    }
    setMode(next);
    requestAnimationFrame(() => {
      if (next === "visual") mathfield.current?.focus();
      else {
        const input = sourceInput.current;
        input?.focus();
        const slot = input?.value.indexOf("⬚") ?? -1;
        if (slot >= 0) input?.setSelectionRange(slot, slot + 1);
      }
    });
  };

  const insertKey = (template: string) => {
    const field = mathfield.current;
    const input = sourceInput.current;
    const selection = () => mode === "visual" ? JSON.stringify(field?.selection) : [input?.selectionStart, input?.selectionEnd].join(",");
    const previous = lastTemplate.current;
    if (template.includes("⬚") && previous?.template === template && previous.value === latex && previous.selection === selection()) {
      if (mode === "visual") field?.focus();
      else input?.focus();
      return;
    }
    setPastedLimit(null);
    let value: string;
    if (mode === "visual") {
      if (!field) return;
      const selected = field.getValue(field.selection, "latex");
      const wrapSelection = !field.selectionIsCollapsed && selected && !selected.includes("\\placeholder");
      const withSelection = wrapSelection ? template.replace("⬚", "#0") : template;
      field.insert(visualFormulaLatex(withSelection.replaceAll("⬚", "#?")), { format: "latex", selectionMode: "placeholder", focus: true });
      value = formulaSourceText(field.getValue("latex-expanded"));
    } else {
      if (!input) return;
      const selected = input.value.slice(input.selectionStart, input.selectionEnd);
      const insertion = selected && selected !== "⬚" ? template.replace("⬚", () => selected) : template;
      value = insertSource(input, insertion);
    }
    lastTemplate.current = { template, value, selection: selection() };
    setLatex(value);
  };

  const applyPastedLimit = (formatted: string) => {
    const equation = singleFormula(formatted);
    if (!equation) return;
    if (mode === "visual") {
      const field = mathfield.current;
      if (!field) return;
      field.insert(visualFormulaLatex(equation.value), { format: "latex", selectionMode: "after", focus: true });
      setLatex(formulaSourceText(field.getValue("latex-expanded")));
    } else {
      setLatex(insertSource(sourceInput.current!, equation.value));
    }
    lastTemplate.current = null;
    setPastedLimit(null);
  };

  const cancel = () => {
    dialog.current?.close();
    onCancel();
  };
  const canSave = Boolean(latex.trim() && preview.html && !preview.message && !pastedLimit && (ready || mode === "latex"));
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
                onKeyDown={selectSourceSlot} onPaste={event => {
                  const pasted = readFormulaPaste(event.clipboardData);
                  if (!pasted) return;
                  event.preventDefault();
                  if ("quotient" in pasted) { setPastedLimit(pasted); return; }
                  const input = event.currentTarget;
                  if (input.selectionEnd - input.selectionStart === input.value.length) setDisplay(pasted.display);
                  setLatex(insertSource(input, formulaSourceText(pasted.value)));
                  lastTemplate.current = null;
                  setPastedLimit(null);
                }}
                onChange={event => {
                  lastTemplate.current = null;
                  setPastedLimit(null);
                  const value = formulaSourceText(event.currentTarget.value);
                  const equation = singleFormula(value.trim());
                  if (equation) {
                    setLatex(equation.value);
                    setDisplay(equation.display);
                  } else setLatex(value);
                }} />
              {preview.html && <div aria-label="公式预览" className="overflow-x-auto px-2 py-2"
                dangerouslySetInnerHTML={{ __html: preview.html }} />}
            </>
          )}
          <div ref={keyboardHost} className="relative" />
          <p id={titleId + "-hint"} className="mt-1.5 text-xs" style={{ color: theme.mutedText }}>
            {mode === "visual" ? "点选模板后填写方框，可按 Tab 切换空位。" : "输入 LaTeX，或选模板后直接填写方框，按 Tab 切换空位。"}
          </p>
          {pastedLimit && <fieldset className="mt-2 space-y-1 text-xs">
            <legend>粘贴的文字丢失了排版，请选择原式</legend>
            <div className="flex flex-wrap gap-1.5">
              {([["用分式", pastedLimit.quotient], ["用乘积", pastedLimit.product]] as const).map(([label, text]) =>
                <button key={label} type="button" aria-label={label} className="rounded-md border px-2 py-1" style={inputStyle}
                  onMouseDown={event => event.preventDefault()} onClick={() => applyPastedLimit(text)}>
                  {label} <MathText text={text} />
                </button>)}
            </div>
          </fieldset>}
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
