import { useRef } from "react";
import type { CollegeSubdivision } from "@/lib/math/college-catalog";
import type { ThemePreset } from "@/lib/theme";

interface CollegeSubdivisionEditorProps {
  theme: ThemePreset;
  parentPoint: string;
  subdivision: CollegeSubdivision;
  onChange: (subdivision: CollegeSubdivision) => void;
}

export function CollegeSubdivisionEditor({ theme, parentPoint, subdivision, onChange }: CollegeSubdivisionEditorProps) {
  const { enabled, points, selectedId } = subdivision;
  const focusOnAdd = useRef<number | null>(null);

  function addPoint() {
    const id = points[points.length - 1].id + 1;
    focusOnAdd.current = id;
    onChange({ ...subdivision, points: [...points, { id, text: "" }] });
  }

  function removePoint(id: number) {
    const remaining = points.filter((point) => point.id !== id);
    const nextSelected = remaining.find((point) => point.text.trim()) ?? remaining[0];
    onChange({ ...subdivision, points: remaining, selectedId: selectedId === id ? nextSelected.id : selectedId });
  }

  return (
    <div className="space-y-3 rounded-xl border px-3 py-2.5" style={{ borderColor: theme.inputBorder, background: theme.inputBg }}>
      <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold" style={{ color: theme.bodyText }}>
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => onChange({ ...subdivision, enabled: event.target.checked })}
          className="size-4" style={{ accentColor: theme.accentColor }}
        />
        自定义细分（可选）
      </label>
      {enabled && (
        <fieldset className="min-w-0 space-y-2">
          <legend className="pb-2 text-xs" style={{ color: theme.mutedText }}>
            将「{parentPoint}」划分成知识点，点选本次要试讲的一项。
          </legend>
          {points.map((point, index) => (
            <div key={point.id} className="flex items-center gap-2">
              <input
                type="radio" name="college-subdivision-point"
                aria-label={`试讲${point.text.trim() || `第 ${index + 1} 个知识点`}`}
                checked={selectedId === point.id}
                onChange={() => onChange({ ...subdivision, selectedId: point.id })}
                className="size-4 shrink-0" style={{ accentColor: theme.accentColor }}
              />
              <input
                type="text" maxLength={60} value={point.text}
                aria-label={`细分知识点 ${index + 1}`} placeholder="输入知识点名称"
                ref={(input) => {
                  if (input && focusOnAdd.current === point.id) {
                    input.focus();
                    focusOnAdd.current = null;
                  }
                }}
                onChange={(event) => onChange({
                  ...subdivision,
                  points: points.map((item) => item.id === point.id ? { ...item, text: event.target.value } : item),
                })}
                className="min-w-0 flex-1 rounded-lg border px-2.5 py-2 text-sm"
                style={{ background: theme.inputBg, borderColor: theme.inputBorder, color: theme.bodyText }}
              />
              {points.length > 1 && (
                <button type="button" aria-label={`删除第 ${index + 1} 个知识点`} onClick={() => removePoint(point.id)}
                  className="shrink-0 px-1 py-2 text-xs" style={{ color: theme.mutedText }}>
                  删除
                </button>
              )}
            </div>
          ))}
          <button type="button" onClick={addPoint} className="px-1 py-1 text-xs font-semibold" style={{ color: theme.accentColor }}>
            ＋ 添加知识点
          </button>
        </fieldset>
      )}
    </div>
  );
}
