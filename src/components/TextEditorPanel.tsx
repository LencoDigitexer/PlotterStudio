import { useRef } from 'react';
import {
  Dice5,
  Minimize2,
  Upload,
  X,
} from 'lucide-react';
import { BUILTIN_STYLES } from '../core/cursiveEngine';
import type { FontStyleId, PenTool, TextPlotObject } from '../core/types';

interface TextEditorPanelProps {
  obj: TextPlotObject;
  pens: PenTool[];
  widthPx: number;
  onUpdate: (patch: Partial<TextPlotObject>) => void;
  onLoadCustomFont: (objId: string, file: File) => void;
  onClose: () => void;
}

const SNIPPETS: Array<{ label: string; insert: string; title: string }> = [
  { label: 'H1', insert: '\n# Заголовок\n', title: 'Заголовок 1 уровня' },
  { label: 'H2', insert: '\n## Подзаголовок\n', title: 'Заголовок 2 уровня' },
  { label: '• Список', insert: '\n- Пункт 1\n- Пункт 2\n', title: 'Маркированный список' },
  { label: 'a/b', insert: '$\\frac{a}{b}$', title: 'Дробь LaTeX' },
  { label: '√x', insert: '$\\sqrt{x}$', title: 'Квадратный корень' },
  { label: 'x²', insert: '$x^{2} + y^{2} = r^{2}$', title: 'Степень / формула' },
  { label: '∫', insert: '$\\int_{a}^{b} f(x)\\,dx$', title: 'Интеграл' },
  { label: 'Σ', insert: '$\\sum_{i=1}^{n} i$', title: 'Сумма' },
  { label: 'α β π', insert: '$\\alpha + \\beta = \\pi$', title: 'Греческие буквы' },
];

export function TextEditorPanel({
  obj,
  pens,
  widthPx,
  onUpdate,
  onLoadCustomFont,
  onClose,
}: TextEditorPanelProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const insertSnippet = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) {
      onUpdate({ text: obj.text + snippet });
      return;
    }
    const start = el.selectionStart ?? obj.text.length;
    const end = el.selectionEnd ?? obj.text.length;
    const next = obj.text.slice(0, start) + snippet + obj.text.slice(end);
    onUpdate({ text: next });
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const lineCount = obj.text ? obj.text.split(/\r?\n/).length : 0;
  const charCount = obj.text.length;

  return (
    <section
      style={{ width: widthPx }}
      className="shrink-0 bg-white border-r border-[#d1d5db] flex flex-col min-h-0 z-10 shadow-sm"
    >
      {/* Header */}
      <div className="h-10 px-3 bg-[#2b2d30] text-white flex items-center justify-between gap-2 shrink-0 select-none">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold truncate">
            Редактор текста: {obj.name}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded hover:bg-white/10 flex items-center justify-center cursor-pointer"
            title="Свернуть отдельный редактор"
          >
            <Minimize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded hover:bg-white/10 flex items-center justify-center cursor-pointer"
            title="Закрыть редактор"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Controls row */}
      <div className="px-3 py-2 bg-[#f4f5f7] border-b border-[#dcdfe4] flex flex-wrap items-center gap-2 text-[12px]">
        <select
          value={obj.penId}
          onChange={(e) => onUpdate({ penId: e.target.value })}
          className="h-7 px-2 rounded border border-[#cbd5e1] bg-white text-[12px]"
          title="Основная ручка"
        >
          {pens.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        <select
          value={obj.fontStyle}
          onChange={(e) => onUpdate({ fontStyle: e.target.value as FontStyleId })}
          className="h-7 px-2 rounded border border-[#cbd5e1] bg-white text-[12px]"
          title="Стиль почерка"
        >
          {Object.values(BUILTIN_STYLES).map((st) => (
            <option key={st.name} value={st.name}>
              {st.label}
            </option>
          ))}
        </select>

        <label className="flex items-center gap-1 text-[11px] text-[#374151]">
          <span>Высота:</span>
          <input
            type="number"
            step={0.2}
            min={1.8}
            max={12}
            value={obj.xHeightMm}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              if (Number.isFinite(v)) onUpdate({ xHeightMm: v });
            }}
            className="w-14 h-7 px-1.5 rounded border border-[#cbd5e1] bg-white font-mono tabular-nums text-[12px]"
          />
          <span>мм</span>
        </label>

        <button
          type="button"
          onClick={() => onUpdate({ seed: Math.floor(Math.random() * 99999) })}
          className="h-7 px-2 rounded bg-white border border-[#cbd5e1] hover:border-[#00ae42] text-[11px] font-medium flex items-center gap-1 cursor-pointer"
          title="Перемешать начертание букв"
        >
          <Dice5 className="w-3.5 h-3.5 text-[#00ae42]" />
          #{obj.seed}
        </button>

        <label className="h-7 px-2 rounded border border-[#cbd5e1] bg-white hover:border-[#00ae42] text-[11px] font-medium flex items-center gap-1 cursor-pointer ml-auto">
          <Upload className="w-3.5 h-3.5 text-[#4b5563]" />
          <span>{obj.customFontName ? obj.customFontName : 'JSON-шрифт'}</span>
          <input
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onLoadCustomFont(obj.id, f);
            }}
          />
        </label>
      </div>

      {/* Markdown & LaTeX snippets toolbar */}
      <div className="px-3 py-1.5 bg-[#fafbfc] border-b border-[#e5e7eb] flex flex-wrap items-center gap-1">
        {SNIPPETS.map((s) => (
          <button
            key={s.label}
            type="button"
            title={s.title}
            onClick={() => insertSnippet(s.insert)}
            className="h-6 px-2 rounded bg-white border border-[#d6dae0] hover:border-[#00ae42] hover:text-[#00ae42] text-[11px] font-mono text-[#374151] cursor-pointer transition-colors"
          >
            {s.label}
          </button>
        ))}
        <label className="flex items-center gap-1.5 text-[11px] text-[#374151] ml-auto cursor-pointer select-none">
          <input
            type="checkbox"
            checked={obj.enableMarkdown}
            onChange={(e) => onUpdate({ enableMarkdown: e.target.checked })}
            className="accent-[#00ae42]"
          />
          Markdown + $LaTeX$
        </label>
      </div>

      {/* Spacious Editor Area */}
      <textarea
        ref={textareaRef}
        value={obj.text}
        onChange={(e) => onUpdate({ text: e.target.value })}
        spellCheck={false}
        placeholder="# Заголовок&#10;Введите конспект, список или формулу $\\frac{a}{b}$..."
        className="flex-1 min-h-0 w-full p-4 font-mono text-[13.5px] leading-relaxed text-[#111827] bg-white focus:outline-none resize-none"
      />

      {/* Footer stats */}
      <div className="h-7 px-3 bg-[#f4f5f7] border-t border-[#dcdfe4] flex items-center justify-between text-[11px] text-[#6b7280] font-mono tabular-nums shrink-0">
        <span>Строк: {lineCount} · Символов: {charCount}</span>
        <span>Порядок письма: сверху вниз → по клетке</span>
      </div>
    </section>
  );
}
