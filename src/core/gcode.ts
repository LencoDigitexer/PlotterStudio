import { layoutTextObject, resolvePaperGeometry, suggestFilenameFromText } from './cursiveEngine';
import {
  checkMagnetCollisions,
  createCalibrationTransform,
  optimizeStrokeOrder,
  transformObjectStrokes,
} from './geometry';
import type {
  CalibrationState,
  ColoredStroke,
  GcodeInspectResult,
  Magnet,
  MotionSegment,
  PageSlice,
  PaperConfig,
  PenStats,
  PenTool,
  PlotObject,
  PrinterProfile,
  SliceResult,
  TimeBreakdown,
} from './types';

export function formatDurationRu(seconds: number): string {
  const sec = Math.max(0, Math.round(seconds));
  if (sec < 60) return `${sec} сек`;
  const mins = Math.floor(sec / 60);
  const remS = sec % 60;
  if (mins < 60) return remS ? `${mins} мин ${String(remS).padStart(2, '0')} сек` : `${mins} мин`;
  const hours = Math.floor(mins / 60);
  const remM = mins % 60;
  return `${hours} ч ${String(remM).padStart(2, '0')} мин`;
}

/**
 * Trapezoidal velocity profile time calculation (mm, mm/s, mm/s², entry/exit speed).
 */
function trapezoidalMoveSec(distanceMm: number, vMax: number, accel: number, vEntry = 0, vExit = 0): number {
  if (distanceMm <= 1e-5) return 0;
  const v = Math.max(1, vMax);
  const a = Math.max(50, accel);
  const ve = Math.min(v, Math.max(0, vEntry));
  const vx = Math.min(v, Math.max(0, vExit));

  const dAccel = (v * v - ve * ve) / (2 * a);
  const dDecel = (v * v - vx * vx) / (2 * a);

  if (dAccel + dDecel <= distanceMm) {
    const tAccel = (v - ve) / a;
    const tDecel = (v - vx) / a;
    const tCruise = (distanceMm - dAccel - dDecel) / v;
    return tAccel + tCruise + tDecel;
  }

  // Triangular profile (never hits cruise speed)
  const vPeak = Math.sqrt(Math.max(0, a * distanceMm + 0.5 * (ve * ve + vx * vx)));
  return Math.max(0, (vPeak - ve) / a + (vPeak - vx) / a);
}

/**
 * Computes realistic junction corner speed from angle change between consecutive vectors.
 */
function junctionSpeed(
  pPrev: [number, number],
  pCurr: [number, number],
  pNext: [number, number],
  maxCornerMmS: number,
  vMax: number,
): number {
  const ax = pCurr[0] - pPrev[0];
  const ay = pCurr[1] - pPrev[1];
  const bx = pNext[0] - pCurr[0];
  const by = pNext[1] - pCurr[1];
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la < 1e-4 || lb < 1e-4) return 0;
  const cos = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb)));
  // Smooth curves keep full speed; sharp reversals slow down
  if (cos > 0.94) return vMax;
  if (cos < -0.2) return Math.min(vMax, maxCornerMmS * 0.45);
  const factor = Math.sqrt(Math.max(0.05, (cos + 1) / 2));
  return Math.min(vMax, maxCornerMmS + (vMax - maxCornerMmS) * Math.pow(factor, 3));
}

export function buildSliceResult(params: {
  printer: PrinterProfile;
  paper: PaperConfig;
  pens: PenTool[];
  objects: PlotObject[];
  calibration: CalibrationState;
  magnets: Magnet[];
  optimizeOrder?: boolean;
  insertColorPauses?: boolean;
  insertPagePauses?: boolean;
  pauseMode?: 'combined' | 'split';
}): SliceResult {
  const {
    printer,
    paper,
    pens,
    objects,
    calibration,
    magnets,
    optimizeOrder = true,
    insertColorPauses = true,
    insertPagePauses = true,
  } = params;

  const warnings: string[] = [];
  const penMap = new Map(pens.map((p) => [p.id, p]));
  const visiblePens = [...pens].filter((p) => p.visible).sort((a, b) => a.order - b.order);
  const penOrderIndex = new Map(visiblePens.map((p, i) => [p.id, i]));
  const defaultPen = visiblePens[0] ?? pens[0];

  const geom = resolvePaperGeometry(paper, printer);
  const paperRect = {
    x: geom.bedOffsetX,
    y: geom.bedOffsetY,
    w: geom.paperW,
    h: geom.paperH,
  };

  if (geom.paperW > printer.bedWidthMm || geom.paperH > printer.bedHeightMm) {
    warnings.push(
      `Лист ${paper.widthMm}×${paper.heightMm} мм выступает за стол ${printer.bedWidthMm}×${printer.bedHeightMm} мм — активная область ограничена безопасной зоной стола.`,
    );
  }

  const calTransform = createCalibrationTransform(calibration, paperRect);

  // Collect strokes grouped by page number
  const pageBuckets = new Map<number, { strokes: ColoredStroke[]; lineCount: number }>();
  const ensurePage = (num: number) => {
    if (!pageBuckets.has(num)) pageBuckets.set(num, { strokes: [], lineCount: 0 });
    return pageBuckets.get(num)!;
  };

  const clampBed = (p: [number, number]): [number, number] => [
    Math.min(printer.safeMaxX, Math.max(printer.safeMinX, p[0])),
    Math.min(printer.safeMaxY, Math.max(printer.safeMinY, p[1])),
  ];

  let strokeCounter = 0;
  let primaryTextForName = '';

  for (const obj of objects) {
    if (!obj.visible) continue;
    const basePen = penMap.get(obj.penId) ?? defaultPen;
    if (!basePen || !basePen.visible) continue;

    if (obj.type === 'text') {
      if (!primaryTextForName && obj.text.trim()) primaryTextForName = obj.text;
      const tPages = layoutTextObject(obj, paper, printer, basePen.widthMm);
      for (const tp of tPages) {
        const b = ensurePage(tp.pageNumber);
        b.lineCount += tp.lineCount;
        for (const st of tp.strokes) {
          const pts = st.map((pt) => clampBed(calTransform(pt)));
          if (pts.length >= 2) {
            b.strokes.push({
              id: `st-${++strokeCounter}`,
              penId: basePen.id,
              color: basePen.color,
              widthMm: basePen.widthMm,
              objectId: obj.id,
              points: pts,
            });
          }
        }
      }
    } else if (obj.type === 'svg' || obj.type === 'png') {
      const b = ensurePage(1);
      const natW = obj.type === 'svg' ? obj.naturalWidthMm : obj.settings.maxWidthMm;
      const natH =
        obj.type === 'svg'
          ? obj.naturalHeightMm
          : (obj.settings.maxWidthMm * obj.naturalHeight) / Math.max(1, obj.naturalWidth);
      const baseX = geom.bedOffsetX + paper.margins[3] + obj.offsetX;
      const baseY = geom.bedOffsetY + geom.paperH - paper.margins[0] - natH * obj.scale + obj.offsetY;

      for (const layer of obj.layers) {
        if (!layer.visible) continue;
        const lPen = penMap.get(layer.penId) ?? basePen;
        if (!lPen.visible) continue;
        const xformed = transformObjectStrokes(layer.strokes, natW, natH, baseX, baseY, obj.scale, obj.rotationDeg);
        for (const st of xformed) {
          const pts = st.map((pt) => clampBed(calTransform(pt)));
          if (pts.length >= 2) {
            b.strokes.push({
              id: `st-${++strokeCounter}`,
              penId: lPen.id,
              color: lPen.color || layer.color,
              widthMm: lPen.widthMm,
              objectId: obj.id,
              points: pts,
            });
          }
        }
      }
    } else if (obj.type === 'pdf') {
      let targetPageNum = 1;
      for (const pNum of obj.selectedPages) {
        const pd = obj.pages.find((p) => p.pageNumber === pNum);
        if (!pd || !pd.vectorStrokes) continue;
        const b = ensurePage(targetPageNum);
        const baseX = geom.bedOffsetX + paper.margins[3] + obj.offsetX;
        const baseY = geom.bedOffsetY + geom.paperH - paper.margins[0] - pd.heightMm * obj.scale + obj.offsetY;
        for (const layer of pd.vectorStrokes) {
          if (!layer.visible) continue;
          const lPen = penMap.get(layer.penId) ?? basePen;
          if (!lPen.visible) continue;
          const xformed = transformObjectStrokes(
            layer.strokes,
            pd.widthMm,
            pd.heightMm,
            baseX,
            baseY,
            obj.scale,
            obj.rotationDeg,
          );
          for (const st of xformed) {
            const pts = st.map((pt) => clampBed(calTransform(pt)));
            if (pts.length >= 2) {
              b.strokes.push({
                id: `st-${++strokeCounter}`,
                penId: lPen.id,
                color: lPen.color || layer.color,
                widthMm: lPen.widthMm,
                objectId: obj.id,
                points: pts,
              });
            }
          }
        }
        targetPageNum++;
      }
    }
  }

  if (pageBuckets.size === 0) {
    ensurePage(1);
  }

  const pageNumbers = [...pageBuckets.keys()].sort((a, b) => a - b);
  const allStrokesForCollision: ColoredStroke[] = [];
  const pages: PageSlice[] = [];
  const timeline: MotionSegment[] = [];
  const penStatsMap = new Map<string, PenStats>();

  for (const p of visiblePens) {
    penStatsMap.set(p.id, {
      penId: p.id,
      name: p.name,
      color: p.color,
      strokes: 0,
      drawDistanceMm: 0,
      estimatedSec: 0,
    });
  }

  const drawVMax = Math.max(1, printer.drawFeedMmMin / 60);
  const travelVMax = Math.max(1, printer.travelFeedMmMin / 60);
  const zVMax = Math.max(1, printer.zFeedMmMin / 60);
  const dwellSecEach = printer.penDwellMs / 1000;

  let drawSecTotal = 0;
  let travelSecTotal = 0;
  let zLiftSecTotal = 0;
  let dwellSecTotal = 0;
  let colorPauseSecTotal = 0;
  let pagePauseSecTotal = 0;
  let totalPenLifts = 0;
  let totalPauses = 0;
  let totalDrawMm = 0;
  let totalTravelMm = 0;

  const hasAnyStrokes = [...pageBuckets.values()].some((b) => b.strokes.length > 0);
  const homingSec = hasAnyStrokes ? printer.homingTimeSec : 0;
  let elapsed = homingSec;
  let segIndex = 0;

  const zUp = printer.zUpMm;
  const zHop = printer.zHopMm;
  const zDown = printer.zDownMm;
  const zPause = printer.zPauseMm;
  const zHome = Math.max(zPause, zUp, 20); // High safe clearance over magnets after homing
  const offX = printer.penOffset.x;
  const offY = printer.penOffset.y;
  const offZ = printer.penOffset.z;

  const toNozzle = (x: number, y: number, z: number) => ({
    x: Math.min(printer.bedWidthMm, Math.max(0, x - offX)),
    y: Math.min(printer.bedHeightMm, Math.max(0, y - offY)),
    z: z - offZ,
  });

  const gcodeLines: string[] = [
    `; Generated by BambuPlot Studio — native pen-plotter slicer`,
    `; Printer: ${printer.name}   Bed: ${printer.bedWidthMm}x${printer.bedHeightMm}mm`,
    `; Hotend->Pen Offset: dX=${offX.toFixed(2)} dY=${offY.toFixed(2)} dZ=${offZ.toFixed(2)} mm`,
    `; Paper: ${paper.preset} (${geom.paperW}x${geom.paperH}mm, ${geom.orientation})`,
    `; Calibration: ${calibration.enabled ? calibration.mode : 'disabled'}`,
    `; ALWAYS run a dry pass with the pen lifted first. No bed/nozzle heating.`,
    ...printer.startGcode,
    `G1 Z${(zHome - offZ).toFixed(3)} F${Math.round(printer.zFeedMmMin)} ; safe home lift above magnets before XY move`,
    'G4 P120',
  ];

  const perPageGcodes: { pageNumber: number; fileName: string; gcode: string }[] = [];
  const baseFileName = primaryTextForName
    ? suggestFilenameFromText(primaryTextForName, '')
    : 'bambuplot_project';

  for (let pIdx = 0; pIdx < pageNumbers.length; pIdx++) {
    const pNum = pageNumbers[pIdx];
    const bucket = pageBuckets.get(pNum)!;

    // Sort strokes by pen order, then flow top-to-bottom starting from top-left of paper
    let ordered = [...bucket.strokes].sort(
      (a, b) => (penOrderIndex.get(a.penId) ?? 99) - (penOrderIndex.get(b.penId) ?? 99),
    );
    const topLeftStart: [number, number] = [geom.bedOffsetX, geom.bedOffsetY + geom.paperH];
    if (optimizeOrder) {
      ordered = optimizeStrokeOrder(ordered, { startPoint: topLeftStart, topToBottom: true });
    }
    allStrokesForCollision.push(...ordered);

    const pLines: string[] = [`; === PAGE ${pNum} of ${pageNumbers.length} (top-to-bottom) ===`];
    let pDrawDist = 0;
    let pTravelDist = 0;
    let pTime = 0;
    // Start strictly at high Z home position above magnets before any XY move
    let curX = printer.pauseParkX;
    let curY = printer.pauseParkY;
    let curZ = zHome;
    let hasPos = false;
    let prevPenId: string | null = null;

    if (ordered.length > 0) {
      // Explicit timeline & G-code lift to safe Z home before first XY travel
      const firstPen = penMap.get(ordered[0].penId) ?? defaultPen;
      const liftStartDur = Math.max(0.2, zHome / zVMax);
      timeline.push({
        index: segIndex++,
        pageNumber: pNum,
        kind: 'lift',
        penId: firstPen?.id ?? '',
        color: firstPen?.color ?? '#1d4ed8',
        widthMm: firstPen?.widthMm ?? 0.5,
        from: [curX, curY, zDown],
        to: [curX, curY, zHome],
        feedMmMin: printer.zFeedMmMin,
        distanceMm: zHome,
        durationSec: liftStartDur,
        elapsedStartSec: elapsed,
        elapsedEndSec: elapsed + liftStartDur,
        label: 'Подъём домой над магнитами',
      });
      elapsed += liftStartDur;
      zLiftSecTotal += liftStartDur;
      pTime += liftStartDur;
    }

    for (let sIdx = 0; sIdx < ordered.length; sIdx++) {
      const st = ordered[sIdx];
      if (st.points.length < 2) continue;

      // Multi-color pen swap pause
      if (prevPenId !== null && st.penId !== prevPenId && insertColorPauses) {
        const nextPen = penMap.get(st.penId);
        if (!nextPen || nextPen.pauseBefore !== false) {
          totalPauses++;
          const zMove = Math.abs(zPause - curZ);
          const liftDur = zMove / zVMax;
          const pPause = printer.pauseOverheadSec + liftDur * 2;
          colorPauseSecTotal += pPause;
          pTime += pPause;

          pLines.push(`; === PAUSE FOR PEN COLOR CHANGE -> ${nextPen?.name ?? st.penId} (${st.color}) ===`);
          pLines.push(`G1 Z${(zPause - offZ).toFixed(3)} F${Math.round(printer.zFeedMmMin)}`);
          pLines.push(`G0 X${printer.pauseParkX.toFixed(3)} Y${printer.pauseParkY.toFixed(3)} F${Math.round(printer.travelFeedMmMin)} ; park for pen swap`);
          pLines.push('M400');
          pLines.push(`${printer.pauseCommand} ; swap pen to ${nextPen?.name ?? st.penId} (${st.color})`);
          pLines.push('G90');
          pLines.push(`G1 Z${(zUp - offZ).toFixed(3)} F${Math.round(printer.zFeedMmMin)}`);
          pLines.push('G4 P120');

          timeline.push({
            index: segIndex++,
            pageNumber: pNum,
            kind: 'pause_color',
            penId: st.penId,
            color: st.color,
            widthMm: st.widthMm,
            from: [curX, curY, curZ],
            to: [printer.pauseParkX, printer.pauseParkY, zPause],
            feedMmMin: printer.travelFeedMmMin,
            distanceMm: 0,
            durationSec: pPause,
            elapsedStartSec: elapsed,
            elapsedEndSec: elapsed + pPause,
            label: `Смена ручки: ${nextPen?.name ?? st.penId}`,
          });
          elapsed += pPause;
          curX = printer.pauseParkX;
          curY = printer.pauseParkY;
          curZ = zUp;
        }
      }
      prevPenId = st.penId;

      const p0 = st.points[0];
      const jump = hasPos ? Math.hypot(p0[0] - curX, p0[1] - curY) : 999;
      const targetUp = hasPos && jump < 25 ? zHop : zUp;

      // Ensure lifted
      if (curZ < targetUp - 0.01) {
        const dz = Math.abs(targetUp - curZ);
        const dur = dz / zVMax;
        const nz = targetUp - offZ;
        pLines.push(`G1 Z${nz.toFixed(3)} F${Math.round(printer.zFeedMmMin)}`);
        timeline.push({
          index: segIndex++,
          pageNumber: pNum,
          kind: 'lift',
          penId: st.penId,
          color: st.color,
          widthMm: st.widthMm,
          from: [curX, curY, curZ],
          to: [curX, curY, targetUp],
          feedMmMin: printer.zFeedMmMin,
          distanceMm: dz,
          durationSec: dur,
          elapsedStartSec: elapsed,
          elapsedEndSec: elapsed + dur,
        });
        elapsed += dur;
        zLiftSecTotal += dur;
        pTime += dur;
        curZ = targetUp;
        totalPenLifts++;
      }

      // Travel G0 (stays at high zHome on first move, or targetUp between strokes)
      const tDur = hasPos ? trapezoidalMoveSec(jump, travelVMax, printer.travelAccelMmS2, 0, 0) : 0.6;
      const n0 = toNozzle(p0[0], p0[1], curZ);
      pLines.push(`G0 X${n0.x.toFixed(3)} Y${n0.y.toFixed(3)} F${Math.round(printer.travelFeedMmMin)}${!hasPos ? ' ; move to top-left start above magnets' : ''}`);
      if (hasPos) {
        pTravelDist += jump;
        totalTravelMm += jump;
      }
      timeline.push({
        index: segIndex++,
        pageNumber: pNum,
        kind: 'travel',
        penId: st.penId,
        color: st.color,
        widthMm: st.widthMm,
        from: [curX, curY, curZ],
        to: [p0[0], p0[1], curZ],
        feedMmMin: printer.travelFeedMmMin,
        distanceMm: hasPos ? jump : 0,
        durationSec: tDur,
        elapsedStartSec: elapsed,
        elapsedEndSec: elapsed + tDur,
      });
      elapsed += tDur;
      travelSecTotal += tDur;
      pTime += tDur;
      curX = p0[0];
      curY = p0[1];
      hasPos = true;

      // Pen down + dwell
      const lowerDz = Math.abs(curZ - zDown);
      const lowerDur = lowerDz / zVMax;
      pLines.push(`G1 Z${(zDown - offZ).toFixed(3)} F${Math.round(printer.zFeedMmMin)}`);
      if (printer.penDwellMs > 0) pLines.push(`G4 P${Math.round(printer.penDwellMs)}`);
      timeline.push({
        index: segIndex++,
        pageNumber: pNum,
        kind: 'lower',
        penId: st.penId,
        color: st.color,
        widthMm: st.widthMm,
        from: [curX, curY, curZ],
        to: [curX, curY, zDown],
        feedMmMin: printer.zFeedMmMin,
        distanceMm: lowerDz,
        durationSec: lowerDur + dwellSecEach,
        elapsedStartSec: elapsed,
        elapsedEndSec: elapsed + lowerDur + dwellSecEach,
      });
      elapsed += lowerDur + dwellSecEach;
      zLiftSecTotal += lowerDur;
      dwellSecTotal += dwellSecEach;
      pTime += lowerDur + dwellSecEach;
      curZ = zDown;

      // Draw segments with trapezoidal + junction cornering physics
      const ps = penStatsMap.get(st.penId);
      if (ps) ps.strokes++;
      for (let j = 1; j < st.points.length; j++) {
        const pa = st.points[j - 1];
        const pb = st.points[j];
        const segDist = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
        const vEntry =
          j === 1
            ? 0
            : junctionSpeed(st.points[j - 2], pa, pb, printer.cornerSpeedMmS, drawVMax);
        const vExit =
          j === st.points.length - 1
            ? 0
            : junctionSpeed(pa, pb, st.points[j + 1], printer.cornerSpeedMmS, drawVMax);
        const segDur = trapezoidalMoveSec(segDist, drawVMax, printer.accelMmS2, vEntry, vExit);

        const np = toNozzle(pb[0], pb[1], zDown);
        pLines.push(
          `G1 X${np.x.toFixed(3)} Y${np.y.toFixed(3)}${j === 1 ? ` F${Math.round(printer.drawFeedMmMin)}` : ''}`,
        );
        timeline.push({
          index: segIndex++,
          pageNumber: pNum,
          kind: 'draw',
          penId: st.penId,
          color: st.color,
          widthMm: st.widthMm,
          from: [pa[0], pa[1], zDown],
          to: [pb[0], pb[1], zDown],
          feedMmMin: printer.drawFeedMmMin,
          distanceMm: segDist,
          durationSec: segDur,
          elapsedStartSec: elapsed,
          elapsedEndSec: elapsed + segDur,
        });
        elapsed += segDur;
        drawSecTotal += segDur;
        pDrawDist += segDist;
        totalDrawMm += segDist;
        pTime += segDur;
        if (ps) {
          ps.drawDistanceMm += segDist;
          ps.estimatedSec += segDur;
        }
        curX = pb[0];
        curY = pb[1];
      }

      // Lift after stroke
      const nextPt = sIdx + 1 < ordered.length ? ordered[sIdx + 1].points[0] : null;
      const nextJump = nextPt ? Math.hypot(nextPt[0] - curX, nextPt[1] - curY) : 999;
      const liftTo = nextJump < 25 ? zHop : zUp;
      const upDz = Math.abs(liftTo - curZ);
      const upDur = upDz / zVMax;
      pLines.push(`G1 Z${(liftTo - offZ).toFixed(3)} F${Math.round(printer.zFeedMmMin)}`);
      timeline.push({
        index: segIndex++,
        pageNumber: pNum,
        kind: 'lift',
        penId: st.penId,
        color: st.color,
        widthMm: st.widthMm,
        from: [curX, curY, curZ],
        to: [curX, curY, liftTo],
        feedMmMin: printer.zFeedMmMin,
        distanceMm: upDz,
        durationSec: upDur,
        elapsedStartSec: elapsed,
        elapsedEndSec: elapsed + upDur,
      });
      elapsed += upDur;
      zLiftSecTotal += upDur;
      pTime += upDur;
      curZ = liftTo;
      totalPenLifts++;
    }

    gcodeLines.push(...pLines);

    // Individual single-page G-code
    perPageGcodes.push({
      pageNumber: pNum,
      fileName: `${baseFileName}_page${pNum}.gcode`,
      gcode: [
        `; Generated by BambuPlot Studio — Page ${pNum}`,
        ...printer.startGcode,
        `G1 Z${(zHome - offZ).toFixed(3)} F${Math.round(printer.zFeedMmMin)} ; safe home lift above magnets`,
        ...pLines,
        `G1 Z${(zHome - offZ).toFixed(3)} F${Math.round(printer.zFeedMmMin)}`,
        `G0 X${printer.pauseParkX.toFixed(3)} Y${printer.pauseParkY.toFixed(3)} F${Math.round(printer.travelFeedMmMin)}`,
        ...printer.endGcode,
      ].join('\n') + '\n',
    });

    // Pause for page swap
    if (pIdx < pageNumbers.length - 1 && insertPagePauses) {
      totalPauses++;
      const pOverhead = printer.pauseOverheadSec + (Math.abs(zPause - zUp) * 2) / zVMax;
      pagePauseSecTotal += pOverhead;
      gcodeLines.push(
        `; === PAUSE FOR PAGE CHANGE: Replace paper for Page ${pageNumbers[pIdx + 1]} of ${pageNumbers.length} ===`,
        `G1 Z${(zHome - offZ).toFixed(3)} F${Math.round(printer.zFeedMmMin)}`,
        `G0 X${printer.pauseParkX.toFixed(3)} Y${printer.pauseParkY.toFixed(3)} F${Math.round(printer.travelFeedMmMin)} ; present bed forward`,
        'M400',
        `${printer.pauseCommand} ; swap sheet and press Resume`,
        'G90',
        `G1 Z${(zHome - offZ).toFixed(3)} F${Math.round(printer.zFeedMmMin)}`,
        'G4 P120',
      );
      timeline.push({
        index: segIndex++,
        pageNumber: pNum,
        kind: 'pause_page',
        penId: defaultPen?.id ?? '',
        color: '#f59e0b',
        widthMm: 1,
        from: [curX, curY, curZ],
        to: [printer.pauseParkX, printer.pauseParkY, zPause],
        feedMmMin: printer.travelFeedMmMin,
        distanceMm: 0,
        durationSec: pOverhead,
        elapsedStartSec: elapsed,
        elapsedEndSec: elapsed + pOverhead,
        label: `Смена страницы → ${pageNumbers[pIdx + 1]}`,
      });
      elapsed += pOverhead;
    }

    pages.push({
      pageNumber: pNum,
      paperW: geom.paperW,
      paperH: geom.paperH,
      orientation: geom.orientation,
      bedOffsetX: geom.bedOffsetX,
      bedOffsetY: geom.bedOffsetY,
      margins: paper.margins,
      strokes: ordered,
      lineCount: bucket.lineCount,
      estimatedSec: pTime,
      drawDistanceMm: pDrawDist,
      travelDistanceMm: pTravelDist,
    });
  }

  gcodeLines.push(
    `G1 Z${(zHome - offZ).toFixed(3)} F${Math.round(printer.zFeedMmMin)}`,
    `G0 X${printer.pauseParkX.toFixed(3)} Y${printer.pauseParkY.toFixed(3)} F${Math.round(printer.travelFeedMmMin)}`,
    ...printer.endGcode,
  );

  // Check magnet collisions across all strokes
  if (magnets.length > 0 && allStrokesForCollision.length > 0) {
    const col = checkMagnetCollisions(magnets, allStrokesForCollision, printer);
    if (col.collidingCount > 0) {
      warnings.push(
        `Обнаружено пересечений держателя ручки с магнитами: ${col.collidingCount}. Перейдите в «Калибровка → Магниты» и пересчитайте безопасные места.`,
      );
    }
  }

  const time: TimeBreakdown = {
    homingSec,
    drawingSec: drawSecTotal,
    travelSec: travelSecTotal,
    zLiftSec: zLiftSecTotal,
    dwellSec: dwellSecTotal,
    colorPauseSec: colorPauseSecTotal,
    pagePauseSec: pagePauseSecTotal,
    totalSec:
      homingSec +
      drawSecTotal +
      travelSecTotal +
      zLiftSecTotal +
      dwellSecTotal +
      colorPauseSecTotal +
      pagePauseSecTotal,
  };

  return {
    pages,
    gcode: gcodeLines.join('\n') + '\n',
    perPageGcodes,
    suggestedFileName: `${baseFileName}.gcode`,
    time,
    penStats: [...penStatsMap.values()],
    totalStrokes: allStrokesForCollision.length,
    totalPenLifts,
    totalPauses,
    totalDrawMm,
    totalTravelMm,
    timeline,
    warnings,
    slicedAt: Date.now(),
  };
}

/**
 * Mirrors inspect_gcode_file() from bambu_sender_gui.py:
 * warns loudly if any non-zero nozzle/bed heating commands exist!
 */
export function inspectGcodeText(text: string): GcodeInspectResult {
  const bytes = new Blob([text]).size;
  const lines = text.split(/\r?\n/);
  let pauses = 0;
  let hasHeating = false;
  const heatingLines: string[] = [];
  let zMin: number | null = null;
  let zMax: number | null = null;

  for (const raw of lines) {
    const up = raw.trim().toUpperCase();
    if (!up || up.startsWith(';')) continue;
    if (up.includes('M400 U1')) pauses++;
    if (/^(M104|M109|M140|M190)\b/.test(up)) {
      const mS = up.match(/\bS(-?\d+(?:\.\d+)?)/);
      const tempVal = mS ? parseFloat(mS[1]) : 1;
      if (tempVal > 0) {
        hasHeating = true;
        if (heatingLines.length < 5) heatingLines.push(raw.trim());
      }
    }
    const mz = up.match(/\bZ(-?\d+(?:\.\d+)?)/);
    if (mz) {
      const z = parseFloat(mz[1]);
      if (zMin === null || z < zMin) zMin = z;
      if (zMax === null || z > zMax) zMax = z;
    }
  }

  return {
    sizeKb: Math.round((bytes / 1024) * 10) / 10,
    lines: lines.length,
    pauses,
    hasHeating,
    heatingLines,
    zMin,
    zMax,
  };
}
