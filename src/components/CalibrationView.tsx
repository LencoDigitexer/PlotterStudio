import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Crosshair,
  Download,
  Magnet as MagnetIcon,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { resolvePaperGeometry } from '../core/cursiveEngine';
import { describeCalibration } from '../core/geometry';
import type {
  CalibrationPoint,
  CalibrationState,
  Magnet,
  PaperConfig,
  PrinterProfile,
} from '../core/types';

interface CalibrationViewProps {
  widthPx: number;
  printer: PrinterProfile;
  paper: PaperConfig;
  calibration: CalibrationState;
  onUpdateCalibration: (patch: Partial<CalibrationState>) => void;
  onUpdatePrinterOffset: (offset: { x: number; y: number; z: number }) => void;
  magnets: Magnet[];
  onAutoPlaceMagnets: (opts: {
    count: number;
    shape: 'round' | 'rect';
    diameterMm: number;
    heightMm: number;
    thicknessMm: number;
  }) => void;
  onAddManualMagnet: (m: { shape: 'round' | 'rect'; diameterMm: number; heightMm: number; thicknessMm: number }) => void;
  onUpdateMagnet: (id: string, patch: Partial<Magnet>) => void;
  onDeleteMagnet: (id: string) => void;
  onClearMagnets: () => void;
  printerIp: string;
  accessCode: string;
  serial: string;
  onDownloadText: (fileName: string, content: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const STEPS = [0.1, 1, 10, 50];

export function CalibrationView({
  widthPx,
  printer,
  paper,
  calibration,
  onUpdateCalibration,
  onUpdatePrinterOffset,
  magnets,
  onAutoPlaceMagnets,
  onAddManualMagnet,
  onUpdateMagnet,
  onDeleteMagnet,
  onClearMagnets,
  printerIp,
  accessCode,
  serial,
  onDownloadText,
  onNotify,
}: CalibrationViewProps) {
  const [subTab, setSubTab] = useState<'corners' | 'offset' | 'magnets'>('corners');
  const [magShape, setMagShape] = useState<'round' | 'rect'>('round');
  const [magDiam, setMagDiam] = useState(10);
  const [magHeight, setMagHeight] = useState(10);
  const [magThick, setMagThick] = useState(3);
  const [magCount, setMagCount] = useState(4);
  const [jogBusy, setJogBusy] = useState(false);

  const geom = resolvePaperGeometry(paper, printer);
  const paperRect = {
    x: geom.bedOffsetX,
    y: geom.bedOffsetY,
    w: geom.paperW,
    h: geom.paperH,
  };
  const info = describeCalibration(calibration, paperRect);
  const collidingCount = magnets.filter((m) => m.collides).length;

  const sendLiveJog = async (nx: number, ny: number, nz: number) => {
    if (!calibration.liveJogEnabled) return;
    if (!printerIp.trim() || !accessCode.trim()) {
      onNotify('Для живого перемещения укажите IP и Access Code во вкладке «Устройство».', 'error');
      return;
    }
    setJogBusy(true);
    try {
      const gcode = `G90\nG0 X${nx.toFixed(2)} Y${ny.toFixed(2)} Z${nz.toFixed(2)} F3000`;
      const res = await fetch('/api/printer/jog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ip: printerIp.trim(),
          accessCode: accessCode.trim(),
          serial: serial.trim() || undefined,
          gcode,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Ошибка Live Jog', 'error');
    } finally {
      setJogBusy(false);
    }
  };

  const handleJog = (dx: number, dy: number, dz = 0) => {
    const nx = Math.min(printer.bedWidthMm, Math.max(0, Math.round((calibration.virtualX + dx) * 100) / 100));
    const ny = Math.min(printer.bedHeightMm, Math.max(0, Math.round((calibration.virtualY + dy) * 100) / 100));
    const nz = Math.min(80, Math.max(0, Math.round((calibration.virtualZ + dz) * 100) / 100));
    onUpdateCalibration({ virtualX: nx, virtualY: ny, virtualZ: nz });
    void sendLiveJog(nx, ny, nz);
  };

  const handleRecordCorner = (id: CalibrationPoint['id']) => {
    const nextPoints = calibration.points.map((pt) =>
      pt.id === id
        ? { ...pt, bedX: calibration.virtualX, bedY: calibration.virtualY, recorded: true }
        : pt,
    );
    const order: Array<CalibrationPoint['id']> = ['BL', 'BR', 'TR', 'TL'];
    const nextIdx = (order.indexOf(id) + 1) % order.length;
    onUpdateCalibration({
      points: nextPoints,
      activeCorner: order[nextIdx],
      enabled: true,
    });
    onNotify(`Угол ${id} зафиксирован: (${calibration.virtualX.toFixed(1)}, ${calibration.virtualY.toFixed(1)}) мм`, 'success');
  };

  const handleResetCorners = () => {
    const zHome = Math.max(printer.zPauseMm, printer.zUpMm, 20);
    onUpdateCalibration({
      enabled: false,
      originShiftX: 0,
      originShiftY: 0,
      originRotationDeg: 0,
      activeCorner: 'TL',
      virtualX: printer.pauseParkX,
      virtualY: printer.pauseParkY,
      virtualZ: zHome,
      points: [
        { id: 'BL', label: 'Нижний левый', bedX: paperRect.x, bedY: paperRect.y, recorded: false },
        { id: 'BR', label: 'Нижний правый', bedX: paperRect.x + paperRect.w, bedY: paperRect.y, recorded: false },
        { id: 'TR', label: 'Верхний правый', bedX: paperRect.x + paperRect.w, bedY: paperRect.y + paperRect.h, recorded: false },
        { id: 'TL', label: 'Верхний левый', bedX: paperRect.x, bedY: paperRect.y + paperRect.h, recorded: false },
      ],
    });
    onNotify('Калибровка сброшена к номинальному листу.', 'info');
  };

  const handleDownloadTestCross = () => {
    const cx = printer.bedWidthMm / 2 - printer.penOffset.x;
    const cy = printer.bedHeightMm / 2 - printer.penOffset.y;
    const zUp = printer.zUpMm - printer.penOffset.z;
    const zDown = printer.zDownMm - printer.penOffset.z;
    const gcode = [
      '; BambuPlot Studio — Pen Offset Test Cross (dry/light touch)',
      'G90',
      'G21',
      'G28',
      `G1 Z${zUp.toFixed(3)} F600`,
      `G0 X${(cx - 10).toFixed(3)} Y${cy.toFixed(3)} F4000`,
      `G1 Z${zDown.toFixed(3)} F600`,
      `G1 X${(cx + 10).toFixed(3)} Y${cy.toFixed(3)} F1800`,
      `G1 Z${zUp.toFixed(3)} F600`,
      `G0 X${cx.toFixed(3)} Y${(cy - 10).toFixed(3)} F4000`,
      `G1 Z${zDown.toFixed(3)} F600`,
      `G1 X${cx.toFixed(3)} Y${(cy + 10).toFixed(3)} F1800`,
      `G1 Z${zUp.toFixed(3)} F600`,
      `G0 X${printer.pauseParkX} Y${printer.pauseParkY} F4000`,
      'M84',
    ].join('\n');
    onDownloadText('test_pen_offset_cross.gcode', gcode + '\n');
    onNotify('Тестовый крестик .gcode сохранён.', 'success');
  };

  return (
    <aside
      style={{ width: widthPx }}
      className="shrink-0 bg-[#f4f5f7] border-r border-[#d1d5db] flex flex-col min-h-0 select-none"
    >
      <div className="p-2.5 bg-[#eceff3] border-b border-[#d6dae0]">
        <div className="grid grid-cols-3 p-0.5 rounded bg-[#dfe3e8] gap-0.5">
          {(
            [
              { id: 'corners', label: 'Бумага', icon: Crosshair },
              { id: 'offset', label: 'Офсет пера', icon: Crosshair },
              { id: 'magnets', label: 'Магниты', icon: MagnetIcon },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`h-8 rounded text-[12px] font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                  subTab === t.id ? 'bg-white text-[#111827] shadow-xs' : 'text-[#6b7280] hover:text-[#1f2937]'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${subTab === t.id ? 'text-[#00ae42]' : ''}`} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-4">
        {subTab === 'corners' && (
          <>
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-[12px] font-semibold text-[#1f2937] cursor-pointer">
                <input
                  type="checkbox"
                  checked={calibration.enabled}
                  onChange={(e) => onUpdateCalibration({ enabled: e.target.checked })}
                  className="accent-[#00ae42]"
                />
                Применять калибровку листа
              </label>
              <button
                type="button"
                onClick={handleResetCorners}
                className="text-[11px] text-[#6b7280] hover:text-[#111827] flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Сброс
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onUpdateCalibration({ mode: 'four_corner' })}
                className={`h-8 rounded border text-[12px] font-medium cursor-pointer ${
                  calibration.mode === 'four_corner'
                    ? 'bg-white border-[#00ae42] text-[#111827]'
                    : 'bg-white/60 border-[#d6dae0] text-[#6b7280]'
                }`}
              >
                4 угла (гомография)
              </button>
              <button
                type="button"
                onClick={() => onUpdateCalibration({ mode: 'single_origin' })}
                className={`h-8 rounded border text-[12px] font-medium cursor-pointer ${
                  calibration.mode === 'single_origin'
                    ? 'bg-white border-[#00ae42] text-[#111827]'
                    : 'bg-white/60 border-[#d6dae0] text-[#6b7280]'
                }`}
              >
                Угол + поворот
              </button>
            </div>

            {/* Virtual / Live Jog Pad */}
            <div className="bg-white rounded-md border border-[#dcdfe4] p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-[#1f2937]">Наведение кончика ручки</span>
                <label className="flex items-center gap-1 text-[11px] text-[#4b5563] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={calibration.liveJogEnabled}
                    onChange={(e) => onUpdateCalibration({ liveJogEnabled: e.target.checked })}
                    className="accent-[#00ae42]"
                  />
                  Live MQTT
                </label>
              </div>

              <div className="grid grid-cols-3 gap-1 text-center font-mono tabular-nums text-[12px] bg-[#f4f5f7] rounded p-1.5">
                <div>X: {calibration.virtualX.toFixed(1)}</div>
                <div>Y: {calibration.virtualY.toFixed(1)}</div>
                <div>Z: {calibration.virtualZ.toFixed(1)}</div>
              </div>

              <div className="flex items-center justify-center gap-1">
                {STEPS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => onUpdateCalibration({ jogStepMm: s })}
                    className={`h-6 px-2 rounded text-[11px] font-mono cursor-pointer ${
                      calibration.jogStepMm === s
                        ? 'bg-[#00ae42] text-white font-semibold'
                        : 'bg-[#eceff3] text-[#374151]'
                    }`}
                  >
                    {s}
                  </button>
                ))}
                <span className="text-[11px] text-[#6b7280] ml-1">мм</span>
              </div>

              <div className="flex items-center justify-center gap-4">
                <div className="grid grid-cols-3 gap-1">
                  <div />
                  <button
                    type="button"
                    disabled={jogBusy}
                    onClick={() => handleJog(0, calibration.jogStepMm)}
                    className="w-9 h-9 rounded bg-[#eceff3] hover:bg-[#dfe3e8] flex items-center justify-center cursor-pointer"
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>
                  <div />
                  <button
                    type="button"
                    disabled={jogBusy}
                    onClick={() => handleJog(-calibration.jogStepMm, 0)}
                    className="w-9 h-9 rounded bg-[#eceff3] hover:bg-[#dfe3e8] flex items-center justify-center cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={jogBusy}
                    onClick={() => handleJog(0, -calibration.jogStepMm)}
                    className="w-9 h-9 rounded bg-[#eceff3] hover:bg-[#dfe3e8] flex items-center justify-center cursor-pointer"
                  >
                    <ArrowDown className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={jogBusy}
                    onClick={() => handleJog(calibration.jogStepMm, 0)}
                    className="w-9 h-9 rounded bg-[#eceff3] hover:bg-[#dfe3e8] flex items-center justify-center cursor-pointer"
                  >
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    disabled={jogBusy}
                    onClick={() => handleJog(0, 0, Math.min(10, calibration.jogStepMm))}
                    className="h-9 px-2.5 rounded bg-[#eceff3] hover:bg-[#dfe3e8] text-[11px] font-mono cursor-pointer"
                  >
                    Z+
                  </button>
                  <button
                    type="button"
                    disabled={jogBusy}
                    onClick={() => handleJog(0, 0, -Math.min(10, calibration.jogStepMm))}
                    className="h-9 px-2.5 rounded bg-[#eceff3] hover:bg-[#dfe3e8] text-[11px] font-mono cursor-pointer"
                  >
                    Z−
                  </button>
                </div>
              </div>
            </div>

            {calibration.mode === 'four_corner' ? (
              <div className="space-y-1.5">
                {calibration.points.map((pt) => {
                  const active = calibration.activeCorner === pt.id;
                  return (
                    <div
                      key={pt.id}
                      className={`p-2 rounded border bg-white flex items-center justify-between gap-2 ${
                        active ? 'border-[#00ae42]' : 'border-[#dcdfe4]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateCalibration({
                            activeCorner: pt.id,
                            virtualX: pt.bedX,
                            virtualY: pt.bedY,
                          })
                        }
                        className="text-left flex-1 min-w-0 cursor-pointer"
                      >
                        <div className="text-[12px] font-semibold text-[#1f2937] flex items-center gap-1.5">
                          <span className="font-mono text-[11px] text-[#00ae42]">{pt.id}</span>
                          <span>{pt.label}</span>
                          {pt.recorded && <CheckCircle2 className="w-3.5 h-3.5 text-[#00ae42]" />}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[#6b7280]">
                          ({pt.bedX.toFixed(1)}, {pt.bedY.toFixed(1)}) мм
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRecordCorner(pt.id)}
                        className="h-7 px-2.5 rounded bg-[#00ae42] hover:bg-[#009638] text-white text-[11px] font-semibold cursor-pointer shrink-0"
                      >
                        Записать
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="bg-white rounded-md border border-[#dcdfe4] p-3 space-y-2.5">
                <label className="flex flex-col gap-0.5">
                  <span className="text-[11px] text-[#4b5563]">Смещение начала X (мм)</span>
                  <input
                    type="number"
                    step={0.5}
                    value={calibration.originShiftX}
                    onChange={(e) => onUpdateCalibration({ originShiftX: parseFloat(e.target.value) || 0 })}
                    className="h-7 px-2 rounded border border-[#cbd5e1] font-mono text-[12px]"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[11px] text-[#4b5563]">Смещение начала Y (мм)</span>
                  <input
                    type="number"
                    step={0.5}
                    value={calibration.originShiftY}
                    onChange={(e) => onUpdateCalibration({ originShiftY: parseFloat(e.target.value) || 0 })}
                    className="h-7 px-2 rounded border border-[#cbd5e1] font-mono text-[12px]"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[11px] text-[#4b5563]">Поворот листа / тетради (°)</span>
                  <input
                    type="number"
                    step={0.2}
                    value={calibration.originRotationDeg}
                    onChange={(e) =>
                      onUpdateCalibration({ originRotationDeg: parseFloat(e.target.value) || 0 })
                    }
                    className="h-7 px-2 rounded border border-[#cbd5e1] font-mono text-[12px]"
                  />
                </label>
              </div>
            )}

            <div className="bg-white rounded-md border border-[#dcdfe4] p-3 text-[12px] font-mono tabular-nums space-y-1">
              <div className="font-sans text-[11px] font-semibold text-[#4b5563] mb-1">
                Расчёт деформации / перекоса
              </div>
              <div className="flex justify-between">
                <span className="text-[#6b7280]">Сдвиг:</span>
                <span>
                  ({info.shiftX.toFixed(1)}, {info.shiftY.toFixed(1)}) мм
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#6b7280]">Перекос:</span>
                <span>{info.skewDeg.toFixed(2)}°</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#6b7280]">Масштаб:</span>
                <span>
                  {info.scaleX.toFixed(3)} × {info.scaleY.toFixed(3)}
                </span>
              </div>
            </div>
          </>
        )}

        {subTab === 'offset' && (
          <div className="space-y-3">
            <div className="bg-white rounded-md border border-[#dcdfe4] p-3 space-y-2.5">
              <div className="text-[13px] font-semibold text-[#1f2937]">
                Смещение ручки относительно сопла
              </div>
              <p className="text-[12px] text-[#6b7280]">
                Применяется ко всем координатам G-code, чтобы кончик ручки попадал точно в заданные точки листа и углы калибровки.
              </p>
              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] text-[#4b5563]">ΔX (мм, + вправо от сопла)</span>
                <input
                  type="number"
                  step={0.5}
                  value={printer.penOffset.x}
                  onChange={(e) =>
                    onUpdatePrinterOffset({
                      ...printer.penOffset,
                      x: parseFloat(e.target.value) || 0,
                    })
                  }
                  className="h-8 px-2 rounded border border-[#cbd5e1] font-mono text-[13px]"
                />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] text-[#4b5563]">ΔY (мм, + назад от сопла)</span>
                <input
                  type="number"
                  step={0.5}
                  value={printer.penOffset.y}
                  onChange={(e) =>
                    onUpdatePrinterOffset({
                      ...printer.penOffset,
                      y: parseFloat(e.target.value) || 0,
                    })
                  }
                  className="h-8 px-2 rounded border border-[#cbd5e1] font-mono text-[13px]"
                />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] text-[#4b5563]">ΔZ (мм, + ручка ниже сопла)</span>
                <input
                  type="number"
                  step={0.1}
                  value={printer.penOffset.z}
                  onChange={(e) =>
                    onUpdatePrinterOffset({
                      ...printer.penOffset,
                      z: parseFloat(e.target.value) || 0,
                    })
                  }
                  className="h-8 px-2 rounded border border-[#cbd5e1] font-mono text-[13px]"
                />
              </label>
            </div>

            <button
              type="button"
              onClick={handleDownloadTestCross}
              className="w-full h-9 rounded bg-[#00ae42] hover:bg-[#009638] text-white text-[12px] font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Скачать тестовый крестик .gcode
            </button>
          </div>
        )}

        {subTab === 'magnets' && (
          <div className="space-y-3">
            <div className="bg-white rounded-md border border-[#dcdfe4] p-3 space-y-2.5">
              <div className="text-[13px] font-semibold text-[#1f2937]">Помощник расстановки магнитов</div>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-0.5">
                  <span className="text-[11px] text-[#4b5563]">Форма</span>
                  <select
                    value={magShape}
                    onChange={(e) => setMagShape(e.target.value as 'round' | 'rect')}
                    className="h-7 px-2 rounded border border-[#cbd5e1] bg-white text-[12px]"
                  >
                    <option value="round">Круглый</option>
                    <option value="rect">Прямоуг.</option>
                  </select>
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[11px] text-[#4b5563]">Количество</span>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={magCount}
                    onChange={(e) => setMagCount(Math.max(1, Math.min(12, parseInt(e.target.value, 10) || 4)))}
                    className="h-7 px-2 rounded border border-[#cbd5e1] font-mono text-[12px]"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[11px] text-[#4b5563]">
                    {magShape === 'round' ? 'Диаметр (мм)' : 'Ширина (мм)'}
                  </span>
                  <input
                    type="number"
                    min={3}
                    max={40}
                    value={magDiam}
                    onChange={(e) => setMagDiam(Math.max(3, parseFloat(e.target.value) || 10))}
                    className="h-7 px-2 rounded border border-[#cbd5e1] font-mono text-[12px]"
                  />
                </label>
                {magShape === 'rect' ? (
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[11px] text-[#4b5563]">Длина (мм)</span>
                    <input
                      type="number"
                      min={3}
                      max={50}
                      value={magHeight}
                      onChange={(e) => setMagHeight(Math.max(3, parseFloat(e.target.value) || 10))}
                      className="h-7 px-2 rounded border border-[#cbd5e1] font-mono text-[12px]"
                    />
                  </label>
                ) : (
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[11px] text-[#4b5563]">Толщина (мм)</span>
                    <input
                      type="number"
                      min={1}
                      max={15}
                      step={0.5}
                      value={magThick}
                      onChange={(e) => setMagThick(Math.max(1, parseFloat(e.target.value) || 3))}
                      className="h-7 px-2 rounded border border-[#cbd5e1] font-mono text-[12px]"
                    />
                  </label>
                )}
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onAutoPlaceMagnets({
                      count: magCount,
                      shape: magShape,
                      diameterMm: magDiam,
                      heightMm: magShape === 'rect' ? magHeight : magDiam,
                      thicknessMm: magThick,
                    })
                  }
                  className="flex-1 h-8 rounded bg-[#00ae42] hover:bg-[#009638] text-white text-[12px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Авто-расстановка
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onAddManualMagnet({
                      shape: magShape,
                      diameterMm: magDiam,
                      heightMm: magShape === 'rect' ? magHeight : magDiam,
                      thicknessMm: magThick,
                    })
                  }
                  className="h-8 px-2.5 rounded border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[12px] font-medium flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Вручную
                </button>
              </div>
            </div>

            {collidingCount > 0 ? (
              <div className="p-2.5 rounded bg-[#fef2f2] border border-[#fecaca] text-[#991b1b] text-[12px] flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#dc2626]" />
                <span>
                  Пересечений с зоной держателя ручки (R={printer.toolheadRadiusMm} мм): {collidingCount}.
                  Сдвиньте магниты или нажмите «Авто-расстановка».
                </span>
              </div>
            ) : magnets.length > 0 ? (
              <div className="p-2.5 rounded bg-[#f0fdf4] border border-[#bbf7d0] text-[#166534] text-[12px] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Все магниты в безопасной зоне вне траектории ручки.</span>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#6b7280]">
                <span>Установленные магниты ({magnets.length})</span>
                {magnets.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearMagnets}
                    className="text-[#dc2626] hover:underline cursor-pointer"
                  >
                    Очистить
                  </button>
                )}
              </div>
              {magnets.map((m) => (
                <div
                  key={m.id}
                  className={`p-2 rounded bg-white border space-y-1.5 ${
                    m.collides ? 'border-[#dc2626]' : 'border-[#dcdfe4]'
                  }`}
                >
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-semibold text-[#1f2937]">{m.label}</span>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-[11px] font-mono tabular-nums ${
                          m.collides ? 'text-[#dc2626] font-semibold' : 'text-[#16a34a]'
                        }`}
                      >
                        зазор {m.minClearanceMm ?? '—'} мм
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteMagnet(m.id)}
                        className="text-[#9ca3af] hover:text-[#dc2626] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
                    <label className="flex items-center gap-1">
                      <span className="text-[#6b7280]">X</span>
                      <input
                        type="number"
                        step={1}
                        value={m.x}
                        onChange={(e) => onUpdateMagnet(m.id, { x: parseFloat(e.target.value) || 0 })}
                        className="w-full h-6 px-1.5 rounded border border-[#d6dae0]"
                      />
                    </label>
                    <label className="flex items-center gap-1">
                      <span className="text-[#6b7280]">Y</span>
                      <input
                        type="number"
                        step={1}
                        value={m.y}
                        onChange={(e) => onUpdateMagnet(m.id, { y: parseFloat(e.target.value) || 0 })}
                        className="w-full h-6 px-1.5 rounded border border-[#d6dae0]"
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
