import {
  FileImage,
  FilePlus2,
  FileText,
  FolderOpen,
  Grid3X3,
  Layers,
  Palette,
  Trash2,
} from 'lucide-react';
import { formatDurationRu } from '../core/gcode';
import { PAPER_PRESETS } from '../core/printers';
import type { PaperPresetId, PrinterProfile, SavedProject } from '../core/types';

interface HomeViewProps {
  projects: SavedProject[];
  activeProjectId: string;
  printers: PrinterProfile[];
  activePrinter: PrinterProfile;
  onCreateNew: (preset?: PaperPresetId) => void;
  onOpenProject: (id: string) => void;
  onDeleteProject: (id: string) => void;
  onLoadSampleSvg: () => void;
  onTriggerImport: (kind: 'svg' | 'pdf' | 'png') => void;
  onSelectPrinter: (id: string) => void;
  onOpenPrinterModal: () => void;
}

const PAPER_CARDS: PaperPresetId[] = ['school_5mm', 'A5', 'A4', 'B5', 'A6'];

export function HomeView({
  projects,
  activeProjectId,
  printers,
  activePrinter,
  onCreateNew,
  onOpenProject,
  onDeleteProject,
  onLoadSampleSvg,
  onTriggerImport,
  onSelectPrinter,
  onOpenPrinterModal,
}: HomeViewProps) {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#eceef2]">
      <div className="max-w-6xl mx-auto px-6 py-8 space-y-8">
        <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#d6dae0] pb-6">
          <div>
            <h1 className="text-[28px] font-bold tracking-tight text-[#1f2937]">
              BambuPlot Studio
            </h1>
            <p className="text-[14px] text-[#4b5563] mt-1 max-w-2xl">
              2D/3D-слайсер для рисования ручкой на <span className="font-semibold text-[#1f2937]">{activePrinter.name}</span>.
              Рукописный ввод по клеточкам, многоцветные слои SVG/PDF/PNG, калибровка по 4 углам, расстановка магнитов и прямая отправка <span className="font-mono">.gcode</span> по FTPS.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onCreateNew('school_5mm')}
              className="h-9 px-4 rounded bg-[#00ae42] hover:bg-[#009638] text-white text-[13px] font-semibold flex items-center gap-2 shadow-xs cursor-pointer transition-colors"
            >
              <FilePlus2 className="w-4 h-4" />
              Новый конспект
            </button>
            <button
              type="button"
              onClick={onLoadSampleSvg}
              className="h-9 px-3.5 rounded bg-white border border-[#cbd5e1] hover:border-[#00ae42] text-[#1f2937] text-[13px] font-medium flex items-center gap-2 cursor-pointer transition-colors"
            >
              <Palette className="w-4 h-4 text-[#2563eb]" />
              Пример SVG (4 цвета)
            </button>
          </div>
        </section>

        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => onCreateNew('school_5mm')}
            className="text-left p-4 rounded-lg bg-white border border-[#d6dae0] hover:border-[#00ae42] transition-colors cursor-pointer group"
          >
            <Grid3X3 className="w-5 h-5 text-[#00ae42] mb-2.5" />
            <div className="text-[14px] font-semibold text-[#1f2937] group-hover:text-[#00ae42]">
              Текст в тетрадь 5 мм
            </div>
            <p className="text-[12px] text-[#6b7280] mt-1">
              Рукопись Markdown + LaTeX с привязкой строк к клетке.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onTriggerImport('svg')}
            className="text-left p-4 rounded-lg bg-white border border-[#d6dae0] hover:border-[#00ae42] transition-colors cursor-pointer group"
          >
            <Layers className="w-5 h-5 text-[#2563eb] mb-2.5" />
            <div className="text-[14px] font-semibold text-[#1f2937] group-hover:text-[#00ae42]">
              Импорт SVG по цветам
            </div>
            <p className="text-[12px] text-[#6b7280] mt-1">
              Авторазбиение слоёв по цвету ручки с паузами смены.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onTriggerImport('pdf')}
            className="text-left p-4 rounded-lg bg-white border border-[#d6dae0] hover:border-[#00ae42] transition-colors cursor-pointer group"
          >
            <FileText className="w-5 h-5 text-[#ea580c] mb-2.5" />
            <div className="text-[14px] font-semibold text-[#1f2937] group-hover:text-[#00ae42]">
              Импорт PDF-страниц
            </div>
            <p className="text-[12px] text-[#6b7280] mt-1">
              Выбор страниц и трассировка в чистые контуры G-code.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onTriggerImport('png')}
            className="text-left p-4 rounded-lg bg-white border border-[#d6dae0] hover:border-[#00ae42] transition-colors cursor-pointer group"
          >
            <FileImage className="w-5 h-5 text-[#7c3aed] mb-2.5" />
            <div className="text-[14px] font-semibold text-[#1f2937] group-hover:text-[#00ae42]">
              PNG в многоцветный G-code
            </div>
            <p className="text-[12px] text-[#6b7280] mt-1">
              Контуры, K-means штриховка, волны, перекрёстный и точки.
            </p>
          </button>
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-bold text-[#1f2937]">Недавние проекты</h2>
            <span className="text-[12px] text-[#6b7280] font-mono tabular-nums">
              {projects.length} шт.
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {projects.map((proj) => {
              const preset = PAPER_PRESETS[proj.paper.preset];
              const isCurrent = proj.id === activeProjectId;
              return (
                <div
                  key={proj.id}
                  className={`bg-white rounded-lg border p-4 flex flex-col justify-between transition-colors ${
                    isCurrent ? 'border-[#00ae42]' : 'border-[#d6dae0] hover:border-[#9ca3af]'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenProject(proj.id)}
                        className="text-left text-[14px] font-semibold text-[#1f2937] hover:text-[#00ae42] cursor-pointer truncate"
                      >
                        {proj.name}
                      </button>
                      {projects.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteProject(proj.id)}
                          className="text-[#9ca3af] hover:text-[#dc2626] cursor-pointer shrink-0 p-0.5"
                          title="Удалить проект"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[#6b7280] font-mono tabular-nums">
                      <span>{preset.shortLabel} ({proj.paper.widthMm}×{proj.paper.heightMm})</span>
                      <span>·</span>
                      <span>{proj.objects.length} объ.</span>
                      <span>·</span>
                      <span>{proj.pens.length} цв.</span>
                    </div>
                    {proj.previewSummary && (
                      <div className="mt-1.5 text-[12px] text-[#374151] font-mono tabular-nums">
                        {proj.previewSummary.pages} стр. · {proj.previewSummary.strokes} штр. · ~{formatDurationRu(proj.previewSummary.timeSec)}
                      </div>
                    )}
                  </div>
                  <div className="mt-4 pt-2.5 border-t border-[#eef0f3] flex items-center justify-between">
                    <span className="text-[11px] text-[#6b7280]">
                      {new Date(proj.updatedAt).toLocaleDateString('ru-RU')}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenProject(proj.id)}
                      className="text-[12px] font-semibold text-[#00ae42] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Открыть
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-lg border border-[#d6dae0] p-4 space-y-3">
            <h2 className="text-[14px] font-bold text-[#1f2937]">Быстрый старт по формату бумаги</h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {PAPER_CARDS.map((pid) => {
                const p = PAPER_PRESETS[pid];
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => onCreateNew(pid)}
                    className="p-2.5 rounded border border-[#d6dae0] hover:border-[#00ae42] text-left cursor-pointer transition-colors"
                  >
                    <div className="text-[13px] font-semibold text-[#1f2937]">{p.shortLabel}</div>
                    <div className="text-[11px] text-[#6b7280] font-mono tabular-nums">
                      {p.widthMm}×{p.heightMm} мм
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="bg-white rounded-lg border border-[#d6dae0] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[14px] font-bold text-[#1f2937]">Активный профиль принтера</h2>
              <button
                type="button"
                onClick={onOpenPrinterModal}
                className="text-[12px] font-medium text-[#00ae42] hover:underline cursor-pointer"
              >
                JSON-редактор
              </button>
            </div>
            <div className="space-y-1.5">
              {printers.map((pr) => (
                <button
                  key={pr.id}
                  type="button"
                  onClick={() => onSelectPrinter(pr.id)}
                  className={`w-full px-3 py-2 rounded border text-left flex items-center justify-between cursor-pointer transition-colors ${
                    pr.id === activePrinter.id
                      ? 'border-[#00ae42] bg-[#f0fdf4]'
                      : 'border-[#e5e7eb] hover:bg-[#f8fafc]'
                  }`}
                >
                  <div>
                    <div className="text-[13px] font-semibold text-[#1f2937]">{pr.name}</div>
                    <div className="text-[11px] text-[#6b7280] font-mono tabular-nums">
                      Стол {pr.bedWidthMm}×{pr.bedHeightMm} мм · penOffset ({pr.penOffset.x}, {pr.penOffset.y}, {pr.penOffset.z})
                    </div>
                  </div>
                  {pr.id === activePrinter.id && (
                    <span className="text-[11px] font-semibold text-[#00ae42]">Активен</span>
                  )}
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
