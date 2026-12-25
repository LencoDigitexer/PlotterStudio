import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Dice5,
  Eye,
  EyeOff,
  FileImage,
  FileText,
  Layers,
  Maximize2,
  PauseCircle,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import { BUILTIN_STYLES } from '../core/cursiveEngine';
import { PAPER_PRESETS } from '../core/printers';
import type {
  FontStyleId,
  PaperConfig,
  PaperPresetId,
  PenTool,
  PlotObject,
  PngMode,
  PngSettings,
  PrinterProfile,
} from '../core/types';

interface SidebarPrepareProps {
  widthPx: number;
  printers: PrinterProfile[];
  activePrinter: PrinterProfile;
  onSelectPrinter: (id: string) => void;
  onOpenPrinterModal: () => void;
  onUpdatePrinterInline: (patch: Partial<PrinterProfile>) => void;
  paper: PaperConfig;
  onUpdatePaper: (patch: Partial<PaperConfig>) => void;
  onSelectPaperPreset: (preset: PaperPresetId) => void;
  pens: PenTool[];
  onAddPen: () => void;
  onUpdatePen: (id: string, patch: Partial<PenTool>) => void;
  onRemovePen: (id: string) => void;
  objects: PlotObject[];
  selectedObjectId: string | null;
  onSelectObject: (id: string | null) => void;
  onAddTextObject: () => void;
  onUpdateObject: (id: string, patch: Partial<PlotObject>) => void;
  onRemoveObject: (id: string) => void;
  onTriggerImport: (kind: 'svg' | 'pdf' | 'png') => void;
  onLoadSampleSvg: () => void;
  onRevectorizePng: (objId: string, settings: PngSettings) => void;
  onLoadCustomFont: (objId: string, file: File) => void;
  onUpdateLayerPen: (objId: string, layerId: string, penId: string) => void;
  onToggleLayerVisible: (objId: string, layerId: string) => void;
  onOpenTextEditor: (objId: string) => void;
  textEditorOpen: boolean;
  optimizeOrder: boolean;
  onSetOptimizeOrder: (v: boolean) => void;
  insertColorPauses: boolean;
  onSetInsertColorPauses: (v: boolean) => void;
  insertPagePauses: boolean;
  onSetInsertPagePauses: (v: boolean) => void;
}

const PNG_MODE_LABELS: Record<PngMode, string> = {
  contours: 'Контуры (Sobel)',
  quantized_hatch: 'Многоцветная штриховка (K-means)',
  cross_hatch: 'Перекрёстная штриховка (1 цвет)',
  halftone_lines: 'Волновые растровые линии',
  stipple: 'Точечный стиплинг',
};

function Section({
  title,
  defaultOpen = true,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-b border-[#dcdfe4]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3 py-2 flex items-center justify-between text-[12px] font-semibold text-[#1f2937] hover:bg-[#eaedf1] cursor-pointer"
      >
        <span>{title}</span>
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 text-[#6b7280]" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-[#6b7280]" />
        )}
      </button>
      {open && <div className="px-3 pb-3 pt-1 space-y-2.5">{children}</div>}
    </div>
  );
}

function NumField({
  label,
  value,
  step = 0.5,
  min,
  max,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  unit?: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="flex flex-col gap-0.5">
      <span className="text-[11px] text-[#4b5563]">
        {label}
        {unit ? ` (${unit})` : ''}
      </span>
      <input
        type="number"
        value={Number.isFinite(value) ? value : 0}
        step={step}
        min={min}
        max={max}
        onChange={(e) => {
          const n = parseFloat(e.target.value);
          if (Number.isFinite(n)) onChange(n);
        }}
        className="h-7 px-2 rounded border border-[#cbd5e1] bg-white text-[12px] font-mono tabular-nums text-[#111827] focus:outline-none focus:border-[#00ae42]"
      />
    </label>
  );
}

export function SidebarPrepare({
  widthPx,
  printers,
  activePrinter,
  onSelectPrinter,
  onOpenPrinterModal,
  onUpdatePrinterInline,
  paper,
  onUpdatePaper,
  onSelectPaperPreset,
  pens,
  onAddPen,
  onUpdatePen,
  onRemovePen,
  objects,
  selectedObjectId,
  onSelectObject,
  onAddTextObject,
  onUpdateObject,
  onRemoveObject,
  onTriggerImport,
  onLoadSampleSvg,
  onRevectorizePng,
  onLoadCustomFont,
  onUpdateLayerPen,
  onToggleLayerVisible,
  onOpenTextEditor,
  textEditorOpen,
  optimizeOrder,
  onSetOptimizeOrder,
  insertColorPauses,
  onSetInsertColorPauses,
  insertPagePauses,
  onSetInsertPagePauses,
}: SidebarPrepareProps) {
  const [scope, setScope] = useState<'global' | 'objects'>('objects');
  const selectedObj = objects.find((o) => o.id === selectedObjectId) ?? objects[0] ?? null;

  return (
    <aside
      style={{ width: widthPx }}
      className="shrink-0 bg-[#f4f5f7] border-r border-[#d1d5db] flex flex-col min-h-0 select-none"
    >
      {/* Printer header */}
      <div className="p-2.5 bg-[#eceff3] border-b border-[#d6dae0] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6b7280]">
            Принтер / Плоттер
          </span>
          <button
            type="button"
            onClick={onOpenPrinterModal}
            className="text-[11px] font-medium text-[#00ae42] hover:underline flex items-center gap-1 cursor-pointer"
          >
            <Settings2 className="w-3 h-3" />
            JSON
          </button>
        </div>
        <select
          value={activePrinter.id}
          onChange={(e) => onSelectPrinter(e.target.value)}
          className="w-full h-8 px-2 rounded border border-[#cbd5e1] bg-white text-[12px] font-semibold text-[#111827] focus:outline-none focus:border-[#00ae42]"
        >
          {printers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        {/* Project Pens / Colors */}
        <div className="pt-1">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6b7280]">
              Ручки проекта ({pens.length})
            </span>
            <button
              type="button"
              onClick={onAddPen}
              className="text-[11px] text-[#00ae42] hover:underline flex items-center gap-0.5 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              Цвет
            </button>
          </div>
          <div className="space-y-1 max-h-[150px] overflow-y-auto pr-0.5">
            {pens.map((pen) => (
              <div
                key={pen.id}
                className="flex items-center gap-1.5 px-1.5 py-1 rounded bg-white border border-[#dcdfe4]"
              >
                <input
                  type="color"
                  value={pen.color}
                  onChange={(e) => onUpdatePen(pen.id, { color: e.target.value })}
                  className="w-5 h-5 rounded cursor-pointer border-0 bg-transparent p-0 shrink-0"
                  title="Цвет чернил"
                />
                <input
                  type="text"
                  value={pen.name}
                  onChange={(e) => onUpdatePen(pen.id, { name: e.target.value })}
                  className="flex-1 min-w-[64px] text-[12px] text-[#1f2937] bg-transparent focus:outline-none truncate"
                />
                <label
                  className="flex items-center gap-0.5 shrink-0 bg-[#f4f5f7] rounded px-1.5 py-0.5 border border-[#e5e7eb] focus-within:border-[#00ae42]"
                  title="Ширина / толщина стержня (мм)"
                >
                  <input
                    type="number"
                    step={0.1}
                    min={0.1}
                    max={5}
                    value={pen.widthMm}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      if (Number.isFinite(val)) {
                        onUpdatePen(pen.id, { widthMm: Math.max(0.1, val) });
                      }
                    }}
                    className="no-spin w-9 text-[11px] font-mono tabular-nums text-right text-[#111827] bg-transparent focus:outline-none"
                  />
                  <span className="text-[10px] text-[#6b7280] select-none">мм</span>
                </label>
                <button
                  type="button"
                  onClick={() => onUpdatePen(pen.id, { pauseBefore: !pen.pauseBefore })}
                  className={`p-0.5 shrink-0 cursor-pointer ${pen.pauseBefore ? 'text-[#d97706]' : 'text-[#cbd5e1]'}`}
                  title={pen.pauseBefore ? 'Пауза M400 U1 перед цветом включена' : 'Без паузы перед цветом'}
                >
                  <PauseCircle className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onUpdatePen(pen.id, { visible: !pen.visible })}
                  className="p-0.5 shrink-0 text-[#6b7280] hover:text-[#111827] cursor-pointer"
                  title={pen.visible ? 'Скрыть цвет' : 'Показать цвет'}
                >
                  {pen.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                </button>
                {pens.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onRemovePen(pen.id)}
                    className="p-0.5 shrink-0 text-[#9ca3af] hover:text-[#dc2626] cursor-pointer"
                    title="Удалить ручку"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Segmented Global / Objects switch (exact Bambu Studio pattern) */}
      <div className="px-2.5 py-2 bg-[#f4f5f7] border-b border-[#dcdfe4]">
        <div className="grid grid-cols-2 p-0.5 rounded bg-[#e2e5ea]">
          <button
            type="button"
            onClick={() => setScope('global')}
            className={`h-7 rounded text-[12px] font-semibold transition-colors cursor-pointer ${
              scope === 'global' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#6b7280] hover:text-[#1f2937]'
            }`}
          >
            Общие
          </button>
          <button
            type="button"
            onClick={() => setScope('objects')}
            className={`h-7 rounded text-[12px] font-semibold transition-colors cursor-pointer ${
              scope === 'objects' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#6b7280] hover:text-[#1f2937]'
            }`}
          >
            Объекты ({objects.length})
          </button>
        </div>
      </div>

      {/* Scrollable parameters */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        {scope === 'global' ? (
          <>
            <Section title="Бумага и сетка тетради">
              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] text-[#4b5563]">Формат листа</span>
                <select
                  value={paper.preset}
                  onChange={(e) => onSelectPaperPreset(e.target.value as PaperPresetId)}
                  className="h-8 px-2 rounded border border-[#cbd5e1] bg-white text-[12px] text-[#111827] focus:outline-none focus:border-[#00ae42]"
                >
                  {Object.values(PAPER_PRESETS).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <NumField
                  label="Ширина"
                  unit="мм"
                  value={paper.widthMm}
                  min={40}
                  max={400}
                  onChange={(v) => onUpdatePaper({ preset: 'custom', widthMm: v })}
                />
                <NumField
                  label="Высота"
                  unit="мм"
                  value={paper.heightMm}
                  min={40}
                  max={400}
                  onChange={(v) => onUpdatePaper({ preset: 'custom', heightMm: v })}
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-0.5">
                  <span className="text-[11px] text-[#4b5563]">Ориентация</span>
                  <select
                    value={paper.orientation}
                    onChange={(e) => onUpdatePaper({ orientation: e.target.value as PaperConfig['orientation'] })}
                    className="h-7 px-2 rounded border border-[#cbd5e1] bg-white text-[12px]"
                  >
                    <option value="auto">Авто</option>
                    <option value="portrait">Книжная</option>
                    <option value="landscape">Альбомная</option>
                  </select>
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[11px] text-[#4b5563]">Разметка листа</span>
                  <select
                    value={paper.gridType}
                    onChange={(e) => onUpdatePaper({ gridType: e.target.value as PaperConfig['gridType'] })}
                    className="h-7 px-2 rounded border border-[#cbd5e1] bg-white text-[12px]"
                  >
                    <option value="grid">Клетка</option>
                    <option value="lined">Линия</option>
                    <option value="dots">Точки</option>
                    <option value="none">Чистый лист</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <NumField
                  label="Шаг"
                  unit="мм"
                  value={paper.gridStepMm}
                  step={0.5}
                  min={2}
                  max={20}
                  onChange={(v) => onUpdatePaper({ gridStepMm: v })}
                />
                <NumField
                  label="Пропуск"
                  value={paper.skipRows}
                  step={1}
                  min={0}
                  max={3}
                  onChange={(v) => onUpdatePaper({ skipRows: Math.max(0, Math.round(v)) })}
                />
                <label className="flex flex-col justify-end pb-1">
                  <span className="flex items-center gap-1.5 text-[11px] text-[#1f2937] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={paper.snapToGrid}
                      onChange={(e) => onUpdatePaper({ snapToGrid: e.target.checked })}
                      className="accent-[#00ae42]"
                    />
                    По клеткам
                  </span>
                </label>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                <NumField
                  label="Верх"
                  value={paper.margins[0]}
                  step={1}
                  min={0}
                  onChange={(v) => onUpdatePaper({ margins: [v, paper.margins[1], paper.margins[2], paper.margins[3]] })}
                />
                <NumField
                  label="Право"
                  value={paper.margins[1]}
                  step={1}
                  min={0}
                  onChange={(v) => onUpdatePaper({ margins: [paper.margins[0], v, paper.margins[2], paper.margins[3]] })}
                />
                <NumField
                  label="Низ"
                  value={paper.margins[2]}
                  step={1}
                  min={0}
                  onChange={(v) => onUpdatePaper({ margins: [paper.margins[0], paper.margins[1], v, paper.margins[3]] })}
                />
                <NumField
                  label="Лево"
                  value={paper.margins[3]}
                  step={1}
                  min={0}
                  onChange={(v) => onUpdatePaper({ margins: [paper.margins[0], paper.margins[1], paper.margins[2], v] })}
                />
              </div>
            </Section>

            <Section title="Высоты Z и скорости пера">
              <div className="grid grid-cols-2 gap-2">
                <NumField
                  label="Z письма"
                  unit="мм"
                  value={activePrinter.zDownMm}
                  step={0.1}
                  onChange={(v) => onUpdatePrinterInline({ zDownMm: v })}
                />
                <NumField
                  label="Z перескок"
                  unit="мм"
                  value={activePrinter.zHopMm}
                  step={0.2}
                  onChange={(v) => onUpdatePrinterInline({ zHopMm: v })}
                />
                <NumField
                  label="Z подъём"
                  unit="мм"
                  value={activePrinter.zUpMm}
                  step={0.5}
                  onChange={(v) => onUpdatePrinterInline({ zUpMm: v })}
                />
                <NumField
                  label="Z пауза"
                  unit="мм"
                  value={activePrinter.zPauseMm}
                  step={1}
                  onChange={(v) => onUpdatePrinterInline({ zPauseMm: v })}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <NumField
                  label="Письмо"
                  unit="мм/мин"
                  value={activePrinter.drawFeedMmMin}
                  step={100}
                  min={200}
                  onChange={(v) => onUpdatePrinterInline({ drawFeedMmMin: v })}
                />
                <NumField
                  label="Холостой"
                  unit="мм/мин"
                  value={activePrinter.travelFeedMmMin}
                  step={200}
                  min={500}
                  onChange={(v) => onUpdatePrinterInline({ travelFeedMmMin: v })}
                />
                <NumField
                  label="Ускорение"
                  unit="мм/с²"
                  value={activePrinter.accelMmS2}
                  step={100}
                  min={100}
                  onChange={(v) => onUpdatePrinterInline({ accelMmS2: v })}
                />
                <NumField
                  label="Пауза пера"
                  unit="мс"
                  value={activePrinter.penDwellMs}
                  step={5}
                  min={0}
                  onChange={(v) => onUpdatePrinterInline({ penDwellMs: v })}
                />
              </div>
            </Section>

            <Section title="Паузы и оптимизация маршрута">
              <label className="flex items-center gap-2 text-[12px] text-[#1f2937] cursor-pointer">
                <input
                  type="checkbox"
                  checked={optimizeOrder}
                  onChange={(e) => onSetOptimizeOrder(e.target.checked)}
                  className="accent-[#00ae42]"
                />
                Оптимизация холостых перемещений
              </label>
              <label className="flex items-center gap-2 text-[12px] text-[#1f2937] cursor-pointer">
                <input
                  type="checkbox"
                  checked={insertColorPauses}
                  onChange={(e) => onSetInsertColorPauses(e.target.checked)}
                  className="accent-[#00ae42]"
                />
                Пауза ({activePrinter.pauseCommand}) при смене цвета
              </label>
              <label className="flex items-center gap-2 text-[12px] text-[#1f2937] cursor-pointer">
                <input
                  type="checkbox"
                  checked={insertPagePauses}
                  onChange={(e) => onSetInsertPagePauses(e.target.checked)}
                  className="accent-[#00ae42]"
                />
                Пауза ({activePrinter.pauseCommand}) при смене страницы
              </label>
            </Section>
          </>
        ) : (
          <>
            {/* Quick add toolbar */}
            <div className="p-2.5 border-b border-[#dcdfe4] space-y-1.5">
              <div className="grid grid-cols-4 gap-1">
                <button
                  type="button"
                  onClick={onAddTextObject}
                  className="h-8 rounded bg-white border border-[#cbd5e1] hover:border-[#00ae42] text-[11px] font-medium text-[#1f2937] flex flex-col items-center justify-center cursor-pointer"
                  title="Добавить рукописный текст"
                >
                  <Type className="w-3.5 h-3.5 text-[#00ae42]" />
                  <span>Текст</span>
                </button>
                <button
                  type="button"
                  onClick={() => onTriggerImport('svg')}
                  className="h-8 rounded bg-white border border-[#cbd5e1] hover:border-[#00ae42] text-[11px] font-medium text-[#1f2937] flex flex-col items-center justify-center cursor-pointer"
                  title="Импорт SVG"
                >
                  <Layers className="w-3.5 h-3.5 text-[#2563eb]" />
                  <span>SVG</span>
                </button>
                <button
                  type="button"
                  onClick={() => onTriggerImport('pdf')}
                  className="h-8 rounded bg-white border border-[#cbd5e1] hover:border-[#00ae42] text-[11px] font-medium text-[#1f2937] flex flex-col items-center justify-center cursor-pointer"
                  title="Импорт PDF"
                >
                  <FileText className="w-3.5 h-3.5 text-[#ea580c]" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => onTriggerImport('png')}
                  className="h-8 rounded bg-white border border-[#cbd5e1] hover:border-[#00ae42] text-[11px] font-medium text-[#1f2937] flex flex-col items-center justify-center cursor-pointer"
                  title="Импорт PNG"
                >
                  <FileImage className="w-3.5 h-3.5 text-[#7c3aed]" />
                  <span>PNG</span>
                </button>
              </div>
              <button
                type="button"
                onClick={onLoadSampleSvg}
                className="w-full h-7 rounded bg-[#eef2f6] hover:bg-[#e2e8f0] text-[11px] font-medium text-[#334155] cursor-pointer"
              >
                + Вставить тестовый многоцветный SVG
              </button>
            </div>

            {/* Objects list */}
            <div className="px-2.5 py-2 border-b border-[#dcdfe4] space-y-1 max-h-[140px] overflow-y-auto">
              {objects.length === 0 ? (
                <div className="text-[12px] text-[#6b7280] py-2 text-center">
                  Добавьте текст, SVG, PDF или PNG.
                </div>
              ) : (
                objects.map((obj) => {
                  const sel = selectedObj?.id === obj.id;
                  return (
                    <div
                      key={obj.id}
                      onClick={() => onSelectObject(obj.id)}
                      className={`px-2 py-1.5 rounded border flex items-center gap-2 cursor-pointer ${
                        sel
                          ? 'bg-white border-[#00ae42] shadow-xs'
                          : 'bg-white/60 border-transparent hover:bg-white'
                      }`}
                    >
                      <span className="text-[10px] font-mono uppercase px-1 py-0.5 rounded bg-[#e5e7eb] text-[#374151] shrink-0">
                        {obj.type}
                      </span>
                      <span className="flex-1 min-w-0 truncate text-[12px] font-medium text-[#1f2937]">
                        {obj.name}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateObject(obj.id, { visible: !obj.visible });
                        }}
                        className="text-[#6b7280] hover:text-[#111827] cursor-pointer"
                      >
                        {obj.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveObject(obj.id);
                        }}
                        className="text-[#9ca3af] hover:text-[#dc2626] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Selected object inspector */}
            {selectedObj && (
              <>
                <Section title={`Параметры: ${selectedObj.name}`}>
                  <div className="grid grid-cols-2 gap-2">
                    <NumField
                      label="Смещ. X"
                      unit="мм"
                      value={selectedObj.offsetX}
                      step={1}
                      onChange={(v) => onUpdateObject(selectedObj.id, { offsetX: v })}
                    />
                    <NumField
                      label="Смещ. Y"
                      unit="мм"
                      value={selectedObj.offsetY}
                      step={1}
                      onChange={(v) => onUpdateObject(selectedObj.id, { offsetY: v })}
                    />
                    {selectedObj.type !== 'text' && (
                      <>
                        <NumField
                          label="Масштаб"
                          unit="×"
                          value={selectedObj.scale}
                          step={0.1}
                          min={0.1}
                          max={5}
                          onChange={(v) => onUpdateObject(selectedObj.id, { scale: v })}
                        />
                        <NumField
                          label="Поворот"
                          unit="°"
                          value={selectedObj.rotationDeg}
                          step={1}
                          onChange={(v) => onUpdateObject(selectedObj.id, { rotationDeg: v })}
                        />
                      </>
                    )}
                  </div>
                </Section>

                {selectedObj.type === 'text' && (
                  <Section title="Рукописный текст и LaTeX">
                    <div className="grid grid-cols-2 gap-2">
                      <label className="flex flex-col gap-0.5">
                        <span className="text-[11px] text-[#4b5563]">Основная ручка</span>
                        <select
                          value={selectedObj.penId}
                          onChange={(e) => onUpdateObject(selectedObj.id, { penId: e.target.value })}
                          className="h-7 px-2 rounded border border-[#cbd5e1] bg-white text-[12px]"
                        >
                          {pens.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="flex flex-col gap-0.5">
                        <span className="text-[11px] text-[#4b5563]">Почерк</span>
                        <select
                          value={selectedObj.fontStyle}
                          onChange={(e) =>
                            onUpdateObject(selectedObj.id, { fontStyle: e.target.value as FontStyleId })
                          }
                          className="h-7 px-2 rounded border border-[#cbd5e1] bg-white text-[12px]"
                        >
                          {Object.values(BUILTIN_STYLES).map((st) => (
                            <option key={st.name} value={st.name}>
                              {st.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <NumField
                        label="Высота x"
                        unit="мм"
                        value={selectedObj.xHeightMm}
                        step={0.2}
                        min={1.8}
                        max={12}
                        onChange={(v) => onUpdateObject(selectedObj.id, { xHeightMm: v })}
                      />
                      <NumField
                        label="Живость"
                        value={selectedObj.variation}
                        step={0.1}
                        min={0}
                        max={2}
                        onChange={(v) => onUpdateObject(selectedObj.id, { variation: v })}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5 text-[12px] text-[#1f2937] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedObj.enableMarkdown}
                          onChange={(e) =>
                            onUpdateObject(selectedObj.id, { enableMarkdown: e.target.checked })
                          }
                          className="accent-[#00ae42]"
                        />
                        Markdown + $LaTeX$
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateObject(selectedObj.id, {
                            seed: Math.floor(Math.random() * 99999),
                          })
                        }
                        className="h-7 px-2 rounded bg-white border border-[#cbd5e1] hover:border-[#00ae42] text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                        title="Перемешать начертание букв"
                      >
                        <Dice5 className="w-3.5 h-3.5 text-[#00ae42]" />
                        Seed #{selectedObj.seed}
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[#4b5563]">Текст / формулы</span>
                      <button
                        type="button"
                        onClick={() => onOpenTextEditor(selectedObj.id)}
                        className={`h-7 px-2.5 rounded border text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                          textEditorOpen
                            ? 'bg-[#00ae42] border-[#00ae42] text-white'
                            : 'bg-white border-[#00ae42] text-[#00ae42] hover:bg-[#f0fdf4]'
                        }`}
                      >
                        <Maximize2 className="w-3 h-3" />
                        <span>{textEditorOpen ? 'Редактор открыт' : 'Открыть редактор'}</span>
                      </button>
                    </div>

                    <textarea
                      value={selectedObj.text}
                      onChange={(e) => onUpdateObject(selectedObj.id, { text: e.target.value })}
                      rows={10}
                      spellCheck={false}
                      className="w-full min-h-[210px] rounded border border-[#cbd5e1] bg-white p-2.5 text-[12.5px] font-mono leading-relaxed text-[#111827] focus:outline-none focus:border-[#00ae42] resize-y"
                      placeholder="# Заголовок&#10;Введите текст или формулу $\\frac{a}{b}$..."
                    />

                    <label className="w-full h-8 rounded border border-dashed border-[#9ca3af] bg-white hover:border-[#00ae42] text-[11px] font-medium text-[#374151] flex items-center justify-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      {selectedObj.customFontName
                        ? `Свой шрифт: ${selectedObj.customFontName}`
                        : 'Загрузить свой шрифт (JSON)'}
                      <input
                        type="file"
                        accept=".json,application/json"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) onLoadCustomFont(selectedObj.id, f);
                        }}
                      />
                    </label>
                  </Section>
                )}

                {selectedObj.type === 'svg' && (
                  <Section title={`Цветовые слои SVG (${selectedObj.layers.length})`}>
                    <div className="space-y-1.5">
                      {selectedObj.layers.map((layer) => (
                        <div
                          key={layer.id}
                          className="p-1.5 rounded bg-white border border-[#dcdfe4] flex items-center gap-1.5"
                        >
                          <span
                            className="w-3.5 h-3.5 rounded-sm shrink-0 border border-black/15"
                            style={{ backgroundColor: layer.color }}
                          />
                          <div className="flex-1 min-w-0">
                            <div className="text-[11px] font-medium text-[#1f2937] truncate">
                              {layer.name}
                            </div>
                            <select
                              value={layer.penId}
                              onChange={(e) => onUpdateLayerPen(selectedObj.id, layer.id, e.target.value)}
                              className="w-full h-6 mt-0.5 px-1 rounded border border-[#e5e7eb] text-[11px] bg-[#f9fafb]"
                            >
                              {pens.map((p) => (
                                <option key={p.id} value={p.id}>
                                  → {p.name}
                                </option>
                              ))}
                            </select>
                          </div>
                          <button
                            type="button"
                            onClick={() => onToggleLayerVisible(selectedObj.id, layer.id)}
                            className="p-1 text-[#6b7280] hover:text-[#111827] cursor-pointer"
                          >
                            {layer.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      ))}
                    </div>
                  </Section>
                )}

                {selectedObj.type === 'png' && (
                  <Section title="Конвертация PNG → G-code">
                    <label className="flex flex-col gap-0.5">
                      <span className="text-[11px] text-[#4b5563]">Режим векторизации</span>
                      <select
                        value={selectedObj.settings.mode}
                        onChange={(e) => {
                          const next = { ...selectedObj.settings, mode: e.target.value as PngMode };
                          onRevectorizePng(selectedObj.id, next);
                        }}
                        className="h-8 px-2 rounded border border-[#cbd5e1] bg-white text-[12px]"
                      >
                        {Object.entries(PNG_MODE_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <div className="grid grid-cols-2 gap-2">
                      <NumField
                        label="Макс. шир."
                        unit="мм"
                        value={selectedObj.settings.maxWidthMm}
                        step={5}
                        min={20}
                        max={250}
                        onChange={(v) =>
                          onUpdateObject(selectedObj.id, {
                            settings: { ...selectedObj.settings, maxWidthMm: v },
                          })
                        }
                      />
                      <NumField
                        label="Цветов"
                        value={selectedObj.settings.numColors}
                        step={1}
                        min={1}
                        max={8}
                        onChange={(v) =>
                          onUpdateObject(selectedObj.id, {
                            settings: { ...selectedObj.settings, numColors: Math.round(v) },
                          })
                        }
                      />
                      <NumField
                        label="Шаг штрих."
                        unit="мм"
                        value={selectedObj.settings.hatchSpacingMm}
                        step={0.2}
                        min={0.5}
                        max={5}
                        onChange={(v) =>
                          onUpdateObject(selectedObj.id, {
                            settings: { ...selectedObj.settings, hatchSpacingMm: v },
                          })
                        }
                      />
                      <NumField
                        label="Угол"
                        unit="°"
                        value={selectedObj.settings.hatchAngleDeg}
                        step={5}
                        min={0}
                        max={180}
                        onChange={(v) =>
                          onUpdateObject(selectedObj.id, {
                            settings: { ...selectedObj.settings, hatchAngleDeg: v },
                          })
                        }
                      />
                      <NumField
                        label="Порог"
                        value={selectedObj.settings.threshold}
                        step={5}
                        min={20}
                        max={240}
                        onChange={(v) =>
                          onUpdateObject(selectedObj.id, {
                            settings: { ...selectedObj.settings, threshold: v },
                          })
                        }
                      />
                      <NumField
                        label="Чувств. краёв"
                        value={selectedObj.settings.edgeSensitivity}
                        step={5}
                        min={10}
                        max={150}
                        onChange={(v) =>
                          onUpdateObject(selectedObj.id, {
                            settings: { ...selectedObj.settings, edgeSensitivity: v },
                          })
                        }
                      />
                    </div>

                    <div className="flex flex-wrap gap-3 text-[11px] text-[#1f2937]">
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedObj.settings.includeContoursWithHatch}
                          onChange={(e) =>
                            onUpdateObject(selectedObj.id, {
                              settings: {
                                ...selectedObj.settings,
                                includeContoursWithHatch: e.target.checked,
                              },
                            })
                          }
                          className="accent-[#00ae42]"
                        />
                        + контуры
                      </label>
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedObj.settings.invert}
                          onChange={(e) =>
                            onUpdateObject(selectedObj.id, {
                              settings: { ...selectedObj.settings, invert: e.target.checked },
                            })
                          }
                          className="accent-[#00ae42]"
                        />
                        Инверсия
                      </label>
                    </div>

                    <button
                      type="button"
                      onClick={() => onRevectorizePng(selectedObj.id, selectedObj.settings)}
                      className="w-full h-8 rounded bg-[#00ae42] hover:bg-[#009638] text-white text-[12px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Пересчитать G-code слои
                    </button>

                    <div className="space-y-1">
                      {selectedObj.layers.map((layer) => (
                        <div
                          key={layer.id}
                          className="px-2 py-1 rounded bg-white border border-[#dcdfe4] flex items-center gap-2 text-[11px]"
                        >
                          <span
                            className="w-3 h-3 rounded-sm shrink-0 border border-black/15"
                            style={{ backgroundColor: layer.color }}
                          />
                          <select
                            value={layer.penId}
                            onChange={(e) => onUpdateLayerPen(selectedObj.id, layer.id, e.target.value)}
                            className="flex-1 min-w-0 bg-transparent focus:outline-none"
                          >
                            {pens.map((p) => (
                              <option key={p.id} value={p.id}>
                                {layer.name} → {p.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                  </Section>
                )}

                {selectedObj.type === 'pdf' && (
                  <Section title={`Страницы PDF (${selectedObj.pages.length})`}>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedObj.pages.map((pg) => {
                        const checked = selectedObj.selectedPages.includes(pg.pageNumber);
                        return (
                          <button
                            key={pg.pageNumber}
                            type="button"
                            onClick={() => {
                              const next = checked
                                ? selectedObj.selectedPages.filter((n) => n !== pg.pageNumber)
                                : [...selectedObj.selectedPages, pg.pageNumber].sort((a, b) => a - b);
                              if (next.length > 0) {
                                onUpdateObject(selectedObj.id, { selectedPages: next });
                              }
                            }}
                            className={`h-7 px-2.5 rounded border text-[12px] font-mono tabular-nums cursor-pointer ${
                              checked
                                ? 'bg-[#00ae42] border-[#00ae42] text-white font-semibold'
                                : 'bg-white border-[#cbd5e1] text-[#374151]'
                            }`}
                          >
                            Стр. {pg.pageNumber}
                          </button>
                        );
                      })}
                    </div>
                  </Section>
                )}
              </>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
