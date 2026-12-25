import {
  AlertTriangle,
  Box,
  Compass,
  Pause,
  Play,
  RotateCcw,
  Video,
} from 'lucide-react';
import { formatDurationRu } from '../core/gcode';
import type {
  PreviewColorScheme,
  PreviewVisibility,
  SliceResult,
} from '../core/types';
import { ResizeHandle } from './ResizeHandle';
import type { CameraPreset } from './Viewport3D';

interface PreviewOverlayProps {
  cardWidthPx: number;
  onResizeCard: (deltaPx: number) => void;
  slice: SliceResult | null;
  activePageNum: number;
  onSelectPage: (pageNum: number) => void;
  colorScheme: PreviewColorScheme;
  onChangeColorScheme: (s: PreviewColorScheme) => void;
  visibility: PreviewVisibility;
  onToggleVisibility: (key: keyof PreviewVisibility) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onResetPlayback: () => void;
  playbackSpeed: number;
  onChangeSpeed: (spd: number) => void;
  playbackSegIndex: number; // -1 = end/all
  onScrub: (idx: number) => void;
  flyaround: boolean;
  onToggleFlyaround: () => void;
  onCameraPreset: (p: CameraPreset) => void;
  isPreviewMode: boolean;
}

export function PreviewOverlay({
  cardWidthPx,
  onResizeCard,
  slice,
  activePageNum,
  onSelectPage,
  colorScheme,
  onChangeColorScheme,
  visibility,
  onToggleVisibility,
  isPlaying,
  onTogglePlay,
  onResetPlayback,
  playbackSpeed,
  onChangeSpeed,
  playbackSegIndex,
  onScrub,
  flyaround,
  onToggleFlyaround,
  onCameraPreset,
  isPreviewMode,
}: PreviewOverlayProps) {
  const totalPages = slice?.pages.length ?? 1;
  const totalSegs = slice?.timeline.length ?? 0;
  const displayIdx = playbackSegIndex < 0 ? Math.max(0, totalSegs - 1) : playbackSegIndex;
  const currentSeg = totalSegs > 0 ? slice?.timeline[Math.min(displayIdx, totalSegs - 1)] : null;
  const totalSec = slice?.time.totalSec ?? 0;
  const curSec = currentSeg?.elapsedEndSec ?? (playbackSegIndex < 0 ? totalSec : 0);

  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-between p-3">
      {/* Top Row: Camera controls + Warnings + Right Slicing Result card */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-2">
          {/* Camera Presets Bar (solid surface, no backdrop-blur over WebGL) */}
          <div className="pointer-events-auto inline-flex items-center gap-1 p-1 rounded bg-[#2b2d30]/95 border border-[#1f2124] text-[#e5e7eb] shadow-md">
            {(
              [
                { id: 'iso', label: '3D' },
                { id: 'top', label: 'Сверху' },
                { id: 'front', label: 'Спереди' },
                { id: 'offset', label: 'Сопло/Перо' },
              ] as Array<{ id: CameraPreset; label: string }>
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => onCameraPreset(btn.id)}
                className="h-7 px-2.5 rounded text-[11px] font-medium hover:bg-[#3e4247] transition-colors cursor-pointer"
              >
                {btn.label}
              </button>
            ))}
            <span className="w-px h-4 bg-[#454a52] mx-0.5" />
            <button
              type="button"
              onClick={onToggleFlyaround}
              className={`h-7 px-2.5 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                flyaround ? 'bg-[#00ae42] text-white' : 'hover:bg-[#3e4247] text-[#d1d5db]'
              }`}
              title="Автоматический облёт камеры вокруг стола"
            >
              <Video className="w-3.5 h-3.5" />
              <span>Полёт</span>
            </button>
          </div>

          {slice && slice.warnings.length > 0 && (
            <div className="pointer-events-auto max-w-md rounded bg-[#fef3c7] border border-[#f59e0b] px-3 py-2 text-[12px] text-[#78350f] shadow-md space-y-1">
              {slice.warnings.map((w, i) => (
                <div key={i} className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#d97706]" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right Floating Panel: "Результат нарезки" (resizable by dragging left edge) */}
        {isPreviewMode && slice && (
          <div
            style={{ width: cardWidthPx }}
            className="pointer-events-auto relative flex rounded-md bg-[#2e3033]/95 border border-[#1f2124] text-[#e5e7eb] shadow-xl overflow-hidden text-[12px]"
          >
            <ResizeHandle
              direction="left"
              onResize={onResizeCard}
              title="Потяните, чтобы изменить ширину панели результатов"
            />
            <div className="flex-1 min-w-0">
            <div className="px-3 py-2 bg-[#25272a] border-b border-[#3d4147] flex items-center justify-between">
              <span className="font-semibold text-[13px] text-white">Результат нарезки</span>
              <span className="font-mono tabular-nums text-[11px] text-[#00ae42]">
                {slice.totalStrokes} штр.
              </span>
            </div>

            <div className="p-3 space-y-3">
              {/* Color scheme selector */}
              <div className="space-y-1">
                <div className="text-[11px] text-[#9ca3af]">Цветовая схема</div>
                <select
                  value={colorScheme}
                  onChange={(e) => onChangeColorScheme(e.target.value as PreviewColorScheme)}
                  className="w-full h-7 px-2 rounded bg-[#3b3e42] border border-[#4b5058] text-[#f3f4f6] text-[12px] focus:outline-none focus:border-[#00ae42]"
                >
                  <option value="pen_color">Цвет ручек / слоёв</option>
                  <option value="move_type">Тип перемещений</option>
                  <option value="speed">Скорость подачи</option>
                </select>
              </div>

              {/* Per-pen breakdown */}
              {slice.penStats.length > 0 && (
                <div className="space-y-1 pt-2 border-t border-[#3d4147]">
                  <div className="flex items-center justify-between text-[11px] text-[#9ca3af]">
                    <span>Ручка</span>
                    <span>Дистанция · Время</span>
                  </div>
                  {slice.penStats.map((ps) => (
                    <div key={ps.penId} className="flex items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0 border border-white/25"
                          style={{ backgroundColor: ps.color }}
                        />
                        <span className="truncate text-[#e5e7eb]">{ps.name}</span>
                      </div>
                      <span className="font-mono tabular-nums text-[#cbd5e1] shrink-0">
                        {(ps.drawDistanceMm / 1000).toFixed(2)}м · {formatDurationRu(ps.estimatedSec)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Accurate Time Breakdown */}
              <div className="space-y-1 pt-2 border-t border-[#3d4147]">
                <div className="flex items-center justify-between text-[13px] font-bold text-white">
                  <span>Итого время</span>
                  <span className="font-mono tabular-nums text-[#00ae42]">
                    {formatDurationRu(slice.time.totalSec)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] text-[#b5bcc4] font-mono tabular-nums pt-0.5">
                  <span>Письмо:</span>
                  <span className="text-right text-[#e5e7eb]">{formatDurationRu(slice.time.drawingSec)}</span>
                  <span>Холостые:</span>
                  <span className="text-right text-[#e5e7eb]">{formatDurationRu(slice.time.travelSec)}</span>
                  <span>Подъёмы Z:</span>
                  <span className="text-right text-[#e5e7eb]">{formatDurationRu(slice.time.zLiftSec)}</span>
                  <span>Паузы:</span>
                  <span className="text-right text-[#e5e7eb]">
                    {formatDurationRu(
                      slice.time.dwellSec +
                        slice.time.colorPauseSec +
                        slice.time.pagePauseSec +
                        slice.time.homingSec,
                    )}
                  </span>
                  <span>Подъёмов пера:</span>
                  <span className="text-right text-[#e5e7eb]">{slice.totalPenLifts}</span>
                  <span>Пауз M400 U1:</span>
                  <span className="text-right text-[#e5e7eb]">{slice.totalPauses}</span>
                </div>
              </div>

              {/* Layer / visibility checkboxes */}
              <div className="space-y-1 pt-2 border-t border-[#3d4147]">
                <div className="text-[11px] text-[#9ca3af] mb-1">Отображать на столе</div>
                <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px]">
                  {(
                    [
                      ['travel', 'Холостые ходы'],
                      ['zLifts', 'Подъёмы Z'],
                      ['pauses', 'Метки пауз'],
                      ['magnets', 'Магниты'],
                      ['grid', 'Сетка листа'],
                      ['hotendOffset', 'Офсет пера'],
                    ] as Array<[keyof PreviewVisibility, string]>
                  ).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-1.5 cursor-pointer text-[#d1d5db]">
                      <input
                        type="checkbox"
                        checked={visibility[key]}
                        onChange={() => onToggleVisibility(key)}
                        className="accent-[#00ae42]"
                      />
                      <span className="truncate">{label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
            </div>
          </div>
        )}
      </div>

      {/* Right-Edge Vertical Green Page Slider (when multi-page) */}
      {totalPages > 1 && (
        <div className="pointer-events-auto absolute right-3 top-1/2 -translate-y-1/2 flex flex-col items-center gap-2 bg-[#2b2d30]/95 border border-[#1f2124] rounded-md px-2 py-3 text-white shadow-lg">
          <span className="text-[10px] font-mono tabular-nums text-[#00ae42]">
            {activePageNum}/{totalPages}
          </span>
          <input
            type="range"
            min={1}
            max={totalPages}
            step={1}
            value={activePageNum}
            onChange={(e) => onSelectPage(parseInt(e.target.value, 10))}
            className="bambu-range h-28"
            style={{ writingMode: 'vertical-lr', direction: 'rtl' }}
            aria-label="Выбор страницы"
          />
          <span className="text-[10px] text-[#9ca3af]">Стр</span>
        </div>
      )}

      {/* Bottom Row: Orientation Cube + Playback Scrubber */}
      <div className="flex items-end justify-between gap-3">
        {/* Bottom-left Orientation Cube */}
        <button
          type="button"
          onClick={() => onCameraPreset('iso')}
          className="pointer-events-auto w-14 h-14 rounded-md bg-[#2b2d30]/90 border border-[#1f2124] text-[#e5e7eb] hover:border-[#00ae42] flex flex-col items-center justify-center gap-0.5 shadow-md cursor-pointer transition-colors"
          title="Сбросить вид камеры (Изометрия)"
        >
          <Box className="w-5 h-5 text-[#00ae42]" />
          <span className="text-[9px] font-mono tracking-wider text-[#cbd5e1]">ISO</span>
        </button>

        {/* Playback Scrubber Bar */}
        {isPreviewMode && slice && totalSegs > 0 && (
          <div className="pointer-events-auto flex-1 max-w-2xl mx-auto rounded-md bg-[#2b2d30]/95 border border-[#1f2124] px-3 py-2 text-[#e5e7eb] shadow-xl flex items-center gap-2.5">
            <button
              type="button"
              onClick={onTogglePlay}
              className="w-8 h-8 rounded bg-[#00ae42] hover:bg-[#009638] text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              title={isPlaying ? 'Пауза анимации' : 'Запустить анимацию рисования'}
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
            </button>
            <button
              type="button"
              onClick={onResetPlayback}
              className="w-7 h-7 rounded bg-[#3b3e42] hover:bg-[#4b5058] text-[#e5e7eb] flex items-center justify-center shrink-0 cursor-pointer"
              title="В начало"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            <input
              type="range"
              min={0}
              max={Math.max(0, totalSegs - 1)}
              value={displayIdx}
              onChange={(e) => onScrub(parseInt(e.target.value, 10))}
              className="bambu-range flex-1"
              aria-label="Таймлайн рисования"
            />

            <select
              value={playbackSpeed}
              onChange={(e) => onChangeSpeed(parseFloat(e.target.value))}
              className="h-7 px-1.5 rounded bg-[#3b3e42] border border-[#4b5058] text-[11px] font-mono text-white"
              title="Скорость анимации"
            >
              <option value={1}>1×</option>
              <option value={5}>5×</option>
              <option value={20}>20×</option>
              <option value={60}>60×</option>
              <option value={150}>150×</option>
            </select>

            <div className="hidden sm:flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-[#cbd5e1] shrink-0">
              <span>{formatDurationRu(curSec)}</span>
              <span className="text-[#6b7280]">/</span>
              <span>{formatDurationRu(totalSec)}</span>
            </div>
          </div>
        )}

        {/* Bottom-right Compact Page Switcher (non-preview) or Spacer */}
        <div className="pointer-events-auto flex items-center gap-1.5">
          {!isPreviewMode && slice && (
            <div className="px-2.5 py-1.5 rounded bg-[#2b2d30]/92 border border-[#1f2124] text-[11px] text-[#e5e7eb] font-mono tabular-nums flex items-center gap-2 shadow-md">
              <Compass className="w-3.5 h-3.5 text-[#00ae42]" />
              <span>{slice.pages.length} стр.</span>
              <span>·</span>
              <span>{slice.totalStrokes} штр.</span>
              <span>·</span>
              <span className="text-[#00ae42]">~{formatDurationRu(slice.time.totalSec)}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
