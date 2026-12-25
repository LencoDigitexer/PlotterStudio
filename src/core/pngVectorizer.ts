import type { PngSettings, Point2D, Stroke2D, VectorLayer } from './types';

function rgbToHex(r: number, g: number, b: number): string {
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не удалось декодировать изображение.'));
    img.src = dataUrl;
  });
}

function simplifyPolyline(pts: Stroke2D, tolMm: number): Stroke2D {
  if (pts.length <= 2 || tolMm <= 0) return pts;
  const out: Stroke2D = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const prev = out[out.length - 1];
    if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) >= tolMm) out.push(p);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/**
 * Generates hatch segments inside a binary mask (width x height) at angleDeg.
 */
function buildHatchStrokes(
  mask: Uint8Array,
  w: number,
  h: number,
  scaleMm: number,
  angleDeg: number,
  spacingMm: number,
  simplifyTol: number,
): Stroke2D[] {
  const strokes: Stroke2D[] = [];
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const stepPx = Math.max(1.2, spacingMm / Math.max(0.01, scaleMm));
  const cx = w / 2;
  const cy = h / 2;
  const diag = Math.hypot(w, h) / 2;
  const natH = h * scaleMm;

  for (let v = -diag; v <= diag; v += stepPx) {
    let cur: Stroke2D = [];
    for (let u = -diag; u <= diag; u += 1.0) {
      const x = Math.round(cx + u * cos - v * sin);
      const y = Math.round(cy + u * sin + v * cos);
      const hit = x >= 0 && x < w && y >= 0 && y < h && mask[y * w + x] === 1;
      if (hit) {
        cur.push([x * scaleMm, natH - y * scaleMm]);
      } else if (cur.length >= 2) {
        strokes.push(simplifyPolyline(cur, simplifyTol));
        cur = [];
      } else {
        cur = [];
      }
    }
    if (cur.length >= 2) strokes.push(simplifyPolyline(cur, simplifyTol));
  }
  return strokes;
}

/**
 * Extracts contours via Sobel gradient magnitude + greedy 8-neighbor tracing.
 */
function extractContours(
  gray: Float32Array,
  w: number,
  h: number,
  scaleMm: number,
  sensitivity: number,
  simplifyTol: number,
): Stroke2D[] {
  const edge = new Uint8Array(w * h);
  const thresh = Math.max(15, 190 - sensitivity);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx =
        -gray[i - w - 1] + gray[i - w + 1] -
        2 * gray[i - 1] + 2 * gray[i + 1] -
        gray[i + w - 1] + gray[i + w + 1];
      const gy =
        -gray[i - w - 1] - 2 * gray[i - w] - gray[i - w + 1] +
        gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1];
      const mag = Math.hypot(gx, gy);
      if (mag > thresh) edge[i] = 1;
    }
  }
  return traceBinaryMask(edge, w, h, scaleMm, simplifyTol);
}

function traceBinaryMask(
  mask: Uint8Array,
  w: number,
  h: number,
  scaleMm: number,
  simplifyTol: number,
): Stroke2D[] {
  const visited = new Uint8Array(w * h);
  const strokes: Stroke2D[] = [];
  const natH = h * scaleMm;
  const dirs = [
    [1, 0], [1, 1], [0, 1], [-1, 1],
    [-1, 0], [-1, -1], [0, -1], [1, -1],
  ];

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const start = y * w + x;
      if (!mask[start] || visited[start]) continue;
      const chain: Stroke2D = [];
      let cx = x;
      let cy = y;
      let steps = 0;
      while (steps < 2500) {
        const idx = cy * w + cx;
        visited[idx] = 1;
        chain.push([cx * scaleMm, natH - cy * scaleMm]);
        let found = false;
        for (const [dx, dy] of dirs) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const ni = ny * w + nx;
          if (mask[ni] && !visited[ni]) {
            cx = nx;
            cy = ny;
            found = true;
            break;
          }
        }
        if (!found) break;
        steps++;
      }
      if (chain.length >= 4) {
        strokes.push(simplifyPolyline(chain, simplifyTol));
      }
    }
  }
  return strokes;
}

function extractMaskBoundary(mask: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      if (!mask[i - 1] || !mask[i + 1] || !mask[i - w] || !mask[i + w]) {
        out[i] = 1;
      }
    }
  }
  return out;
}

function quantizeColorsKMeans(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  k: number,
  invert: boolean,
): { palette: Array<[number, number, number]>; labels: Int16Array } {
  const pixels: Array<[number, number, number]> = [];
  const step = Math.max(1, Math.floor((w * h) / 4000));
  for (let i = 0; i < w * h; i += step) {
    const o = i * 4;
    if (data[o + 3] < 40) continue;
    const r = invert ? 255 - data[o] : data[o];
    const g = invert ? 255 - data[o + 1] : data[o + 1];
    const b = invert ? 255 - data[o + 2] : data[o + 2];
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    if (luma > 240) continue; // skip near-white paper background
    pixels.push([r, g, b]);
  }

  if (pixels.length === 0) {
    return { palette: [[30, 41, 59]], labels: new Int16Array(w * h).fill(-1) };
  }

  // Deterministic K-means++ style spread initialization
  const centers: Array<[number, number, number]> = [pixels[0]];
  while (centers.length < Math.min(k, pixels.length)) {
    let bestPx = pixels[0];
    let bestD = -1;
    for (let i = 0; i < pixels.length; i += 2) {
      const p = pixels[i];
      let minD = Infinity;
      for (const c of centers) {
        const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2;
        if (d < minD) minD = d;
      }
      if (minD > bestD) {
        bestD = minD;
        bestPx = p;
      }
    }
    centers.push([...bestPx]);
  }

  for (let iter = 0; iter < 6; iter++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (const p of pixels) {
      let best = 0;
      let bd = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d = (p[0] - centers[c][0]) ** 2 + (p[1] - centers[c][1]) ** 2 + (p[2] - centers[c][2]) ** 2;
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      sums[best][0] += p[0];
      sums[best][1] += p[1];
      sums[best][2] += p[2];
      sums[best][3] += 1;
    }
    for (let c = 0; c < centers.length; c++) {
      if (sums[c][3] > 0) {
        centers[c] = [sums[c][0] / sums[c][3], sums[c][1] / sums[c][3], sums[c][2] / sums[c][3]];
      }
    }
  }

  // Assign every image pixel
  const labels = new Int16Array(w * h).fill(-1);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    if (data[o + 3] < 40) continue;
    const r = invert ? 255 - data[o] : data[o];
    const g = invert ? 255 - data[o + 1] : data[o + 1];
    const b = invert ? 255 - data[o + 2] : data[o + 2];
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    if (luma > 236) continue;
    let best = 0;
    let bd = Infinity;
    for (let c = 0; c < centers.length; c++) {
      const d = (r - centers[c][0]) ** 2 + (g - centers[c][1]) ** 2 + (b - centers[c][2]) ** 2;
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    labels[i] = best;
  }

  return { palette: centers, labels };
}

export async function vectorizePngToLayers(
  dataUrl: string,
  settings: PngSettings,
): Promise<{ layers: VectorLayer[]; naturalWidthMm: number; naturalHeightMm: number }> {
  const img = await loadImage(dataUrl);
  const workW = Math.max(80, Math.min(380, Math.round(settings.resolutionPx || 200)));
  const workH = Math.max(40, Math.round((workW * img.height) / Math.max(1, img.width)));

  const canvas = document.createElement('canvas');
  canvas.width = workW;
  canvas.height = workH;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, workW, workH);
  ctx.drawImage(img, 0, 0, workW, workH);
  const imgData = ctx.getImageData(0, 0, workW, workH).data;

  const scaleMm = settings.maxWidthMm / workW;
  const natW = settings.maxWidthMm;
  const natH = workH * scaleMm;

  const gray = new Float32Array(workW * workH);
  for (let i = 0; i < workW * workH; i++) {
    const o = i * 4;
    const g = 0.299 * imgData[o] + 0.587 * imgData[o + 1] + 0.114 * imgData[o + 2];
    gray[i] = settings.invert ? 255 - g : g;
  }

  const layers: VectorLayer[] = [];

  if (settings.mode === 'contours') {
    const strokes = extractContours(gray, workW, workH, scaleMm, settings.edgeSensitivity, settings.simplifyTolMm);
    layers.push({
      id: `png-contours`,
      name: 'Контуры (PNG)',
      color: '#1e293b',
      penId: '',
      strokes,
      visible: true,
    });
  } else if (settings.mode === 'quantized_hatch') {
    const { palette, labels } = quantizeColorsKMeans(imgData, workW, workH, settings.numColors, settings.invert);
    palette.forEach((rgb, cIdx) => {
      const mask = new Uint8Array(workW * workH);
      let count = 0;
      for (let i = 0; i < labels.length; i++) {
        if (labels[i] === cIdx) {
          mask[i] = 1;
          count++;
        }
      }
      if (count < 8) return;
      const angle = (settings.hatchAngleDeg + cIdx * 35) % 180;
      const strokes = buildHatchStrokes(mask, workW, workH, scaleMm, angle, settings.hatchSpacingMm, settings.simplifyTolMm);
      if (settings.includeContoursWithHatch) {
        const boundary = extractMaskBoundary(mask, workW, workH);
        strokes.push(...traceBinaryMask(boundary, workW, workH, scaleMm, settings.simplifyTolMm));
      }
      if (strokes.length > 0) {
        const hex = rgbToHex(rgb[0], rgb[1], rgb[2]);
        layers.push({
          id: `png-q-${cIdx}`,
          name: `Цвет ${cIdx + 1} (${hex.toUpperCase()})`,
          color: hex,
          penId: '',
          strokes,
          visible: true,
        });
      }
    });
  } else if (settings.mode === 'cross_hatch') {
    const t = settings.threshold;
    const m1 = new Uint8Array(workW * workH);
    const m2 = new Uint8Array(workW * workH);
    const m3 = new Uint8Array(workW * workH);
    for (let i = 0; i < gray.length; i++) {
      if (gray[i] < t) m1[i] = 1;
      if (gray[i] < t * 0.65) m2[i] = 1;
      if (gray[i] < t * 0.35) m3[i] = 1;
    }
    const strokes: Stroke2D[] = [
      ...buildHatchStrokes(m1, workW, workH, scaleMm, settings.hatchAngleDeg, settings.hatchSpacingMm, settings.simplifyTolMm),
      ...buildHatchStrokes(m2, workW, workH, scaleMm, settings.hatchAngleDeg + 60, settings.hatchSpacingMm * 1.15, settings.simplifyTolMm),
      ...buildHatchStrokes(m3, workW, workH, scaleMm, settings.hatchAngleDeg + 120, settings.hatchSpacingMm * 1.25, settings.simplifyTolMm),
    ];
    if (settings.includeContoursWithHatch) {
      strokes.push(...extractContours(gray, workW, workH, scaleMm, settings.edgeSensitivity, settings.simplifyTolMm));
    }
    layers.push({
      id: 'png-cross-hatch',
      name: 'Перекрёстная штриховка',
      color: '#1e293b',
      penId: '',
      strokes,
      visible: true,
    });
  } else if (settings.mode === 'halftone_lines') {
    const rowStep = Math.max(2, settings.hatchSpacingMm / Math.max(0.01, scaleMm));
    const ampMax = (rowStep * scaleMm) * 0.45;
    const strokes: Stroke2D[] = [];
    for (let y = 1; y < workH - 1; y += rowStep) {
      const yi = Math.floor(y);
      const yBase = natH - yi * scaleMm;
      const pts: Stroke2D = [];
      let phase = 0;
      for (let x = 0; x < workW; x++) {
        const darkness = Math.max(0, 1 - gray[yi * workW + x] / 245);
        if (darkness < 0.08) {
          if (pts.length >= 2) strokes.push(simplifyPolyline(pts, settings.simplifyTolMm));
          pts.length = 0;
          continue;
        }
        phase += 0.4 + darkness * 1.8;
        const wy = yBase + Math.sin(phase) * ampMax * darkness;
        pts.push([x * scaleMm, wy]);
      }
      if (pts.length >= 2) strokes.push(simplifyPolyline(pts, settings.simplifyTolMm));
    }
    layers.push({
      id: 'png-halftone',
      name: 'Волновые растровые линии',
      color: '#1e293b',
      penId: '',
      strokes,
      visible: true,
    });
  } else if (settings.mode === 'stipple') {
    const stepPx = Math.max(2.5, settings.stippleSpacingMm / Math.max(0.01, scaleMm));
    const strokes: Stroke2D[] = [];
    for (let y = stepPx / 2; y < workH; y += stepPx) {
      for (let x = stepPx / 2; x < workW; x += stepPx) {
        const idx = Math.floor(y) * workW + Math.floor(x);
        const darkness = 1 - gray[idx] / 255;
        if (darkness > 1 - settings.threshold / 255) {
          const r = Math.min(stepPx * scaleMm * 0.4, Math.max(0.18, darkness * stepPx * scaleMm * 0.36));
          const cx = x * scaleMm;
          const cy = natH - y * scaleMm;
          const ring: Point2D[] = [];
          const segs = 6;
          for (let k = 0; k <= segs; k++) {
            const a = (k / segs) * Math.PI * 2;
            ring.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
          }
          strokes.push(ring);
        }
      }
    }
    layers.push({
      id: 'png-stipple',
      name: 'Точечный стиплинг',
      color: '#1e293b',
      penId: '',
      strokes,
      visible: true,
    });
  }

  return { layers, naturalWidthMm: natW, naturalHeightMm: natH };
}

export function createDefaultPngSettings(): PngSettings {
  return {
    mode: 'quantized_hatch',
    numColors: 3,
    threshold: 160,
    edgeSensitivity: 85,
    hatchSpacingMm: 1.4,
    hatchAngleDeg: 45,
    invert: false,
    includeContoursWithHatch: true,
    simplifyTolMm: 0.35,
    maxWidthMm: 100,
    stippleSpacingMm: 2.2,
    resolutionPx: 180,
  };
}
