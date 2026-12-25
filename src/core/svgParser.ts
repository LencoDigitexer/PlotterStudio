import type { Point2D, Stroke2D, VectorLayer } from './types';

function normalizeColor(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s || s === 'none' || s === 'transparent') return null;
  if (s.startsWith('#')) {
    if (s.length === 4) {
      return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
    }
    if (s.length >= 7) return s.slice(0, 7);
  }
  const rgbMatch = s.match(/rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/);
  if (rgbMatch) {
    const hex = (n: string) => Math.min(255, Math.max(0, parseInt(n, 10))).toString(16).padStart(2, '0');
    return `#${hex(rgbMatch[1])}${hex(rgbMatch[2])}${hex(rgbMatch[3])}`;
  }
  const named: Record<string, string> = {
    black: '#1e293b',
    white: '#e2e8f0',
    red: '#dc2626',
    blue: '#2563eb',
    green: '#16a34a',
    orange: '#ea580c',
    purple: '#7c3aed',
    violet: '#7c3aed',
    yellow: '#ca8a04',
    cyan: '#0891b2',
    magenta: '#db2777',
    pink: '#ec4899',
    brown: '#92400e',
    gray: '#64748b',
    grey: '#64748b',
    navy: '#1e3a8a',
    teal: '#0d9488',
  };
  return named[s] ?? '#1e293b';
}

function parseStyleProp(styleStr: string | null, prop: string): string | null {
  if (!styleStr) return null;
  const parts = styleStr.split(';');
  for (const part of parts) {
    const [k, v] = part.split(':');
    if (k && v && k.trim().toLowerCase() === prop.toLowerCase()) {
      return v.trim();
    }
  }
  return null;
}

type Affine2D = [number, number, number, number, number, number]; // a, b, c, d, e, f

function mulMat(m1: Affine2D, m2: Affine2D): Affine2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMat(m: Affine2D, x: number, y: number): Point2D {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function parseTransform(attr: string | null): Affine2D {
  let mat: Affine2D = [1, 0, 0, 1, 0, 0];
  if (!attr) return mat;
  const re = /(translate|scale|rotate|matrix)\s*\(([^)]+)\)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attr)) !== null) {
    const fn = m[1].toLowerCase();
    const nums = m[2].split(/[\s,]+/).filter(Boolean).map(parseFloat);
    if (fn === 'translate') {
      mat = mulMat(mat, [1, 0, 0, 1, nums[0] || 0, nums[1] || 0]);
    } else if (fn === 'scale') {
      const sx = nums[0] ?? 1;
      const sy = nums[1] ?? sx;
      mat = mulMat(mat, [sx, 0, 0, sy, 0, 0]);
    } else if (fn === 'rotate') {
      const rad = ((nums[0] || 0) * Math.PI) / 180;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      if (nums.length >= 3) {
        const cx = nums[1];
        const cy = nums[2];
        mat = mulMat(mat, [1, 0, 0, 1, cx, cy]);
        mat = mulMat(mat, [c, s, -s, c, 0, 0]);
        mat = mulMat(mat, [1, 0, 0, 1, -cx, -cy]);
      } else {
        mat = mulMat(mat, [c, s, -s, c, 0, 0]);
      }
    } else if (fn === 'matrix' && nums.length >= 6) {
      mat = mulMat(mat, [nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]]);
    }
  }
  return mat;
}

/**
 * Samples SVG geometry elements using a hidden offscreen DOM SVG node so
 * arcs, cubic/quadratic Beziers, and complex path commands are accurate.
 */
function sampleSvgElement(el: Element, svgRoot: SVGSVGElement, mat: Affine2D, targetH: number): Stroke2D[] {
  const tag = el.tagName.toLowerCase();
  const strokes: Stroke2D[] = [];
  const toMm = (pt: Point2D): Point2D => {
    const t = applyMat(mat, pt[0], pt[1]);
    return [t[0], targetH - t[1]]; // flip Y to bed coordinates (bottom-left origin)
  };

  if (tag === 'line') {
    const x1 = parseFloat(el.getAttribute('x1') || '0');
    const y1 = parseFloat(el.getAttribute('y1') || '0');
    const x2 = parseFloat(el.getAttribute('x2') || '0');
    const y2 = parseFloat(el.getAttribute('y2') || '0');
    strokes.push([toMm([x1, y1]), toMm([x2, y2])]);
  } else if (tag === 'polyline' || tag === 'polygon') {
    const raw = (el.getAttribute('points') || '').trim();
    const nums = raw.split(/[\s,]+/).filter(Boolean).map(parseFloat);
    const pts: Stroke2D = [];
    for (let i = 0; i + 1 < nums.length; i += 2) {
      pts.push(toMm([nums[i], nums[i + 1]]));
    }
    if (tag === 'polygon' && pts.length > 2) pts.push([...pts[0]]);
    if (pts.length >= 2) strokes.push(pts);
  } else if (tag === 'rect') {
    const x = parseFloat(el.getAttribute('x') || '0');
    const y = parseFloat(el.getAttribute('y') || '0');
    const w = parseFloat(el.getAttribute('width') || '0');
    const h = parseFloat(el.getAttribute('height') || '0');
    if (w > 0 && h > 0) {
      strokes.push([
        toMm([x, y]),
        toMm([x + w, y]),
        toMm([x + w, y + h]),
        toMm([x, y + h]),
        toMm([x, y]),
      ]);
    }
  } else if (tag === 'circle') {
    const cx = parseFloat(el.getAttribute('cx') || '0');
    const cy = parseFloat(el.getAttribute('cy') || '0');
    const r = parseFloat(el.getAttribute('r') || '0');
    if (r > 0) {
      const segs = Math.max(20, Math.min(72, Math.ceil(r * 1.4)));
      const pts: Stroke2D = [];
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        pts.push(toMm([cx + Math.cos(a) * r, cy + Math.sin(a) * r]));
      }
      strokes.push(pts);
    }
  } else if (tag === 'ellipse') {
    const cx = parseFloat(el.getAttribute('cx') || '0');
    const cy = parseFloat(el.getAttribute('cy') || '0');
    const rx = parseFloat(el.getAttribute('rx') || '0');
    const ry = parseFloat(el.getAttribute('ry') || '0');
    if (rx > 0 && ry > 0) {
      const segs = Math.max(24, Math.min(80, Math.ceil(Math.max(rx, ry) * 1.5)));
      const pts: Stroke2D = [];
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        pts.push(toMm([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]));
      }
      strokes.push(pts);
    }
  } else if (tag === 'path') {
    const d = el.getAttribute('d') || '';
    if (!d.trim()) return [];
    // Split compound subpaths on moveto (M/m) safely by leveraging SVGGeometryElement
    const subpaths = splitSvgPathSubpaths(d);
    for (const sub of subpaths) {
      const tempPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      tempPath.setAttribute('d', sub);
      svgRoot.appendChild(tempPath);
      try {
        const len = tempPath.getTotalLength();
        if (len > 0.05) {
          const steps = Math.max(2, Math.min(360, Math.ceil(len / 0.8)));
          const pts: Stroke2D = [];
          for (let i = 0; i <= steps; i++) {
            const p = tempPath.getPointAtLength((len * i) / steps);
            pts.push(toMm([p.x, p.y]));
          }
          if (pts.length >= 2) strokes.push(pts);
        }
      } catch {
        // Ignore malformed subpath
      } finally {
        svgRoot.removeChild(tempPath);
      }
    }
  }

  return strokes;
}

function splitSvgPathSubpaths(d: string): string[] {
  // For absolute M subpaths split cleanly; relative m stays with previous subpath
  const parts = d.split(/(?=[M])/);
  const out = parts.map((p) => p.trim()).filter((p) => p.length > 1);
  return out.length ? out : [d];
}

export interface ParsedSvgResult {
  naturalWidthMm: number;
  naturalHeightMm: number;
  layers: VectorLayer[];
  detectedColors: string[];
}

export function parseSvgToColorLayers(
  rawSvg: string,
  targetMaxWidthMm = 110,
  splitByColor = true,
): ParsedSvgResult {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawSvg, 'image/svg+xml');
  const svgEl = doc.querySelector('svg');
  if (!svgEl) {
    throw new Error('Не найден корневой тег <svg>.');
  }

  let vbX = 0, vbY = 0, vbW = 100, vbH = 100;
  const vb = svgEl.getAttribute('viewBox');
  if (vb) {
    const nums = vb.split(/[\s,]+/).filter(Boolean).map(parseFloat);
    if (nums.length === 4 && nums[2] > 0 && nums[3] > 0) {
      [vbX, vbY, vbW, vbH] = nums;
    }
  } else {
    const w = parseFloat(svgEl.getAttribute('width') || '100');
    const h = parseFloat(svgEl.getAttribute('height') || '100');
    if (w > 0 && h > 0) {
      vbW = w;
      vbH = h;
    }
  }

  const scaleToMm = targetMaxWidthMm / Math.max(1, vbW);
  const natW = Math.round(vbW * scaleToMm * 10) / 10;
  const natH = Math.round(vbH * scaleToMm * 10) / 10;

  // Create hidden live SVG node for accurate path length sampling
  const tempHost = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  tempHost.setAttribute('width', '0');
  tempHost.setAttribute('height', '0');
  tempHost.style.position = 'fixed';
  tempHost.style.left = '-9999px';
  tempHost.style.top = '-9999px';
  document.body.appendChild(tempHost);

  const buckets = new Map<string, Stroke2D[]>();
  const addStroke = (color: string, list: Stroke2D[]) => {
    if (!list.length) return;
    const key = splitByColor ? color : '#1e293b';
    const arr = buckets.get(key);
    if (arr) arr.push(...list);
    else buckets.set(key, [...list]);
  };

  const baseMat: Affine2D = [scaleToMm, 0, 0, scaleToMm, -vbX * scaleToMm, -vbY * scaleToMm];

  const walk = (node: Element, curMat: Affine2D, inheritedStroke: string | null, inheritedFill: string | null) => {
    const tag = node.tagName.toLowerCase();
    if (tag === 'defs' || tag === 'clippath' || tag === 'mask' || tag === 'metadata' || tag === 'title' || tag === 'desc') {
      return;
    }
    const localMat = mulMat(curMat, parseTransform(node.getAttribute('transform')));
    const style = node.getAttribute('style');
    const stAttr = parseStyleProp(style, 'stroke') ?? node.getAttribute('stroke');
    const fiAttr = parseStyleProp(style, 'fill') ?? node.getAttribute('fill');

    const strokeCol = stAttr !== null ? normalizeColor(stAttr) : inheritedStroke;
    const fillCol = fiAttr !== null ? normalizeColor(fiAttr) : inheritedFill;

    if (['path', 'line', 'polyline', 'polygon', 'rect', 'circle', 'ellipse'].includes(tag)) {
      const effectiveColor = strokeCol ?? fillCol ?? '#1e293b';
      const sampled = sampleSvgElement(node, tempHost, localMat, natH);
      addStroke(effectiveColor, sampled);
      return;
    }

    for (const child of Array.from(node.children)) {
      walk(child, localMat, strokeCol, fillCol);
    }
  };

  try {
    walk(svgEl, baseMat, null, null);
  } finally {
    document.body.removeChild(tempHost);
  }

  const layers: VectorLayer[] = [];
  let idx = 1;
  for (const [color, strokes] of buckets.entries()) {
    layers.push({
      id: `svg-layer-${idx}-${color.replace('#', '')}`,
      name: `Слой ${idx} (${color.toUpperCase()})`,
      color,
      penId: '', // caller binds to matching/created PenTool
      strokes,
      visible: true,
    });
    idx++;
  }

  return {
    naturalWidthMm: natW,
    naturalHeightMm: natH,
    layers,
    detectedColors: layers.map((l) => l.color),
  };
}

export const SAMPLE_MULTICOLOR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 140">
  <rect x="8" y="8" width="184" height="124" rx="6" fill="none" stroke="#1e293b" stroke-width="2"/>
  <circle cx="62" cy="68" r="34" fill="none" stroke="#2563eb" stroke-width="2"/>
  <circle cx="62" cy="68" r="18" fill="none" stroke="#2563eb" stroke-width="1.5"/>
  <path d="M 110 100 L 145 34 L 180 100 Z" fill="none" stroke="#dc2626" stroke-width="2"/>
  <path d="M 122 86 Q 145 52 168 86" fill="none" stroke="#dc2626" stroke-width="1.5"/>
  <path d="M 24 114 C 55 96, 85 128, 118 110 C 145 96, 165 122, 184 108" fill="none" stroke="#00ae42" stroke-width="2"/>
</svg>`;
