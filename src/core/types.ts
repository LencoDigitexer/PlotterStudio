export type Point2D = [number, number];
export type Stroke2D = Point2D[];

export type AppTab = 'home' | 'prepare' | 'preview' | 'device' | 'calibration';

export type PaperPresetId = 'A4' | 'A5' | 'A6' | 'B5' | 'school_5mm' | 'custom';
export type PaperOrientation = 'auto' | 'portrait' | 'landscape';
export type PaperAlign = 'center' | 'top-center' | 'origin';
export type PaperGridType = 'none' | 'grid' | 'lined' | 'dots';

export interface PaperPreset {
  id: PaperPresetId;
  label: string;
  shortLabel: string;
  widthMm: number;
  heightMm: number;
  defaultGrid: PaperGridType;
  defaultGridStepMm: number;
  defaultMargins: [number, number, number, number]; // top, right, bottom, left
  note?: string;
}

export interface PaperConfig {
  preset: PaperPresetId;
  widthMm: number;
  heightMm: number;
  orientation: PaperOrientation;
  align: PaperAlign;
  margins: [number, number, number, number]; // top, right, bottom, left
  gridType: PaperGridType;
  gridStepMm: number;
  snapToGrid: boolean;
  skipRows: number; // 0 = every cell row, 1 = every other row
  gridOffsetX: number;
  gridOffsetY: number;
}

export interface PenOffset {
  x: number; // mm relative to hotend nozzle (+X right)
  y: number; // mm relative to hotend nozzle (+Y back)
  z: number; // mm relative to nozzle tip (+Z pen extends lower than nozzle, subtracted from Z target if needed)
}

export interface PrinterProfile {
  id: string;
  name: string;
  manufacturer: string;
  kind: 'bambu' | 'fdm' | 'cnc_plotter';
  bedWidthMm: number;
  bedHeightMm: number;
  safeMinX: number;
  safeMinY: number;
  safeMaxX: number;
  safeMaxY: number;
  penOffset: PenOffset;
  toolheadRadiusMm: number; // clearance radius around pen tip for magnet collisions
  zUpMm: number;
  zHopMm: number;
  zDownMm: number;
  zPauseMm: number;
  drawFeedMmMin: number;
  travelFeedMmMin: number;
  zFeedMmMin: number;
  accelMmS2: number;
  travelAccelMmS2: number;
  cornerSpeedMmS: number; // effective junction deviation / cornering speed
  penDwellMs: number;
  homingTimeSec: number;
  pauseOverheadSec: number;
  pauseCommand: string;
  pauseParkX: number;
  pauseParkY: number;
  startGcode: string[];
  endGcode: string[];
  supportsBambuM400: boolean;
  description: string;
}

export interface PenTool {
  id: string;
  name: string;
  color: string;
  widthMm: number;
  visible: boolean;
  pauseBefore: boolean;
  order: number;
}

export type FontStyleId = 'school' | 'student' | 'calligraphic' | 'compact';

export interface FontStyle {
  name: FontStyleId;
  label: string;
  slantDeg: number;
  xScale: number;
  yScale: number;
  letterGap: number;
  wordSpace: number;
  lineSpacing: number;
  jitterAmp: number;
  waveAmp: number;
  connectTightness: number;
}

export interface GlyphDef {
  width: number;
  strokes: Stroke2D[];
  entryType: 'mid' | 'low' | 'top' | 'none';
  exitType: 'low' | 'mid' | 'upper' | 'none';
  altExitUpper?: Point2D;
}

export type PngMode =
  | 'contours'
  | 'quantized_hatch'
  | 'cross_hatch'
  | 'halftone_lines'
  | 'stipple';

export interface PngSettings {
  mode: PngMode;
  numColors: number; // 1..8
  threshold: number; // 0..255
  edgeSensitivity: number; // 10..150
  hatchSpacingMm: number; // 0.5..4.0
  hatchAngleDeg: number; // 0..180
  invert: boolean;
  includeContoursWithHatch: boolean;
  simplifyTolMm: number;
  maxWidthMm: number;
  stippleSpacingMm: number;
  resolutionPx: number; // working width 120..420
}

export interface VectorLayer {
  id: string;
  name: string;
  color: string;
  penId: string;
  strokes: Stroke2D[]; // local coordinates in mm (origin bottom-left of object)
  visible: boolean;
}

export interface BasePlotObject {
  id: string;
  name: string;
  type: 'text' | 'svg' | 'pdf' | 'png';
  visible: boolean;
  penId: string;
  offsetX: number; // shift relative to paper usable area (mm)
  offsetY: number;
  scale: number;
  rotationDeg: number;
}

export interface TextPlotObject extends BasePlotObject {
  type: 'text';
  text: string;
  enableMarkdown: boolean;
  fontStyle: FontStyleId;
  xHeightMm: number;
  variation: number;
  seed: number;
  customFontName?: string;
  customGlyphs?: Record<string, GlyphDef>;
}

export interface SvgPlotObject extends BasePlotObject {
  type: 'svg';
  rawSvg: string;
  naturalWidthMm: number;
  naturalHeightMm: number;
  layers: VectorLayer[];
  splitByColor: boolean;
}

export interface PdfPageData {
  pageNumber: number;
  dataUrl: string; // rendered preview / source for PNG vectorizer
  widthMm: number;
  heightMm: number;
  rawText?: string;
  vectorStrokes?: VectorLayer[];
}

export interface PdfPlotObject extends BasePlotObject {
  type: 'pdf';
  fileName: string;
  pages: PdfPageData[];
  selectedPages: number[]; // 1-based page numbers
  importMode: 'png_trace' | 'vector_and_text';
  pngSettings: PngSettings;
}

export interface PngPlotObject extends BasePlotObject {
  type: 'png';
  fileName: string;
  dataUrl: string;
  naturalWidth: number;
  naturalHeight: number;
  settings: PngSettings;
  layers: VectorLayer[];
}

export type PlotObject = TextPlotObject | SvgPlotObject | PdfPlotObject | PngPlotObject;

export interface Magnet {
  id: string;
  label: string;
  x: number; // bed coordinates (mm)
  y: number;
  shape: 'round' | 'rect';
  diameterMm: number; // or width for rect
  heightMm: number; // for rect
  thicknessMm: number;
  autoPlaced: boolean;
  collides?: boolean;
  minClearanceMm?: number;
}

export interface CalibrationPoint {
  id: 'BL' | 'BR' | 'TR' | 'TL';
  label: string;
  bedX: number;
  bedY: number;
  recorded: boolean;
}

export interface CalibrationState {
  enabled: boolean;
  mode: 'four_corner' | 'single_origin';
  points: CalibrationPoint[];
  originShiftX: number;
  originShiftY: number;
  originRotationDeg: number;
  activeCorner: 'BL' | 'BR' | 'TR' | 'TL';
  liveJogEnabled: boolean;
  jogStepMm: number;
  virtualX: number;
  virtualY: number;
  virtualZ: number;
}

export interface ColoredStroke {
  id: string;
  penId: string;
  color: string;
  widthMm: number;
  objectId: string;
  points: Stroke2D; // bed coordinates (mm) AFTER calibration & clamping
}

export interface PageSlice {
  pageNumber: number;
  paperW: number;
  paperH: number;
  orientation: 'portrait' | 'landscape';
  bedOffsetX: number;
  bedOffsetY: number;
  margins: [number, number, number, number];
  strokes: ColoredStroke[];
  lineCount: number;
  estimatedSec: number;
  drawDistanceMm: number;
  travelDistanceMm: number;
}

export interface TimeBreakdown {
  homingSec: number;
  drawingSec: number;
  travelSec: number;
  zLiftSec: number;
  dwellSec: number;
  colorPauseSec: number;
  pagePauseSec: number;
  totalSec: number;
}

export interface MotionSegment {
  index: number;
  pageNumber: number;
  kind: 'draw' | 'travel' | 'lift' | 'lower' | 'pause_color' | 'pause_page';
  penId: string;
  color: string;
  widthMm: number;
  from: [number, number, number]; // bed x, y, z
  to: [number, number, number];
  feedMmMin: number;
  distanceMm: number;
  durationSec: number;
  elapsedStartSec: number;
  elapsedEndSec: number;
  label?: string;
}

export interface PenStats {
  penId: string;
  name: string;
  color: string;
  strokes: number;
  drawDistanceMm: number;
  estimatedSec: number;
}

export interface SliceResult {
  pages: PageSlice[];
  gcode: string;
  perPageGcodes: { pageNumber: number; fileName: string; gcode: string }[];
  suggestedFileName: string;
  time: TimeBreakdown;
  penStats: PenStats[];
  totalStrokes: number;
  totalPenLifts: number;
  totalPauses: number;
  totalDrawMm: number;
  totalTravelMm: number;
  timeline: MotionSegment[];
  warnings: string[];
  slicedAt: number;
}

export interface GcodeInspectResult {
  sizeKb: number;
  lines: number;
  pauses: number;
  hasHeating: boolean;
  heatingLines: string[];
  zMin: number | null;
  zMax: number | null;
}

export interface SavedProject {
  id: string;
  name: string;
  updatedAt: number;
  paper: PaperConfig;
  printerId: string;
  pens: PenTool[];
  objects: PlotObject[];
  magnets: Magnet[];
  calibration: CalibrationState;
  previewSummary?: {
    pages: number;
    strokes: number;
    timeSec: number;
  };
}

export interface PrinterStatus {
  connected: boolean;
  serial?: string;
  state: string;
  percent: number;
  nozzleTemp: number | null;
  nozzleTarget: number;
  bedTemp: number | null;
  bedTarget: number;
  jobName: string;
}

export type PreviewColorScheme = 'pen_color' | 'move_type' | 'speed';

export interface PreviewVisibility {
  travel: boolean;
  zLifts: boolean;
  pauses: boolean;
  magnets: boolean;
  grid: boolean;
  hotendOffset: boolean;
  paperMargins: boolean;
}
