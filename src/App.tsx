import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalibrationView } from './components/CalibrationView';
import { DeviceView } from './components/DeviceView';
import { HomeView } from './components/HomeView';
import { PreviewOverlay } from './components/PreviewOverlay';
import { PrinterProfileModal } from './components/PrinterProfileModal';
import { ResizeHandle } from './components/ResizeHandle';
import { SidebarPrepare } from './components/SidebarPrepare';
import { TextEditorPanel } from './components/TextEditorPanel';
import { TopBar } from './components/TopBar';
import { Viewport3D, type CameraPreset } from './components/Viewport3D';
import { DEFAULT_DEMO_TEXT, resolvePaperGeometry } from './core/cursiveEngine';
import { buildSliceResult } from './core/gcode';
import { autoPlaceMagnets, checkMagnetCollisions } from './core/geometry';
import { parseCustomGlyphsJson } from './core/glyphs';
import { importPdfFile } from './core/pdfImporter';
import { createDefaultPngSettings, vectorizePngToLayers } from './core/pngVectorizer';
import { BUILTIN_PRINTER_PROFILES, PAPER_PRESETS } from './core/printers';
import { parseSvgToColorLayers, SAMPLE_MULTICOLOR_SVG } from './core/svgParser';
import type {
  AppTab,
  CalibrationState,
  Magnet,
  PaperConfig,
  PaperPresetId,
  PenTool,
  PlotObject,
  PngPlotObject,
  PngSettings,
  PreviewColorScheme,
  PreviewVisibility,
  PrinterProfile,
  SavedProject,
  SliceResult,
  TextPlotObject,
  VectorLayer,
} from './core/types';

const LS_PROJECTS = 'bambuplot_projects_v1';
const LS_CUSTOM_PRINTERS = 'bambuplot_printers_v1';
const LS_DEVICE_PREFS = 'bambuplot_device_prefs_v1';
const LS_PANEL_WIDTHS = 'bambuplot_panel_widths_v1';

interface PanelWidths {
  prepare: number;
  calibration: number;
  previewCard: number;
  textEditor: number;
}

const DEFAULT_PANEL_WIDTHS: PanelWidths = {
  prepare: 380,
  calibration: 380,
  previewCard: 290,
  textEditor: 440,
};

function loadPanelWidths(): PanelWidths {
  try {
    const raw = localStorage.getItem(LS_PANEL_WIDTHS);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        prepare: Math.min(680, Math.max(280, Number(p.prepare) || DEFAULT_PANEL_WIDTHS.prepare)),
        calibration: Math.min(640, Math.max(280, Number(p.calibration) || DEFAULT_PANEL_WIDTHS.calibration)),
        previewCard: Math.min(540, Math.max(240, Number(p.previewCard) || DEFAULT_PANEL_WIDTHS.previewCard)),
        textEditor: Math.min(820, Math.max(300, Number(p.textEditor) || DEFAULT_PANEL_WIDTHS.textEditor)),
      };
    }
  } catch {
    // ignore
  }
  return DEFAULT_PANEL_WIDTHS;
}

const BUILTIN_IDS = new Set(BUILTIN_PRINTER_PROFILES.map((p) => p.id));

function makePaperConfig(preset: PaperPresetId): PaperConfig {
  const p = PAPER_PRESETS[preset];
  return {
    preset: p.id,
    widthMm: p.widthMm,
    heightMm: p.heightMm,
    orientation: 'auto',
    align: 'center',
    margins: [...p.defaultMargins],
    gridType: p.defaultGrid,
    gridStepMm: p.defaultGridStepMm,
    snapToGrid: p.id === 'school_5mm' || p.id === 'B5',
    skipRows: 0,
    gridOffsetX: 0,
    gridOffsetY: 0,
  };
}

function makeDefaultCalibration(paper: PaperConfig, printer: PrinterProfile): CalibrationState {
  const g = resolvePaperGeometry(paper, printer);
  const zHome = Math.max(printer.zPauseMm, printer.zUpMm, 20);
  return {
    enabled: false,
    mode: 'four_corner',
    points: [
      { id: 'BL', label: 'Нижний левый', bedX: g.bedOffsetX, bedY: g.bedOffsetY, recorded: false },
      { id: 'BR', label: 'Нижний правый', bedX: g.bedOffsetX + g.paperW, bedY: g.bedOffsetY, recorded: false },
      { id: 'TR', label: 'Верхний правый', bedX: g.bedOffsetX + g.paperW, bedY: g.bedOffsetY + g.paperH, recorded: false },
      { id: 'TL', label: 'Верхний левый', bedX: g.bedOffsetX, bedY: g.bedOffsetY + g.paperH, recorded: false },
    ],
    originShiftX: 0,
    originShiftY: 0,
    originRotationDeg: 0,
    activeCorner: 'TL',
    liveJogEnabled: false,
    jogStepMm: 10,
    virtualX: printer.pauseParkX,
    virtualY: printer.pauseParkY,
    virtualZ: zHome,
  };
}

function makeDefaultPens(): PenTool[] {
  return [
    { id: 'pen-blue', name: 'Синяя гелевая', color: '#1d4ed8', widthMm: 0.5, visible: true, pauseBefore: true, order: 0 },
    { id: 'pen-black', name: 'Чёрный линер', color: '#1e293b', widthMm: 0.4, visible: true, pauseBefore: true, order: 1 },
    { id: 'pen-red', name: 'Красная ручка', color: '#dc2626', widthMm: 0.5, visible: true, pauseBefore: true, order: 2 },
    { id: 'pen-green', name: 'Зелёная ручка', color: '#00ae42', widthMm: 0.5, visible: true, pauseBefore: true, order: 3 },
  ];
}

function createInitialProject(preset: PaperPresetId = 'school_5mm'): SavedProject {
  const paper = makePaperConfig(preset);
  const pens = makeDefaultPens();
  const printer = BUILTIN_PRINTER_PROFILES[0];
  const textObj: TextPlotObject = {
    id: `obj-text-${Date.now()}`,
    name: 'Конспект',
    type: 'text',
    visible: true,
    penId: pens[0].id,
    offsetX: 0,
    offsetY: 0,
    scale: 1,
    rotationDeg: 0,
    text: DEFAULT_DEMO_TEXT,
    enableMarkdown: true,
    fontStyle: 'school',
    xHeightMm: 3.1,
    variation: 0.6,
    seed: 1024,
  };
  return {
    id: `proj-${Date.now()}`,
    name: preset === 'school_5mm' ? 'Конспект (тетрадь 5 мм)' : `Лист ${PAPER_PRESETS[preset].shortLabel}`,
    updatedAt: Date.now(),
    paper,
    printerId: printer.id,
    pens,
    objects: [textObj],
    magnets: [],
    calibration: makeDefaultCalibration(paper, printer),
  };
}

function loadSavedProjects(): SavedProject[] {
  try {
    const raw = localStorage.getItem(LS_PROJECTS);
    if (!raw) return [createInitialProject('school_5mm')];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {
    // ignore storage errors
  }
  return [createInitialProject('school_5mm')];
}

function loadCustomPrinters(): PrinterProfile[] {
  try {
    const raw = localStorage.getItem(LS_CUSTOM_PRINTERS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // ignore storage errors
  }
  return [];
}

function loadDevicePrefs(): { ip: string; serial: string } {
  try {
    const raw = localStorage.getItem(LS_DEVICE_PREFS);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        ip: typeof p.ip === 'string' ? p.ip : '',
        serial: typeof p.serial === 'string' ? p.serial : '',
      };
    }
  } catch {
    // ignore
  }
  return { ip: '', serial: '' };
}

interface ToastItem {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('prepare');
  const [customPrinters, setCustomPrinters] = useState<PrinterProfile[]>(loadCustomPrinters);
  const [projects, setProjects] = useState<SavedProject[]>(loadSavedProjects);
  const [activeProjectId, setActiveProjectId] = useState<string>(() => loadSavedProjects()[0].id);
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [printerModalOpen, setPrinterModalOpen] = useState(false);
  const [panelWidths, setPanelWidths] = useState<PanelWidths>(loadPanelWidths);
  const [textEditorObjId, setTextEditorObjId] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(LS_PANEL_WIDTHS, JSON.stringify(panelWidths));
    } catch {
      // ignore
    }
  }, [panelWidths]);

  const resizePanel = useCallback(
    (key: keyof PanelWidths, min: number, max: number) => (deltaPx: number) => {
      setPanelWidths((prev) => ({
        ...prev,
        [key]: Math.min(max, Math.max(min, prev[key] + deltaPx)),
      }));
    },
    [],
  );

  // Device connection state (Access Code stays strictly in memory!)
  const [devicePrefs] = useState(loadDevicePrefs);
  const [printerIp, setPrinterIp] = useState(devicePrefs.ip);
  const [serial, setSerial] = useState(devicePrefs.serial);
  const [accessCode, setAccessCode] = useState('');

  // Slicing options
  const [optimizeOrder, setOptimizeOrder] = useState(true);
  const [insertColorPauses, setInsertColorPauses] = useState(true);
  const [insertPagePauses, setInsertPagePauses] = useState(true);
  const [slice, setSlice] = useState<SliceResult | null>(null);
  const [isSlicing, setIsSlicing] = useState(false);
  const [activePageNum, setActivePageNum] = useState(1);

  // Preview & 3D Camera state
  const [colorScheme, setColorScheme] = useState<PreviewColorScheme>('pen_color');
  const [visibility, setVisibility] = useState<PreviewVisibility>({
    travel: true,
    zLifts: true,
    pauses: true,
    magnets: true,
    grid: true,
    hotendOffset: true,
    paperMargins: true,
  });
  const [flyaround, setFlyaround] = useState(false);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('iso');
  const [cameraPresetTick, setCameraPresetTick] = useState(0);

  // Playback animation state
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(20);
  const [playbackSegIndex, setPlaybackSegIndex] = useState(-1); // -1 = full preview
  const playbackTimeRef = useRef(0);

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastCounterRef = useRef(1);
  const notify = useCallback((message: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = toastCounterRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  // Hidden file input refs
  const svgInputRef = useRef<HTMLInputElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const pngInputRef = useRef<HTMLInputElement | null>(null);

  const printers = useMemo(() => {
    const map = new Map<string, PrinterProfile>();
    for (const p of BUILTIN_PRINTER_PROFILES) map.set(p.id, p);
    for (const p of customPrinters) map.set(p.id, p);
    return [...map.values()];
  }, [customPrinters]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0],
    [projects, activeProjectId],
  );

  const activePrinter = useMemo(
    () => printers.find((p) => p.id === activeProject.printerId) ?? printers[0],
    [printers, activeProject.printerId],
  );

  const updateProject = useCallback(
    (updater: (prev: SavedProject) => SavedProject) => {
      setProjects((prev) =>
        prev.map((p) =>
          p.id === activeProject.id ? { ...updater(p), updatedAt: Date.now() } : p,
        ),
      );
    },
    [activeProject.id],
  );

  // Persist projects, custom printers, and IP/serial (never Access Code)
  useEffect(() => {
    try {
      localStorage.setItem(LS_PROJECTS, JSON.stringify(projects));
    } catch {
      // ignore quota errors
    }
  }, [projects]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_CUSTOM_PRINTERS, JSON.stringify(customPrinters));
    } catch {
      // ignore
    }
  }, [customPrinters]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_DEVICE_PREFS, JSON.stringify({ ip: printerIp, serial }));
    } catch {
      // ignore
    }
  }, [printerIp, serial]);

  // Run slicing (debounced for smooth live editing)
  const runSliceNow = useCallback(() => {
    setIsSlicing(true);
    try {
      const result = buildSliceResult({
        printer: activePrinter,
        paper: activeProject.paper,
        pens: activeProject.pens,
        objects: activeProject.objects,
        calibration: activeProject.calibration,
        magnets: activeProject.magnets,
        optimizeOrder,
        insertColorPauses,
        insertPagePauses,
      });
      setSlice(result);
      setActivePageNum((prev) => Math.min(prev, Math.max(1, result.pages.length)));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Ошибка расчёта G-code', 'error');
    } finally {
      setIsSlicing(false);
    }
  }, [activePrinter, activeProject, optimizeOrder, insertColorPauses, insertPagePauses, notify]);

  useEffect(() => {
    const id = window.setTimeout(runSliceNow, 180);
    return () => window.clearTimeout(id);
  }, [
    activePrinter,
    activeProject.paper,
    activeProject.pens,
    activeProject.objects,
    activeProject.calibration,
    activeProject.magnets,
    optimizeOrder,
    insertColorPauses,
    insertPagePauses,
    runSliceNow,
  ]);

  // Save lightweight summary back to project card occasionally
  useEffect(() => {
    if (!slice) return;
    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== activeProject.id) return p;
        const nextSum = {
          pages: slice.pages.length,
          strokes: slice.totalStrokes,
          timeSec: slice.time.totalSec,
        };
        if (
          p.previewSummary &&
          p.previewSummary.pages === nextSum.pages &&
          p.previewSummary.strokes === nextSum.strokes &&
          Math.abs(p.previewSummary.timeSec - nextSum.timeSec) < 0.5
        ) {
          return p;
        }
        return { ...p, previewSummary: nextSum };
      }),
    );
  }, [slice, activeProject.id]);

  // Compute collision-annotated magnets for live display
  const checkedMagnets = useMemo(() => {
    if (activeProject.magnets.length === 0) return [];
    const allStrokes = slice ? slice.pages.flatMap((p) => p.strokes) : [];
    return checkMagnetCollisions(activeProject.magnets, allStrokes, activePrinter).magnets;
  }, [activeProject.magnets, slice, activePrinter]);

  // Animation loop for Preview playback
  useEffect(() => {
    if (!isPlaying || !slice || slice.timeline.length === 0) return;
    let rafId = 0;
    let lastTs = performance.now();
    const totalSec = slice.time.totalSec;
    if (playbackSegIndex < 0) {
      playbackTimeRef.current = 0;
      setPlaybackSegIndex(0);
    }

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      playbackTimeRef.current += dt * playbackSpeed;

      if (playbackTimeRef.current >= totalSec) {
        setPlaybackSegIndex(slice.timeline.length - 1);
        setIsPlaying(false);
        return;
      }

      // Find segment matching current elapsed time
      const t = playbackTimeRef.current;
      let idx = 0;
      for (let i = 0; i < slice.timeline.length; i++) {
        if (slice.timeline[i].elapsedEndSec >= t) {
          idx = i;
          break;
        }
        idx = i;
      }
      setPlaybackSegIndex(idx);
      const segPage = slice.timeline[idx]?.pageNumber;
      if (segPage) setActivePageNum(segPage);

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, playbackSpeed, slice, playbackSegIndex]);

  // Derive pen head 3D position & active color from playback or calibration
  const { penHeadPos, activePenColor } = useMemo((): {
    penHeadPos: [number, number, number] | null;
    activePenColor: string;
  } => {
    const zHome = Math.max(activePrinter.zPauseMm, activePrinter.zUpMm, 20);
    if (activeTab === 'calibration') {
      return {
        penHeadPos: [
          activeProject.calibration.virtualX,
          activeProject.calibration.virtualY,
          Math.max(activeProject.calibration.virtualZ, 0),
        ],
        activePenColor: activeProject.pens[0]?.color ?? '#1d4ed8',
      };
    }
    if (activeTab === 'preview' && slice && slice.timeline.length > 0 && playbackSegIndex >= 0) {
      const seg = slice.timeline[Math.min(playbackSegIndex, slice.timeline.length - 1)];
      return { penHeadPos: seg.to, activePenColor: seg.color };
    }
    return {
      penHeadPos: [activePrinter.pauseParkX, activePrinter.pauseParkY, zHome],
      activePenColor: activeProject.pens[0]?.color ?? '#1d4ed8',
    };
  }, [activeTab, activeProject.calibration, activeProject.pens, activePrinter, slice, playbackSegIndex]);

  const visiblePenIds = useMemo(
    () => new Set(activeProject.pens.filter((p) => p.visible).map((p) => p.id)),
    [activeProject.pens],
  );

  // Utility: ensure a PenTool exists matching hex color
  const mapLayersToPens = useCallback(
    (layers: VectorLayer[], existingPens: PenTool[]): { pens: PenTool[]; layers: VectorLayer[] } => {
      const nextPens = [...existingPens];
      const nextLayers = layers.map((l) => {
        const lower = l.color.toLowerCase();
        let match = nextPens.find((p) => p.color.toLowerCase() === lower);
        if (!match) {
          match = {
            id: `pen-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
            name: `Цвет ${l.color.toUpperCase()}`,
            color: l.color,
            widthMm: 0.5,
            visible: true,
            pauseBefore: true,
            order: nextPens.length,
          };
          nextPens.push(match);
        }
        return { ...l, penId: match.id };
      });
      return { pens: nextPens, layers: nextLayers };
    },
    [],
  );

  const handleDownloadText = useCallback((fileName: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  // Import handlers
  const handleLoadSampleSvg = useCallback(() => {
    try {
      const parsed = parseSvgToColorLayers(SAMPLE_MULTICOLOR_SVG, 110, true);
      updateProject((proj) => {
        const mapped = mapLayersToPens(parsed.layers, proj.pens);
        const newObj: PlotObject = {
          id: `obj-svg-${Date.now()}`,
          name: 'Пример SVG (4 цвета)',
          type: 'svg',
          visible: true,
          penId: mapped.pens[0].id,
          offsetX: 10,
          offsetY: -10,
          scale: 1,
          rotationDeg: 0,
          rawSvg: SAMPLE_MULTICOLOR_SVG,
          naturalWidthMm: parsed.naturalWidthMm,
          naturalHeightMm: parsed.naturalHeightMm,
          layers: mapped.layers,
          splitByColor: true,
        };
        setSelectedObjectId(newObj.id);
        return { ...proj, pens: mapped.pens, objects: [...proj.objects, newObj] };
      });
      setActiveTab('prepare');
      notify('Загружен многоцветный SVG с разбиением по слоям.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Ошибка SVG', 'error');
    }
  }, [mapLayersToPens, notify, updateProject]);

  const handleSvgFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const raw = await file.text();
      const parsed = parseSvgToColorLayers(raw, 110, true);
      updateProject((proj) => {
        const mapped = mapLayersToPens(parsed.layers, proj.pens);
        const newObj: PlotObject = {
          id: `obj-svg-${Date.now()}`,
          name: file.name.replace(/\.svg$/i, ''),
          type: 'svg',
          visible: true,
          penId: mapped.pens[0].id,
          offsetX: 0,
          offsetY: 0,
          scale: 1,
          rotationDeg: 0,
          rawSvg: raw,
          naturalWidthMm: parsed.naturalWidthMm,
          naturalHeightMm: parsed.naturalHeightMm,
          layers: mapped.layers,
          splitByColor: true,
        };
        setSelectedObjectId(newObj.id);
        return { ...proj, pens: mapped.pens, objects: [...proj.objects, newObj] };
      });
      setActiveTab('prepare');
      notify(`SVG «${file.name}» разбит на ${parsed.layers.length} цв. слоёв.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Ошибка импорта SVG', 'error');
    }
  };

  const handlePngFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result ?? ''));
        r.onerror = () => reject(new Error('Не удалось прочитать изображение.'));
        r.readAsDataURL(file);
      });
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Неверный формат изображения.'));
        el.src = dataUrl;
      });
      const settings = createDefaultPngSettings();
      const vec = await vectorizePngToLayers(dataUrl, settings);
      updateProject((proj) => {
        const mapped = mapLayersToPens(vec.layers, proj.pens);
        const newObj: PngPlotObject = {
          id: `obj-png-${Date.now()}`,
          name: file.name.replace(/\.(png|jpe?g|webp)$/i, ''),
          type: 'png',
          visible: true,
          penId: mapped.pens[0].id,
          offsetX: 0,
          offsetY: 0,
          scale: 1,
          rotationDeg: 0,
          fileName: file.name,
          dataUrl,
          naturalWidth: img.naturalWidth || img.width,
          naturalHeight: img.naturalHeight || img.height,
          settings,
          layers: mapped.layers,
        };
        setSelectedObjectId(newObj.id);
        return { ...proj, pens: mapped.pens, objects: [...proj.objects, newObj] };
      });
      setActiveTab('prepare');
      notify(`Изображение «${file.name}» преобразовано в ${vec.layers.length} цв. слоёв.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Ошибка векторизации PNG', 'error');
    }
  };

  const handleRevectorizePng = async (objId: string, settings: PngSettings) => {
    const target = activeProject.objects.find((o) => o.id === objId);
    if (!target || target.type !== 'png') return;
    try {
      const vec = await vectorizePngToLayers(target.dataUrl, settings);
      updateProject((proj) => {
        const mapped = mapLayersToPens(vec.layers, proj.pens);
        return {
          ...proj,
          pens: mapped.pens,
          objects: proj.objects.map((o) =>
            o.id === objId && o.type === 'png'
              ? { ...o, settings, layers: mapped.layers }
              : o,
          ),
        };
      });
      notify(`PNG пересчитан: ${vec.layers.length} слоёв.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Ошибка пересчёта PNG', 'error');
    }
  };

  const handlePdfFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      notify(`Чтение PDF «${file.name}»…`, 'info');
      const pages = await importPdfFile(file, 10);
      const settings = createDefaultPngSettings();
      settings.mode = 'contours';
      // Vectorize first 3 pages immediately for snappy preview
      const enriched = await Promise.all(
        pages.map(async (pg) => {
          const vec = await vectorizePngToLayers(pg.dataUrl, {
            ...settings,
            maxWidthMm: pg.widthMm,
          });
          return { ...pg, vectorStrokes: vec.layers };
        }),
      );
      updateProject((proj) => {
        const penId = proj.pens[0]?.id ?? 'pen-blue';
        const withPens = enriched.map((pg) => ({
          ...pg,
          vectorStrokes: pg.vectorStrokes?.map((l) => ({ ...l, penId })),
        }));
        const newObj: PlotObject = {
          id: `obj-pdf-${Date.now()}`,
          name: file.name.replace(/\.pdf$/i, ''),
          type: 'pdf',
          visible: true,
          penId,
          offsetX: 0,
          offsetY: 0,
          scale: 1,
          rotationDeg: 0,
          fileName: file.name,
          pages: withPens,
          selectedPages: withPens.map((p) => p.pageNumber),
          importMode: 'png_trace',
          pngSettings: settings,
        };
        setSelectedObjectId(newObj.id);
        return { ...proj, objects: [...proj.objects, newObj] };
      });
      setActiveTab('prepare');
      notify(`PDF «${file.name}» импортирован (${pages.length} стр.).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Ошибка импорта PDF', 'error');
    }
  };

  const handleLoadCustomFont = async (objId: string, file: File) => {
    try {
      const txt = await file.text();
      const glyphs = parseCustomGlyphsJson(txt);
      updateProject((proj) => ({
        ...proj,
        objects: proj.objects.map((o) =>
          o.id === objId && o.type === 'text'
            ? { ...o, customFontName: file.name, customGlyphs: glyphs }
            : o,
        ),
      }));
      notify(`Загружен шрифт «${file.name}» (${Object.keys(glyphs).length} глифов).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Неверный JSON-шрифт', 'error');
    }
  };

  const currentPageSlice = useMemo(() => {
    if (!slice || slice.pages.length === 0) return null;
    return slice.pages.find((p) => p.pageNumber === activePageNum) ?? slice.pages[0];
  }, [slice, activePageNum]);

  const triggerImport = (kind: 'svg' | 'pdf' | 'png') => {
    if (kind === 'svg') svgInputRef.current?.click();
    else if (kind === 'pdf') pdfInputRef.current?.click();
    else pngInputRef.current?.click();
  };

  const handleSavePrinterProfile = (profile: PrinterProfile) => {
    setCustomPrinters((prev) => {
      const idx = prev.findIndex((p) => p.id === profile.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = profile;
        return next;
      }
      return [...prev, profile];
    });
  };

  const handleUpdatePrinterInline = (patch: Partial<PrinterProfile>) => {
    const updated: PrinterProfile = { ...activePrinter, ...patch };
    handleSavePrinterProfile(updated);
  };

  const handleDeletePrinterProfile = (id: string) => {
    if (BUILTIN_IDS.has(id)) return;
    setCustomPrinters((prev) => prev.filter((p) => p.id !== id));
    if (activeProject.printerId === id) {
      updateProject((proj) => ({ ...proj, printerId: BUILTIN_PRINTER_PROFILES[0].id }));
    }
  };

  const showViewport = activeTab === 'prepare' || activeTab === 'preview' || activeTab === 'calibration';

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#eceef2] text-[#1f2937]">
      {/* Hidden native file pickers */}
      <input
        ref={svgInputRef}
        type="file"
        accept=".svg,image/svg+xml"
        className="hidden"
        onChange={(e) => {
          void handleSvgFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <input
        ref={pdfInputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        onChange={(e) => {
          void handlePdfFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <input
        ref={pngInputRef}
        type="file"
        accept=".png,.jpg,.jpeg,.webp,image/*"
        className="hidden"
        onChange={(e) => {
          void handlePngFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      <TopBar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          if (tab !== 'preview') setIsPlaying(false);
        }}
        onSliceNow={() => {
          runSliceNow();
          setActiveTab('preview');
          setPlaybackSegIndex(-1);
        }}
        onSendToPrinter={() => setActiveTab('device')}
        onExportGcode={() => {
          if (slice) {
            handleDownloadText(slice.suggestedFileName, slice.gcode);
            notify(`Скачан ${slice.suggestedFileName}`, 'success');
          }
        }}
        isSlicing={isSlicing}
        hasGcode={Boolean(slice?.gcode)}
        projectName={activeProject.name}
      />

      <main className="flex-1 min-h-0 flex overflow-hidden relative">
        {activeTab === 'home' && (
          <HomeView
            projects={projects}
            activeProjectId={activeProject.id}
            printers={printers}
            activePrinter={activePrinter}
            onCreateNew={(preset = 'school_5mm') => {
              const p = createInitialProject(preset);
              setProjects((prev) => [p, ...prev]);
              setActiveProjectId(p.id);
              setSelectedObjectId(p.objects[0]?.id ?? null);
              setActiveTab('prepare');
              notify(`Создан проект «${p.name}»`, 'success');
            }}
            onOpenProject={(id) => {
              setActiveProjectId(id);
              const found = projects.find((x) => x.id === id);
              setSelectedObjectId(found?.objects[0]?.id ?? null);
              setActiveTab('prepare');
            }}
            onDeleteProject={(id) => {
              setProjects((prev) => {
                const next = prev.filter((p) => p.id !== id);
                if (activeProjectId === id && next.length > 0) setActiveProjectId(next[0].id);
                return next.length > 0 ? next : [createInitialProject('school_5mm')];
              });
            }}
            onLoadSampleSvg={handleLoadSampleSvg}
            onTriggerImport={triggerImport}
            onSelectPrinter={(id) => updateProject((p) => ({ ...p, printerId: id }))}
            onOpenPrinterModal={() => setPrinterModalOpen(true)}
          />
        )}

        {activeTab === 'prepare' && (
          <>
          <SidebarPrepare
            widthPx={panelWidths.prepare}
            printers={printers}
            activePrinter={activePrinter}
            onSelectPrinter={(id) => updateProject((p) => ({ ...p, printerId: id }))}
            onOpenPrinterModal={() => setPrinterModalOpen(true)}
            onUpdatePrinterInline={handleUpdatePrinterInline}
            paper={activeProject.paper}
            onUpdatePaper={(patch) => updateProject((p) => ({ ...p, paper: { ...p.paper, ...patch } }))}
            onSelectPaperPreset={(preset) =>
              updateProject((p) => {
                const nextPaper = makePaperConfig(preset);
                return {
                  ...p,
                  paper: nextPaper,
                  calibration: makeDefaultCalibration(nextPaper, activePrinter),
                };
              })
            }
            pens={activeProject.pens}
            onAddPen={() =>
              updateProject((p) => ({
                ...p,
                pens: [
                  ...p.pens,
                  {
                    id: `pen-${Date.now()}`,
                    name: `Ручка ${p.pens.length + 1}`,
                    color: '#7c3aed',
                    widthMm: 0.5,
                    visible: true,
                    pauseBefore: true,
                    order: p.pens.length,
                  },
                ],
              }))
            }
            onUpdatePen={(id, patch) =>
              updateProject((p) => ({
                ...p,
                pens: p.pens.map((pen) => (pen.id === id ? { ...pen, ...patch } : pen)),
              }))
            }
            onRemovePen={(id) =>
              updateProject((p) => {
                if (p.pens.length <= 1) return p;
                const nextPens = p.pens.filter((pen) => pen.id !== id);
                const fallbackId = nextPens[0].id;
                return {
                  ...p,
                  pens: nextPens,
                  objects: p.objects.map((o) =>
                    o.penId === id ? { ...o, penId: fallbackId } : o,
                  ),
                };
              })
            }
            objects={activeProject.objects}
            selectedObjectId={selectedObjectId}
            onSelectObject={setSelectedObjectId}
            onAddTextObject={() => {
              const obj: TextPlotObject = {
                id: `obj-text-${Date.now()}`,
                name: `Текст ${activeProject.objects.length + 1}`,
                type: 'text',
                visible: true,
                penId: activeProject.pens[0]?.id ?? 'pen-blue',
                offsetX: 0,
                offsetY: 0,
                scale: 1,
                rotationDeg: 0,
                text: '# Новый блок\nПример рукописной строки и формулы $E = mc^2$.',
                enableMarkdown: true,
                fontStyle: 'school',
                xHeightMm: 3.1,
                variation: 0.6,
                seed: Math.floor(Math.random() * 99999),
              };
              updateProject((p) => ({ ...p, objects: [...p.objects, obj] }));
              setSelectedObjectId(obj.id);
            }}
            onUpdateObject={(id, patch) =>
              updateProject((p) => ({
                ...p,
                objects: p.objects.map((o) => (o.id === id ? ({ ...o, ...patch } as PlotObject) : o)),
              }))
            }
            onRemoveObject={(id) =>
              updateProject((p) => ({
                ...p,
                objects: p.objects.filter((o) => o.id !== id),
              }))
            }
            onTriggerImport={triggerImport}
            onLoadSampleSvg={handleLoadSampleSvg}
            onRevectorizePng={(id, settings) => void handleRevectorizePng(id, settings)}
            onLoadCustomFont={(id, file) => void handleLoadCustomFont(id, file)}
            onUpdateLayerPen={(objId, layerId, penId) =>
              updateProject((p) => ({
                ...p,
                objects: p.objects.map((o) => {
                  if (o.id !== objId || (o.type !== 'svg' && o.type !== 'png')) return o;
                  return {
                    ...o,
                    layers: o.layers.map((l) => (l.id === layerId ? { ...l, penId } : l)),
                  };
                }),
              }))
            }
            onToggleLayerVisible={(objId, layerId) =>
              updateProject((p) => ({
                ...p,
                objects: p.objects.map((o) => {
                  if (o.id !== objId || (o.type !== 'svg' && o.type !== 'png')) return o;
                  return {
                    ...o,
                    layers: o.layers.map((l) => (l.id === layerId ? { ...l, visible: !l.visible } : l)),
                  };
                }),
              }))
            }
            onOpenTextEditor={(objId) =>
              setTextEditorObjId((prev) => (prev === objId ? null : objId))
            }
            textEditorOpen={Boolean(textEditorObjId)}
            optimizeOrder={optimizeOrder}
            onSetOptimizeOrder={setOptimizeOrder}
            insertColorPauses={insertColorPauses}
            onSetInsertColorPauses={setInsertColorPauses}
            insertPagePauses={insertPagePauses}
            onSetInsertPagePauses={setInsertPagePauses}
          />
          <ResizeHandle
            direction="right"
            onResize={resizePanel('prepare', 280, 680)}
          />
          {textEditorObjId && (() => {
            const target = activeProject.objects.find(
              (o): o is TextPlotObject => o.id === textEditorObjId && o.type === 'text',
            );
            if (!target) return null;
            return (
              <>
                <TextEditorPanel
                  obj={target}
                  pens={activeProject.pens}
                  widthPx={panelWidths.textEditor}
                  onUpdate={(patch) =>
                    updateProject((p) => ({
                      ...p,
                      objects: p.objects.map((o) =>
                        o.id === target.id && o.type === 'text' ? { ...o, ...patch } : o,
                      ),
                    }))
                  }
                  onLoadCustomFont={(id, file) => void handleLoadCustomFont(id, file)}
                  onClose={() => setTextEditorObjId(null)}
                />
                <ResizeHandle
                  direction="right"
                  onResize={resizePanel('textEditor', 300, 820)}
                  title="Потяните, чтобы изменить ширину редактора текста"
                />
              </>
            );
          })()}
          </>
        )}

        {activeTab === 'calibration' && (
          <>
          <CalibrationView
            widthPx={panelWidths.calibration}
            printer={activePrinter}
            paper={activeProject.paper}
            calibration={activeProject.calibration}
            onUpdateCalibration={(patch) =>
              updateProject((p) => ({ ...p, calibration: { ...p.calibration, ...patch } }))
            }
            onUpdatePrinterOffset={(offset) =>
              handleUpdatePrinterInline({ penOffset: offset })
            }
            magnets={checkedMagnets}
            onAutoPlaceMagnets={({ count, shape, diameterMm, heightMm, thicknessMm }) => {
              const g = resolvePaperGeometry(activeProject.paper, activePrinter);
              const strokes = slice ? slice.pages.flatMap((p) => p.strokes) : [];
              const placed = autoPlaceMagnets(
                count,
                shape,
                diameterMm,
                heightMm,
                thicknessMm,
                { x: g.bedOffsetX, y: g.bedOffsetY, w: g.paperW, h: g.paperH },
                activePrinter,
                strokes,
              );
              updateProject((p) => ({ ...p, magnets: placed }));
              notify(`Автоматически расставлено магнитов: ${placed.length}`, 'success');
            }}
            onAddManualMagnet={({ shape, diameterMm, heightMm, thicknessMm }) => {
              const g = resolvePaperGeometry(activeProject.paper, activePrinter);
              const m: Magnet = {
                id: `mag-${Date.now()}`,
                label: `М${activeProject.magnets.length + 1}`,
                x: Math.round((g.bedOffsetX + 10) * 10) / 10,
                y: Math.round((g.bedOffsetY + g.paperH - 10) * 10) / 10,
                shape,
                diameterMm,
                heightMm,
                thicknessMm,
                autoPlaced: false,
              };
              updateProject((p) => ({ ...p, magnets: [...p.magnets, m] }));
            }}
            onUpdateMagnet={(id, patch) =>
              updateProject((p) => ({
                ...p,
                magnets: p.magnets.map((m) => (m.id === id ? { ...m, ...patch } : m)),
              }))
            }
            onDeleteMagnet={(id) =>
              updateProject((p) => ({ ...p, magnets: p.magnets.filter((m) => m.id !== id) }))
            }
            onClearMagnets={() => updateProject((p) => ({ ...p, magnets: [] }))}
            printerIp={printerIp}
            accessCode={accessCode}
            serial={serial}
            onDownloadText={handleDownloadText}
            onNotify={notify}
          />
          <ResizeHandle
            direction="right"
            onResize={resizePanel('calibration', 280, 640)}
          />
          </>
        )}

        {activeTab === 'device' && (
          <DeviceView
            slice={slice}
            printerIp={printerIp}
            onChangeIp={setPrinterIp}
            accessCode={accessCode}
            onChangeAccessCode={setAccessCode}
            serial={serial}
            onChangeSerial={setSerial}
            onDownloadText={handleDownloadText}
            onNotify={notify}
          />
        )}

        {/* Center 3D Viewport */}
        {showViewport && (
          <div className="flex-1 min-w-0 min-h-0 relative bg-[#e9ebef]">
            <Viewport3D
              printer={activePrinter}
              paper={activeProject.paper}
              page={currentPageSlice}
              magnets={checkedMagnets}
              calibration={activeProject.calibration}
              timeline={slice?.timeline ?? []}
              playbackSegIndex={activeTab === 'preview' ? playbackSegIndex : -1}
              penHeadPos={penHeadPos}
              activePenColor={activePenColor}
              colorScheme={activeTab === 'preview' ? colorScheme : 'pen_color'}
              visibility={visibility}
              visiblePenIds={visiblePenIds}
              flyaround={flyaround}
              cameraPreset={cameraPreset}
              cameraPresetTick={cameraPresetTick}
              isPreviewMode={activeTab === 'preview'}
              isCalibrating={activeTab === 'calibration'}
              onStopFlyaround={() => setFlyaround(false)}
            />

            <PreviewOverlay
              cardWidthPx={panelWidths.previewCard}
              onResizeCard={resizePanel('previewCard', 240, 540)}
              slice={slice}
              activePageNum={activePageNum}
              onSelectPage={setActivePageNum}
              colorScheme={colorScheme}
              onChangeColorScheme={setColorScheme}
              visibility={visibility}
              onToggleVisibility={(key) =>
                setVisibility((prev) => ({ ...prev, [key]: !prev[key] }))
              }
              isPlaying={isPlaying}
              onTogglePlay={() => {
                if (!slice || slice.timeline.length === 0) return;
                if (!isPlaying && (playbackSegIndex < 0 || playbackSegIndex >= slice.timeline.length - 1)) {
                  playbackTimeRef.current = 0;
                  setPlaybackSegIndex(0);
                }
                setIsPlaying((v) => !v);
              }}
              onResetPlayback={() => {
                setIsPlaying(false);
                playbackTimeRef.current = 0;
                setPlaybackSegIndex(0);
              }}
              playbackSpeed={playbackSpeed}
              onChangeSpeed={setPlaybackSpeed}
              playbackSegIndex={playbackSegIndex}
              onScrub={(idx) => {
                setIsPlaying(false);
                setPlaybackSegIndex(idx);
                const seg = slice?.timeline[idx];
                if (seg) {
                  playbackTimeRef.current = seg.elapsedEndSec;
                  setActivePageNum(seg.pageNumber);
                }
              }}
              flyaround={flyaround}
              onToggleFlyaround={() => setFlyaround((v) => !v)}
              onCameraPreset={(p) => {
                setFlyaround(false);
                setCameraPreset(p);
                setCameraPresetTick((t) => t + 1);
              }}
              isPreviewMode={activeTab === 'preview'}
            />
          </div>
        )}
      </main>

      <PrinterProfileModal
        open={printerModalOpen}
        onClose={() => setPrinterModalOpen(false)}
        profiles={printers}
        activePrinterId={activePrinter.id}
        onSelectPrinter={(id) => updateProject((p) => ({ ...p, printerId: id }))}
        onSaveProfile={handleSavePrinterProfile}
        onDeleteProfile={handleDeletePrinterProfile}
        builtinIds={BUILTIN_IDS}
      />

      {/* Toast Notifications */}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`px-3.5 py-2 rounded-md shadow-lg border text-[12px] font-medium pointer-events-auto ${
              t.tone === 'error'
                ? 'bg-[#fef2f2] border-[#dc2626] text-[#991b1b]'
                : t.tone === 'success'
                  ? 'bg-[#f0fdf4] border-[#00ae42] text-[#166534]'
                  : 'bg-[#2b2d30] border-[#1f2124] text-white'
            }`}
          >
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}
