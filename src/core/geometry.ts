import type {
  CalibrationPoint,
  CalibrationState,
  ColoredStroke,
  Magnet,
  Point2D,
  PrinterProfile,
  Stroke2D,
} from './types';

// ================= 4-CORNER HOMOGRAPHY TRANSFORM =================
export type Mat3 = [
  number, number, number,
  number, number, number,
  number, number, number,
];

function solveLinear8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-10) return null;
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const div = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j <= n; j++) M[r][j] -= factor * M[col][j];
    }
  }
  return M.map((row) => row[n]);
}

/**
 * Computes projective homography mapping nominal paper rectangle corners
 * (BL, BR, TR, TL) in bed space to calibrated physical corner points.
 */
export function computeHomography(src: Point2D[], dst: Point2D[]): Mat3 | null {
  if (src.length !== 4 || dst.length !== 4) return null;
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solveLinear8(A, b);
  if (!h) return null;
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

export function applyHomography(H: Mat3, p: Point2D): Point2D {
  const [x, y] = p;
  const w = H[6] * x + H[7] * y + H[8];
  if (Math.abs(w) < 1e-9) return p;
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

export function createCalibrationTransform(
  calibration: CalibrationState,
  paperRect: { x: number; y: number; w: number; h: number },
): (p: Point2D) => Point2D {
  if (!calibration.enabled) return (p) => p;

  if (calibration.mode === 'single_origin') {
    const rad = (calibration.originRotationDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const ox = paperRect.x;
    const oy = paperRect.y;
    return ([x, y]) => {
      const dx = x - ox;
      const dy = y - oy;
      return [
        ox + dx * cos - dy * sin + calibration.originShiftX,
        oy + dx * sin + dy * cos + calibration.originShiftY,
      ];
    };
  }

  const find = (id: CalibrationPoint['id']) => calibration.points.find((pt) => pt.id === id);
  const bl = find('BL');
  const br = find('BR');
  const tr = find('TR');
  const tl = find('TL');
  if (!bl || !br || !tr || !tl || ![bl, br, tr, tl].every((p) => p.recorded)) {
    return (p) => p;
  }

  const src: Point2D[] = [
    [paperRect.x, paperRect.y],
    [paperRect.x + paperRect.w, paperRect.y],
    [paperRect.x + paperRect.w, paperRect.y + paperRect.h],
    [paperRect.x, paperRect.y + paperRect.h],
  ];
  const dst: Point2D[] = [
    [bl.bedX, bl.bedY],
    [br.bedX, br.bedY],
    [tr.bedX, tr.bedY],
    [tl.bedX, tl.bedY],
  ];
  const H = computeHomography(src, dst);
  if (!H) return (p) => p;
  return (p) => applyHomography(H, p);
}

export function describeCalibration(
  calibration: CalibrationState,
  paperRect: { x: number; y: number; w: number; h: number },
): { skewDeg: number; shiftX: number; shiftY: number; scaleX: number; scaleY: number; ready: boolean } {
  if (calibration.mode === 'single_origin') {
    return {
      skewDeg: calibration.originRotationDeg,
      shiftX: calibration.originShiftX,
      shiftY: calibration.originShiftY,
      scaleX: 1,
      scaleY: 1,
      ready: true,
    };
  }
  const byId = Object.fromEntries(calibration.points.map((p) => [p.id, p])) as Record<
    CalibrationPoint['id'],
    CalibrationPoint
  >;
  const ready = ['BL', 'BR', 'TR', 'TL'].every((k) => byId[k as CalibrationPoint['id']]?.recorded);
  if (!ready) {
    return { skewDeg: 0, shiftX: 0, shiftY: 0, scaleX: 1, scaleY: 1, ready: false };
  }
  const dxBot = byId.BR.bedX - byId.BL.bedX;
  const dyBot = byId.BR.bedY - byId.BL.bedY;
  const dxLeft = byId.TL.bedX - byId.BL.bedX;
  const dyLeft = byId.TL.bedY - byId.BL.bedY;
  const skewDeg = (Math.atan2(dyBot, dxBot) * 180) / Math.PI;
  const wMeasured = Math.hypot(dxBot, dyBot);
  const hMeasured = Math.hypot(dxLeft, dyLeft);
  return {
    skewDeg,
    shiftX: byId.BL.bedX - paperRect.x,
    shiftY: byId.BL.bedY - paperRect.y,
    scaleX: paperRect.w > 0 ? wMeasured / paperRect.w : 1,
    scaleY: paperRect.h > 0 ? hMeasured / paperRect.h : 1,
    ready: true,
  };
}

// ================= STROKE OPTIMIZATION (TOP-TO-BOTTOM + NEAREST NEIGHBOR) =================
export function optimizeStrokeOrder(
  strokes: ColoredStroke[],
  options?: { startPoint?: Point2D; topToBottom?: boolean },
): ColoredStroke[] {
  if (strokes.length <= 2) return strokes;
  const startPoint: Point2D = options?.startPoint ?? [0, 999];
  const topToBottom = options?.topToBottom ?? true;

  // Group strictly by penId so multi-color pen swaps stay grouped
  const byPen = new Map<string, ColoredStroke[]>();
  for (const s of strokes) {
    const arr = byPen.get(s.penId);
    if (arr) arr.push(s);
    else byPen.set(s.penId, [s]);
  }
  const result: ColoredStroke[] = [];
  let cur: Point2D = startPoint;

  const avgY = (s: ColoredStroke) => {
    let sum = 0;
    for (const p of s.points) sum += p[1];
    return sum / Math.max(1, s.points.length);
  };

  for (const group of byPen.values()) {
    const remaining = [...group];

    if (topToBottom) {
      // Group strokes into descending Y bands (~4.5 mm high) so handwriting flows top-to-bottom, left-to-right
      const withY = remaining.map((s) => ({
        s,
        y: avgY(s),
        minX: Math.min(...s.points.map((p) => p[0])),
      }));
      withY.sort((a, b) => b.y - a.y || a.minX - b.minX);

      const bandHeight = 4.5;
      const bands: ColoredStroke[][] = [];
      let bandTop = -Infinity;
      for (const item of withY) {
        if (bands.length === 0 || bandTop - item.y > bandHeight) {
          bands.push([item.s]);
          bandTop = item.y;
        } else {
          bands[bands.length - 1].push(item.s);
        }
      }

      for (const band of bands) {
        // Within each horizontal line band, order nearest-neighbor starting from left/current cursor
        const pool = [...band];
        while (pool.length > 0) {
          let bestIdx = 0;
          let bestDist = Infinity;
          let bestRev = false;
          for (let i = 0; i < pool.length; i++) {
            const pts = pool[i].points;
            if (pts.length < 2) continue;
            const pStart = pts[0];
            const pEnd = pts[pts.length - 1];
            const dStart = (pStart[0] - cur[0]) ** 2 + (pStart[1] - cur[1]) ** 2;
            const dEnd = (pEnd[0] - cur[0]) ** 2 + (pEnd[1] - cur[1]) ** 2;
            if (dStart < bestDist) {
              bestDist = dStart;
              bestIdx = i;
              bestRev = false;
            }
            if (dEnd < bestDist) {
              bestDist = dEnd;
              bestIdx = i;
              bestRev = true;
            }
          }
          const picked = pool.splice(bestIdx, 1)[0];
          const pts = bestRev ? [...picked.points].reverse() : picked.points;
          result.push({ ...picked, points: pts });
          if (pts.length) cur = pts[pts.length - 1];
        }
      }
      continue;
    }

    while (remaining.length > 0) {
      let bestIdx = 0;
      let bestDist = Infinity;
      let bestRev = false;
      for (let i = 0; i < remaining.length; i++) {
        const pts = remaining[i].points;
        if (pts.length < 2) continue;
        const pStart = pts[0];
        const pEnd = pts[pts.length - 1];
        const dStart = (pStart[0] - cur[0]) ** 2 + (pStart[1] - cur[1]) ** 2;
        const dEnd = (pEnd[0] - cur[0]) ** 2 + (pEnd[1] - cur[1]) ** 2;
        if (dStart < bestDist) {
          bestDist = dStart;
          bestIdx = i;
          bestRev = false;
        }
        if (dEnd < bestDist) {
          bestDist = dEnd;
          bestIdx = i;
          bestRev = true;
        }
      }
      const picked = remaining.splice(bestIdx, 1)[0];
      const pts = bestRev ? [...picked.points].reverse() : picked.points;
      result.push({ ...picked, points: pts });
      if (pts.length) cur = pts[pts.length - 1];
    }
  }
  return result;
}

// ================= MAGNET PLACEMENT ASSISTANT & COLLISION CHECK =================
function distPointToMagnet(px: number, py: number, m: Magnet): number {
  if (m.shape === 'rect') {
    const hw = m.diameterMm / 2;
    const hh = m.heightMm / 2;
    const dx = Math.max(Math.abs(px - m.x) - hw, 0);
    const dy = Math.max(Math.abs(py - m.y) - hh, 0);
    return Math.hypot(dx, dy);
  }
  return Math.hypot(px - m.x, py - m.y) - m.diameterMm / 2;
}

export function checkMagnetCollisions(
  magnets: Magnet[],
  strokes: ColoredStroke[],
  printer: PrinterProfile,
): { magnets: Magnet[]; collidingCount: number } {
  const safeClearance = printer.toolheadRadiusMm + 1.5;
  let collidingCount = 0;

  const updated = magnets.map((m) => {
    let minClear = Infinity;
    for (const s of strokes) {
      // Sample every vertex (or every 2nd on huge paths) for snappy checking
      const step = s.points.length > 60 ? 2 : 1;
      for (let i = 0; i < s.points.length; i += step) {
        const [px, py] = s.points[i];
        const d = distPointToMagnet(px, py, m);
        if (d < minClear) minClear = d;
        if (minClear < 0) break;
      }
      if (minClear < 0) break;
    }
    if (!Number.isFinite(minClear)) minClear = 99;
    const collides = minClear < safeClearance;
    if (collides) collidingCount++;
    return {
      ...m,
      collides,
      minClearanceMm: Math.round(minClear * 10) / 10,
    };
  });

  return { magnets: updated, collidingCount };
}

/**
 * Generates candidate positions around the paper perimeter and chooses the
 * safest locations maximizing distance to ink paths and staying on the bed.
 */
export function autoPlaceMagnets(
  count: number,
  shape: 'round' | 'rect',
  diameterMm: number,
  heightMm: number,
  thicknessMm: number,
  paperRect: { x: number; y: number; w: number; h: number },
  printer: PrinterProfile,
  strokes: ColoredStroke[],
): Magnet[] {
  const clampedCount = Math.max(1, Math.min(12, Math.round(count)));
  const rHalf = shape === 'rect' ? Math.max(diameterMm, heightMm) / 2 : diameterMm / 2;
  const edgeOffset = Math.max(1.5, rHalf * 0.3);

  const px0 = Math.max(printer.safeMinX + rHalf, paperRect.x + edgeOffset);
  const px1 = Math.min(printer.safeMaxX - rHalf, paperRect.x + paperRect.w - edgeOffset);
  const py0 = Math.max(printer.safeMinY + rHalf, paperRect.y + edgeOffset);
  const py1 = Math.min(printer.safeMaxY - rHalf, paperRect.y + paperRect.h - edgeOffset);

  // Outer-edge anchors straddling the paper border so toolhead stays completely clear
  const ox0 = Math.max(printer.safeMinX + rHalf, paperRect.x - rHalf * 0.25);
  const ox1 = Math.min(printer.safeMaxX - rHalf, paperRect.x + paperRect.w + rHalf * 0.25);
  const oy0 = Math.max(printer.safeMinY + rHalf, paperRect.y - rHalf * 0.25);
  const oy1 = Math.min(printer.safeMaxY - rHalf, paperRect.y + paperRect.h + rHalf * 0.25);

  // Build rich perimeter anchor candidates
  const candidates: Array<{ x: number; y: number; priority: number }> = [
    { x: ox0, y: oy1, priority: 11 }, // Top-Left outer corner
    { x: ox1, y: oy1, priority: 11 }, // Top-Right outer corner
    { x: ox0, y: oy0, priority: 11 }, // Bottom-Left outer corner
    { x: ox1, y: oy0, priority: 11 }, // Bottom-Right outer corner
    { x: px0, y: py1, priority: 9 }, // Top-Left corner
    { x: px1, y: py1, priority: 9 }, // Top-Right corner
    { x: px0, y: py0, priority: 9 }, // Bottom-Left corner
    { x: px1, y: py0, priority: 9 }, // Bottom-Right corner
    { x: (px0 + px1) / 2, y: oy1, priority: 8 }, // Top-Mid outer
    { x: (px0 + px1) / 2, y: oy0, priority: 8 }, // Bottom-Mid outer
    { x: ox0, y: (py0 + py1) / 2, priority: 8 }, // Left-Mid outer
    { x: ox1, y: (py0 + py1) / 2, priority: 8 }, // Right-Mid outer
    { x: px0 + (px1 - px0) * 0.25, y: oy1, priority: 5 },
    { x: px0 + (px1 - px0) * 0.75, y: oy1, priority: 5 },
    { x: px0 + (px1 - px0) * 0.25, y: oy0, priority: 5 },
    { x: px0 + (px1 - px0) * 0.75, y: oy0, priority: 5 },
    { x: ox0, y: py0 + (py1 - py0) * 0.25, priority: 4 },
    { x: ox0, y: py0 + (py1 - py0) * 0.75, priority: 4 },
    { x: ox1, y: py0 + (py1 - py0) * 0.25, priority: 4 },
    { x: ox1, y: py0 + (py1 - py0) * 0.75, priority: 4 },
  ];

  // Score each candidate by clearance to ink strokes (clamped) + corner preference
  const scored = candidates.map((c) => {
    const temp: Magnet = {
      id: 'tmp', label: '', x: c.x, y: c.y, shape, diameterMm, heightMm, thicknessMm, autoPlaced: true,
    };
    let minD = 40;
    for (const s of strokes) {
      const step = s.points.length > 50 ? 3 : 1;
      for (let i = 0; i < s.points.length; i += step) {
        const d = distPointToMagnet(s.points[i][0], s.points[i][1], temp);
        if (d < minD) minD = d;
      }
    }
    // Check bed containment strictly
    const onBed =
      c.x - rHalf >= 0 &&
      c.x + rHalf <= printer.bedWidthMm &&
      c.y - rHalf >= 0 &&
      c.y + rHalf <= printer.bedHeightMm;
    return {
      ...c,
      clearance: minD,
      score: (onBed ? 0 : -1000) + Math.min(25, minD) * 2.2 + c.priority * 0.8,
    };
  });

  const chosen: Array<{ x: number; y: number; clearance: number }> = [];
  const pool = [...scored];

  while (chosen.length < clampedCount && pool.length > 0) {
    let bestIdx = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i];
      // Encourage spatial spread between chosen magnets
      let minPeer = 100;
      for (const p of chosen) {
        minPeer = Math.min(minPeer, Math.hypot(c.x - p.x, c.y - p.y));
      }
      const spreadBonus = chosen.length === 0 ? 0 : Math.min(45, minPeer * 0.45);
      const total = c.score + spreadBonus;
      if (total > bestScore) {
        bestScore = total;
        bestIdx = i;
      }
    }
    const picked = pool.splice(bestIdx, 1)[0];
    chosen.push({ x: Math.round(picked.x * 10) / 10, y: Math.round(picked.y * 10) / 10, clearance: picked.clearance });
  }

  const magnets: Magnet[] = chosen.map((c, idx) => ({
    id: `mag-${Date.now()}-${idx}`,
    label: `М${idx + 1}`,
    x: c.x,
    y: c.y,
    shape,
    diameterMm,
    heightMm,
    thicknessMm,
    autoPlaced: true,
    collides: c.clearance < printer.toolheadRadiusMm + 1.5,
    minClearanceMm: Math.round(c.clearance * 10) / 10,
  }));

  return checkMagnetCollisions(magnets, strokes, printer).magnets;
}

export function transformObjectStrokes(
  strokes: Stroke2D[],
  naturalW: number,
  naturalH: number,
  targetOriginX: number,
  targetOriginY: number,
  scale: number,
  rotationDeg: number,
): Stroke2D[] {
  const cx = naturalW / 2;
  const cy = naturalH / 2;
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return strokes.map((st) =>
    st.map(([x, y]) => {
      const dx = (x - cx) * scale;
      const dy = (y - cy) * scale;
      return [
        targetOriginX + cx * scale + dx * cos - dy * sin,
        targetOriginY + cy * scale + dx * sin + dy * cos,
      ] as Point2D;
    }),
  );
}
