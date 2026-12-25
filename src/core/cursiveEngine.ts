import { buildDefaultGlyphs, resolveGlyph } from './glyphs';
import type {
  FontStyle,
  FontStyleId,
  GlyphDef,
  PaperConfig,
  Point2D,
  PrinterProfile,
  Stroke2D,
  TextPlotObject,
} from './types';

export const BUILTIN_STYLES: Record<FontStyleId, FontStyle> = {
  school: {
    name: 'school',
    label: 'Школьный прописной',
    slantDeg: 21.0,
    xScale: 1.0,
    yScale: 1.0,
    letterGap: 0.14,
    wordSpace: 0.95,
    lineSpacing: 2.6,
    jitterAmp: 0.03,
    waveAmp: 0.045,
    connectTightness: 0.45,
  },
  student: {
    name: 'student',
    label: 'Быстрый конспектный',
    slantDeg: 28.0,
    xScale: 1.18,
    yScale: 0.92,
    letterGap: 0.18,
    wordSpace: 1.05,
    lineSpacing: 2.4,
    jitterAmp: 0.055,
    waveAmp: 0.085,
    connectTightness: 0.6,
  },
  calligraphic: {
    name: 'calligraphic',
    label: 'Размашистый',
    slantDeg: 24.0,
    xScale: 1.08,
    yScale: 1.08,
    letterGap: 0.22,
    wordSpace: 1.15,
    lineSpacing: 2.9,
    jitterAmp: 0.025,
    waveAmp: 0.035,
    connectTightness: 0.55,
  },
  compact: {
    name: 'compact',
    label: 'Компактный чёткий',
    slantDeg: 14.0,
    xScale: 0.88,
    yScale: 0.95,
    letterGap: 0.1,
    wordSpace: 0.8,
    lineSpacing: 2.25,
    jitterAmp: 0.035,
    waveAmp: 0.05,
    connectTightness: 0.35,
  },
};

export const DEFAULT_DEMO_TEXT = `# Конспект для Bambu Lab A1

Поддержка **жирного**, *курсива*, \`кода\` и 2D-формул!
- Закон Эйнштейна: $E = mc^2$ и $\\alpha + \\beta = \\pi$
- Химия: $H_2SO_4$ и корень $\\sqrt[3]{x^2 + 1}$

## Квадратное уравнение
$$x_{1,2} = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$

> Интеграл и сумма:
$$\\int_0^\\pi \\sin(x)\\,dx = 2, \\quad \\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$$`;

// Seeded PRNG (Mulberry32 + Box-Muller Gaussian)
class SeededRng {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0 || 2026;
  }
  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  uniform(min: number, max: number): number {
    return min + (max - min) * this.next();
  }
  gauss(mean = 0, std = 1): number {
    const u1 = Math.max(1e-7, this.next());
    const u2 = this.next();
    return mean + std * Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  }
}

export function centripetalCatmullRomChain(points: Point2D[], stepMm = 0.35): Stroke2D {
  if (points.length < 2) return [...points];
  if (points.length === 2) {
    const [p0, p1] = points;
    const d = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const n = Math.max(1, Math.ceil(d / Math.max(0.1, stepMm)));
    const out: Stroke2D = [];
    for (let i = 0; i <= n; i++) {
      out.push([p0[0] + ((p1[0] - p0[0]) * i) / n, p0[1] + ((p1[1] - p0[1]) * i) / n]);
    }
    return out;
  }

  const pStart: Point2D = [
    2 * points[0][0] - points[1][0],
    2 * points[0][1] - points[1][1],
  ];
  const last = points[points.length - 1];
  const prev = points[points.length - 2];
  const pEnd: Point2D = [2 * last[0] - prev[0], 2 * last[1] - prev[1]];
  const ext: Point2D[] = [pStart, ...points, pEnd];
  const result: Stroke2D = [];
  const alpha = 0.5;

  const tj = (ti: number, pa: Point2D, pb: Point2D) =>
    ti + Math.pow(Math.max(1e-4, Math.hypot(pb[0] - pa[0], pb[1] - pa[1])), alpha);

  for (let i = 0; i < ext.length - 3; i++) {
    const p0 = ext[i];
    const p1 = ext[i + 1];
    const p2 = ext[i + 2];
    const p3 = ext[i + 3];
    const t0 = 0;
    const t1 = tj(t0, p0, p1);
    const t2 = tj(t1, p1, p2);
    const t3 = tj(t2, p2, p3);
    const samples = Math.max(3, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / Math.max(0.12, stepMm)));

    for (let s = 0; s < samples; s++) {
      const t = t1 + ((t2 - t1) * s) / samples;
      const a1x = ((t1 - t) / (t1 - t0)) * p0[0] + ((t - t0) / (t1 - t0)) * p1[0];
      const a1y = ((t1 - t) / (t1 - t0)) * p0[1] + ((t - t0) / (t1 - t0)) * p1[1];
      const a2x = ((t2 - t) / (t2 - t1)) * p1[0] + ((t - t1) / (t2 - t1)) * p2[0];
      const a2y = ((t2 - t) / (t2 - t1)) * p1[1] + ((t - t1) / (t2 - t1)) * p2[1];
      const a3x = ((t3 - t) / (t3 - t2)) * p2[0] + ((t - t2) / (t3 - t2)) * p3[0];
      const a3y = ((t3 - t) / (t3 - t2)) * p2[1] + ((t - t2) / (t3 - t2)) * p3[1];

      const b1x = ((t2 - t) / (t2 - t0)) * a1x + ((t - t0) / (t2 - t0)) * a2x;
      const b1y = ((t2 - t) / (t2 - t0)) * a1y + ((t - t0) / (t2 - t0)) * a2y;
      const b2x = ((t3 - t) / (t3 - t1)) * a2x + ((t - t1) / (t3 - t1)) * a3x;
      const b2y = ((t3 - t) / (t3 - t1)) * a2y + ((t - t1) / (t3 - t1)) * a3y;

      const cx = ((t2 - t) / (t2 - t1)) * b1x + ((t - t1) / (t2 - t1)) * b2x;
      const cy = ((t2 - t) / (t2 - t1)) * b1y + ((t - t1) / (t2 - t1)) * b2y;
      result.push([cx, cy]);
    }
  }
  result.push(last);
  return result;
}

export function simplifyMinDist(points: Stroke2D, tolMm = 0.03): Stroke2D {
  if (points.length <= 2) return points;
  const out: Stroke2D = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const prev = out[out.length - 1];
    if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) >= tolMm) out.push(p);
  }
  out.push(points[points.length - 1]);
  return out;
}

// ================= LATEX 2D PARSER & MATH BOX =================
const LATEX_SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'θ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'π',
  rho: 'ρ', varrho: 'ρ', sigma: 'σ', varsigma: 'σ', tau: 'τ', upsilon: 'υ',
  phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ',
  Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  int: '∫', iint: '∫', oint: '∫', sum: '∑', prod: '∏',
  infty: '∞', pm: '±', mp: '∓', times: '×', cdot: '·', ast: '*',
  div: '÷', neq: '≠', ne: '≠', approx: '≈', equiv: '≡', sim: '~',
  leq: '≤', le: '≤', geq: '≥', ge: '≥', partial: '∂', nabla: '∇',
  forall: '∀', exists: '∃', in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆',
  cup: '∪', cap: '∩', emptyset: '∅', varnothing: '∅',
  to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', implies: '⇒',
  Leftrightarrow: '⇔', iff: '⇔', circ: '°', degree: '°', mid: '|',
  lbrace: '{', rbrace: '}', langle: '<', rangle: '>',
};

const LATEX_FUNCS = new Set([
  'sin', 'cos', 'tan', 'tg', 'ctg', 'cot', 'sec', 'csc',
  'arcsin', 'arccos', 'arctan', 'arctg', 'sinh', 'cosh', 'tanh',
  'ln', 'log', 'lg', 'exp', 'lim', 'max', 'min', 'sup', 'inf', 'det', 'mod', 'arg',
]);

const SUP_UNICODE: Record<string, string> = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', 'ⁿ': 'n', 'ⁱ': 'i',
};
const SUB_UNICODE: Record<string, string> = {
  '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9',
};

interface MathNode {
  kind: 'row' | 'sym' | 'text' | 'frac' | 'sqrt' | 'script' | 'accent' | 'delim' | 'cases' | 'matrix';
  val?: string;
  children?: MathNode[];
}

class MathBox {
  constructor(
    public width: number,
    public ascent: number,
    public descent: number,
    public strokes: Stroke2D[],
  ) {}
  translate(dx: number, dy: number): MathBox {
    return new MathBox(
      this.width,
      this.ascent + dy,
      this.descent + dy,
      this.strokes.map((st) => st.map((p) => [p[0] + dx, p[1] + dy] as Point2D)),
    );
  }
  scale(s: number): MathBox {
    return new MathBox(
      this.width * s,
      this.ascent * s,
      this.descent * s,
      this.strokes.map((st) => st.map((p) => [p[0] * s, p[1] * s] as Point2D)),
    );
  }
}

function preprocessUnicodeMath(expr: string): string {
  let out = '';
  for (const ch of expr) {
    if (SUP_UNICODE[ch]) out += `^${SUP_UNICODE[ch]}`;
    else if (SUB_UNICODE[ch]) out += `_${SUB_UNICODE[ch]}`;
    else if (ch === '√') out += '\\sqrt';
    else out += ch;
  }
  return out;
}

class LatexMathParser {
  private src: string;
  private pos = 0;
  constructor(src: string) {
    this.src = preprocessUnicodeMath(src);
  }
  private skipWs() {
    while (this.pos < this.src.length && /\s/.test(this.src[this.pos])) this.pos++;
  }
  parse(): MathNode {
    return this.parseRow([]);
  }
  private parseRow(stopTokens: string[]): MathNode {
    const items: MathNode[] = [];
    while (this.pos < this.src.length) {
      this.skipWs();
      if (this.pos >= this.src.length) break;
      if (stopTokens.some((tok) => this.src.startsWith(tok, this.pos))) break;
      if (this.src[this.pos] === '}') break;
      const node = this.parseScripted();
      if (node) items.push(node);
    }
    return { kind: 'row', children: items };
  }
  private parseScripted(): MathNode | null {
    const base = this.parseAtom();
    if (!base) return null;
    let sup: MathNode | null = null;
    let sub: MathNode | null = null;
    while (true) {
      this.skipWs();
      if (this.pos < this.src.length && this.src[this.pos] === '^' && !sup) {
        this.pos++;
        sup = this.parseAtom() ?? { kind: 'row', children: [] };
      } else if (this.pos < this.src.length && this.src[this.pos] === '_' && !sub) {
        this.pos++;
        sub = this.parseAtom() ?? { kind: 'row', children: [] };
      } else {
        break;
      }
    }
    if (sup || sub) {
      return {
        kind: 'script',
        children: [base, sub ?? { kind: 'row', children: [] }, sup ?? { kind: 'row', children: [] }],
      };
    }
    return base;
  }
  private readCommand(): string {
    this.pos++;
    if (this.pos >= this.src.length) return '';
    if (!/[a-zA-Z]/.test(this.src[this.pos])) return this.src[this.pos++];
    const start = this.pos;
    while (this.pos < this.src.length && /[a-zA-Z]/.test(this.src[this.pos])) this.pos++;
    return this.src.slice(start, this.pos);
  }
  private readBracedRaw(): string {
    this.skipWs();
    if (this.pos >= this.src.length || this.src[this.pos] !== '{') return '';
    this.pos++;
    let depth = 1;
    const start = this.pos;
    while (this.pos < this.src.length && depth > 0) {
      if (this.src[this.pos] === '{') depth++;
      else if (this.src[this.pos] === '}') {
        depth--;
        if (depth === 0) {
          const res = this.src.slice(start, this.pos);
          this.pos++;
          return res;
        }
      }
      this.pos++;
    }
    return this.src.slice(start);
  }
  private parseAtom(): MathNode | null {
    this.skipWs();
    if (this.pos >= this.src.length) return null;
    const ch = this.src[this.pos];
    if (ch === '}') return null;
    if (ch === '{') {
      this.pos++;
      const inner = this.parseRow(['}']);
      if (this.src[this.pos] === '}') this.pos++;
      return inner;
    }
    if (ch === '\\') {
      const cmd = this.readCommand();
      if ([',', ';', ':', '!', 'quad', 'qquad', ' '].includes(cmd)) return { kind: 'sym', val: ' ' };
      if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
        const num = this.parseAtom() ?? { kind: 'row', children: [] };
        const den = this.parseAtom() ?? { kind: 'row', children: [] };
        return { kind: 'frac', children: [num, den] };
      }
      if (cmd === 'sqrt') {
        let deg: MathNode | null = null;
        this.skipWs();
        if (this.src[this.pos] === '[') {
          this.pos++;
          deg = this.parseRow([']']);
          if (this.src[this.pos] === ']') this.pos++;
        }
        const body = this.parseAtom() ?? { kind: 'row', children: [] };
        return { kind: 'sqrt', children: [body, deg ?? { kind: 'row', children: [] }] };
      }
      if (['vec', 'bar', 'overline', 'hat', 'tilde'].includes(cmd)) {
        const body = this.parseAtom() ?? { kind: 'row', children: [] };
        return { kind: 'accent', val: cmd, children: [body] };
      }
      if (['text', 'mathrm', 'mathbf', 'operatorname'].includes(cmd)) {
        return { kind: 'text', val: this.readBracedRaw() };
      }
      if (cmd === 'left') {
        this.skipWs();
        let lDel = '(';
        if (this.pos < this.src.length) {
          if (this.src[this.pos] === '\\') {
            const lc = this.readCommand();
            lDel = LATEX_SYMBOLS[lc] ?? lc;
          } else lDel = this.src[this.pos++];
        }
        const body = this.parseRow(['\\right']);
        let rDel = ')';
        if (this.src.startsWith('\\right', this.pos)) {
          this.pos += 6;
          this.skipWs();
          if (this.pos < this.src.length) {
            if (this.src[this.pos] === '\\') {
              const rc = this.readCommand();
              rDel = LATEX_SYMBOLS[rc] ?? rc;
            } else rDel = this.src[this.pos++];
          }
        }
        return { kind: 'delim', val: `${lDel}${rDel}`, children: [body] };
      }
      if (cmd === 'begin') {
        const env = this.readBracedRaw().trim();
        const endTok = `\\end{${env}}`;
        const rows: MathNode[] = [];
        while (this.pos < this.src.length && !this.src.startsWith(endTok, this.pos)) {
          const cells: MathNode[] = [];
          while (this.pos < this.src.length && !this.src.startsWith(endTok, this.pos)) {
            cells.push(this.parseRow(['&', '\\\\', endTok]));
            if (this.src[this.pos] === '&') this.pos++;
            else break;
          }
          rows.push({ kind: 'row', children: cells });
          if (this.src.startsWith('\\\\', this.pos)) this.pos += 2;
        }
        if (this.src.startsWith(endTok, this.pos)) this.pos += endTok.length;
        return { kind: env.includes('cases') ? 'cases' : 'matrix', val: env, children: rows };
      }
      if (LATEX_SYMBOLS[cmd]) return { kind: 'sym', val: LATEX_SYMBOLS[cmd] };
      if (LATEX_FUNCS.has(cmd)) return { kind: 'text', val: cmd };
      return { kind: 'text', val: cmd };
    }
    this.pos++;
    return { kind: 'sym', val: ch };
  }
}

class CursiveEngine {
  private rng: SeededRng;
  public xHeight: number;
  constructor(
    public style: FontStyle,
    private glyphs: Record<string, GlyphDef>,
    xHeightMm: number,
    private penWidth: number,
    private variation = 1.0,
    seed = 2026,
  ) {
    this.xHeight = Math.max(xHeightMm, Math.max(1.8, penWidth * 4.0));
    this.rng = new SeededRng(seed);
  }

  private transformPoint(
    pt: Point2D,
    originX: number,
    originY: number,
    localSx: number,
    localSy: number,
    slantRad: number,
    scaleMult = 1.0,
  ): Point2D {
    const x = pt[0] * this.style.xScale * localSx;
    const y = pt[1] * this.style.yScale * localSy;
    const xSlanted = x + y * Math.tan(slantRad);
    const h = this.xHeight * scaleMult;
    return [originX + xSlanted * h, originY + y * h];
  }

  measureWord(word: string, scaleMult = 1.0, codeMode = false): number {
    let total = 0;
    const gap = codeMode ? 0.14 : this.style.letterGap;
    const xs = codeMode ? 0.92 : this.style.xScale;
    for (let i = 0; i < word.length; i++) {
      const g = resolveGlyph(word[i], this.glyphs);
      total += g ? g.width * xs : 0.45;
      if (i < word.length - 1) total += gap;
    }
    return total * this.xHeight * scaleMult;
  }

  renderWord(
    word: string,
    startX: number,
    baselineY: number,
    linePhase: number,
    opts: {
      scaleMult?: number;
      bold?: boolean;
      italic?: boolean;
      codeMode?: boolean;
      underline?: boolean;
    } = {},
  ): Stroke2D[] {
    if (!word) return [];
    const { scaleMult = 1.0, bold = false, italic = false, codeMode = false, underline = false } = opts;
    const allStrokes: Stroke2D[] = [];
    let activeChain: Stroke2D = [];
    const detachedQueue: Stroke2D[] = [];

    let cursorX = startX;
    let prevExit: GlyphDef['exitType'] = 'none';
    const slantDeg = codeMode ? 6.0 : this.style.slantDeg + (italic ? 6.0 : 0);
    const baseSlantRad = (slantDeg * Math.PI) / 180;
    const wordLen = Math.max(1, word.length);
    const wordSlantDrift = this.rng.gauss(0, 1.1 * this.variation);
    const h = this.xHeight * scaleMult;
    const xsBase = codeMode ? 0.92 : this.style.xScale;
    const gapBase = codeMode ? 0.14 : this.style.letterGap;

    for (let idx = 0; idx < word.length; idx++) {
      const ch = word[idx];
      const g = resolveGlyph(ch, this.glyphs);
      if (!g) {
        if (activeChain.length) {
          allStrokes.push(simplifyMinDist(centripetalCatmullRomChain(activeChain)));
          activeChain = [];
        }
        cursorX += 0.45 * h;
        prevExit = 'none';
        continue;
      }

      const v = this.variation * (codeMode ? 0.45 : 1.0);
      const localSx = (1 + this.rng.gauss(0, this.style.jitterAmp * 0.9 * v)) * (xsBase / this.style.xScale);
      const localSy = 1 + this.rng.gauss(0, this.style.jitterAmp * 1.1 * v);
      const progress = idx / wordLen;
      const localSlant =
        baseSlantRad +
        ((wordSlantDrift + progress * 1.5 * v + this.rng.gauss(0, 1.1 * v)) * Math.PI) / 180;
      const waveY =
        (Math.sin(linePhase + cursorX * 0.09) * this.style.waveAmp * v +
          this.rng.gauss(0, this.style.jitterAmp * 0.35 * v)) *
        h;
      const curY = baselineY + waveY;

      let rawMain = [...g.strokes[0]];
      const nextCh = idx + 1 < word.length ? word[idx + 1] : null;
      if (!codeMode && (ch === 'о' || ch === 'o') && g.altExitUpper && nextCh && !['л', 'м', 'я'].includes(nextCh)) {
        const nextG = resolveGlyph(nextCh, this.glyphs);
        if (nextG && (nextG.entryType === 'mid' || nextG.entryType === 'top')) {
          rawMain = [...rawMain.slice(0, -2), g.altExitUpper];
        }
      }

      const jitteredMain: Stroke2D = rawMain.map((p, pIdx) => {
        const edgeFactor = pIdx === 0 || pIdx === rawMain.length - 1 ? 0.5 : 1.0;
        const jx = p[0] + this.rng.gauss(0, this.style.jitterAmp * 0.65 * v * edgeFactor);
        const jy = p[1] + this.rng.gauss(0, this.style.jitterAmp * 0.75 * v * edgeFactor);
        return this.transformPoint([jx, jy], cursorX, curY, localSx, localSy, localSlant, scaleMult);
      });

      const canConnect = !codeMode && prevExit !== 'none' && g.entryType !== 'none' && activeChain.length > 0;
      if (canConnect) {
        const pPrev = activeChain[activeChain.length - 1];
        const pNext = jitteredMain[0];
        const dx = pNext[0] - pPrev[0];
        const dy = pNext[1] - pPrev[1];
        if (['л', 'м', 'я'].includes(ch)) {
          activeChain.push([pPrev[0] + dx * 0.45, Math.min(pPrev[1], pNext[1]) - 0.04 * h]);
        } else if (Math.abs(dx) > 0.15 * h || Math.abs(dy) > 0.15 * h) {
          const t = this.style.connectTightness;
          const sag = dy >= 0 ? -0.06 * h : 0.05 * h;
          activeChain.push([pPrev[0] + dx * t, pPrev[1] + dy * 0.42 + sag]);
        }
        activeChain.push(...jitteredMain);
      } else {
        if (activeChain.length) allStrokes.push(simplifyMinDist(centripetalCatmullRomChain(activeChain)));
        activeChain = [...jitteredMain];
      }

      for (const extra of g.strokes.slice(1)) {
        const exPts = extra.map((p) => {
          const jx = p[0] + this.rng.gauss(0, this.style.jitterAmp * 0.4 * v);
          const jy = p[1] + this.rng.gauss(0, this.style.jitterAmp * 0.4 * v);
          return this.transformPoint([jx, jy], cursorX, curY, localSx, localSy, localSlant, scaleMult);
        });
        if (g.exitType === 'none' || codeMode) {
          if (activeChain.length) {
            allStrokes.push(simplifyMinDist(centripetalCatmullRomChain(activeChain)));
            activeChain = [];
          }
          allStrokes.push(simplifyMinDist(centripetalCatmullRomChain(exPts)));
        } else {
          detachedQueue.push(simplifyMinDist(centripetalCatmullRomChain(exPts)));
        }
      }

      const gapJitter = this.rng.gauss(0, 0.02 * v);
      cursorX += (g.width * this.style.xScale * localSx + gapBase + gapJitter) * h;
      prevExit = g.exitType;
    }

    if (activeChain.length) allStrokes.push(simplifyMinDist(centripetalCatmullRomChain(activeChain)));
    allStrokes.push(...detachedQueue);

    if (underline && cursorX > startX) {
      const uy = baselineY - 0.28 * h;
      allStrokes.push(
        centripetalCatmullRomChain([
          [startX, uy],
          [(startX + cursorX) * 0.5, uy - 0.04 * h],
          [cursorX - 0.1 * h, uy + 0.02 * h],
        ]),
      );
    }

    if (bold) {
      const dxB = Math.max(0.14, this.penWidth * 0.35);
      const dyB = Math.max(0.06, this.penWidth * 0.15);
      const extra = allStrokes.map((st) => st.map((p) => [p[0] + dxB, p[1] + dyB] as Point2D));
      allStrokes.push(...extra);
    }
    return allStrokes;
  }

  buildMathBox(node: MathNode, displayMode = false): MathBox {
    if (node.kind === 'row') {
      const ch = node.children ?? [];
      if (!ch.length) return new MathBox(0, 1, 0, []);
      let x = 0, asc = 1, desc = 0;
      const strokes: Stroke2D[] = [];
      ch.forEach((cn, i) => {
        const box = this.buildMathBox(cn, displayMode);
        const shifted = box.translate(x, 0);
        strokes.push(...shifted.strokes);
        asc = Math.max(asc, shifted.ascent);
        desc = Math.min(desc, shifted.descent);
        x += box.width + (i < ch.length - 1 ? 0.12 : 0);
      });
      return new MathBox(x, asc, desc, strokes);
    }
    if (node.kind === 'sym') {
      const ch = node.val ?? '';
      if (ch === ' ') return new MathBox(0.32, 0.8, 0, []);
      const g = resolveGlyph(ch, this.glyphs);
      if (!g) return new MathBox(0.45, 1, 0, []);
      let maxY = 1, minY = 0;
      const stList = g.strokes.map((st) =>
        st.map((p) => {
          maxY = Math.max(maxY, p[1]);
          minY = Math.min(minY, p[1]);
          return [p[0], p[1]] as Point2D;
        }),
      );
      return new MathBox(g.width, maxY, minY, stList);
    }
    if (node.kind === 'text') {
      let x = 0, asc = 1, desc = 0;
      const strokes: Stroke2D[] = [];
      for (const ch of node.val ?? '') {
        if (ch === ' ') {
          x += 0.42;
          continue;
        }
        const g = resolveGlyph(ch, this.glyphs);
        if (!g) {
          x += 0.42;
          continue;
        }
        for (const st of g.strokes) {
          const pts = st.map((p) => {
            asc = Math.max(asc, p[1]);
            desc = Math.min(desc, p[1]);
            return [p[0] + x, p[1]] as Point2D;
          });
          strokes.push(pts);
        }
        x += g.width + 0.08;
      }
      return new MathBox(Math.max(0, x - 0.08), asc, desc, strokes);
    }
    if (node.kind === 'frac') {
      const s = displayMode ? 0.88 : 0.76;
      const numB = this.buildMathBox(node.children![0], false).scale(s);
      const denB = this.buildMathBox(node.children![1], false).scale(s);
      const barY = 0.52, padX = 0.22, gapY = 0.18;
      const w = Math.max(numB.width, denB.width, 0.6) + 2 * padX;
      const np = numB.translate((w - numB.width) * 0.5, barY + gapY - numB.descent);
      const dp = denB.translate((w - denB.width) * 0.5, barY - gapY - denB.ascent);
      const bar: Stroke2D = [[0.04, barY], [w * 0.5, barY + 0.015], [w - 0.04, barY]];
      return new MathBox(w, Math.max(barY + 0.3, np.ascent), Math.min(barY - 0.3, dp.descent), [
        ...np.strokes,
        bar,
        ...dp.strokes,
      ]);
    }
    if (node.kind === 'sqrt') {
      const body = this.buildMathBox(node.children![0], displayMode);
      const degNode = node.children![1];
      const hasDeg = Boolean(degNode.children?.length);
      const degBox = hasDeg ? this.buildMathBox(degNode, false).scale(0.5) : null;
      let topY = Math.max(1.22, body.ascent + 0.22);
      const botY = Math.min(-0.18, body.descent - 0.04);
      const hookW = 0.58 + (degBox ? Math.max(0.2, degBox.width * 0.75) : 0);
      const totalW = hookW + Math.max(0.4, body.width) + 0.18;
      const rad: Stroke2D = [
        [0.04, 0.54],
        [hookW * 0.28, 0.62],
        [hookW * 0.52, botY],
        [hookW, topY],
        [totalW, topY],
      ];
      const bp = body.translate(hookW + 0.08, 0);
      const strokes = [rad, ...bp.strokes];
      if (degBox) {
        const dp = degBox.translate(0.02, 0.76 - degBox.descent);
        strokes.push(...dp.strokes);
        topY = Math.max(topY, dp.ascent);
      }
      return new MathBox(totalW, topY + 0.06, Math.min(botY, bp.descent), strokes);
    }
    if (node.kind === 'script') {
      const [baseN, subN, supN] = node.children!;
      const baseB = this.buildMathBox(baseN, displayMode);
      const s = 0.62;
      const subB = subN.children?.length ? this.buildMathBox(subN, false).scale(s) : null;
      const supB = supN.children?.length ? this.buildMathBox(supN, false).scale(s) : null;
      const isBigOp =
        displayMode &&
        ((baseN.kind === 'sym' && (baseN.val === '∑' || baseN.val === '∏')) ||
          (baseN.kind === 'text' && baseN.val === 'lim'));
      if (isBigOp) {
        const w = Math.max(baseB.width, subB?.width ?? 0, supB?.width ?? 0);
        const bp = baseB.translate((w - baseB.width) * 0.5, 0);
        const strokes = [...bp.strokes];
        let asc = bp.ascent, desc = bp.descent;
        if (supB) {
          const sp = supB.translate((w - supB.width) * 0.5, bp.ascent + 0.16 - supB.descent);
          strokes.push(...sp.strokes);
          asc = Math.max(asc, sp.ascent);
        }
        if (subB) {
          const sb = subB.translate((w - subB.width) * 0.5, bp.descent - 0.16 - subB.ascent);
          strokes.push(...sb.strokes);
          desc = Math.min(desc, sb.descent);
        }
        return new MathBox(w, asc, desc, strokes);
      }
      const strokes = [...baseB.strokes];
      let asc = baseB.ascent, desc = baseB.descent, extraW = 0;
      const xSc = baseB.width + 0.05;
      if (supB) {
        const sp = supB.translate(xSc, Math.max(0.76, baseB.ascent - 0.3));
        strokes.push(...sp.strokes);
        asc = Math.max(asc, sp.ascent);
        extraW = Math.max(extraW, supB.width);
      }
      if (subB) {
        const sb = subB.translate(xSc, Math.min(-0.34, baseB.descent - 0.1));
        strokes.push(...sb.strokes);
        desc = Math.min(desc, sb.descent);
        extraW = Math.max(extraW, subB.width);
      }
      return new MathBox(xSc + extraW, asc, desc, strokes);
    }
    if (node.kind === 'accent') {
      const body = this.buildMathBox(node.children![0], displayMode);
      let yTop = Math.max(1.18, body.ascent + 0.18);
      const w = Math.max(0.55, body.width);
      const acc: Stroke2D[] = [];
      if (node.val === 'vec') {
        acc.push([[0.05, yTop], [w - 0.04, yTop]]);
        acc.push([[w - 0.22, yTop + 0.14], [w - 0.04, yTop], [w - 0.22, yTop - 0.14]]);
        yTop += 0.16;
      } else if (node.val === 'hat') {
        acc.push([[0.06, yTop], [w * 0.5, yTop + 0.22], [w - 0.06, yTop]]);
        yTop += 0.24;
      } else if (node.val === 'tilde') {
        acc.push([[0.04, yTop], [w * 0.33, yTop + 0.14], [w * 0.67, yTop - 0.08], [w - 0.04, yTop + 0.06]]);
        yTop += 0.16;
      } else {
        acc.push([[0.02, yTop], [w - 0.02, yTop]]);
        yTop += 0.08;
      }
      return new MathBox(w, yTop, body.descent, [...body.strokes, ...acc]);
    }
    if (node.kind === 'delim') {
      const lCh = node.val?.[0] ?? '(';
      const rCh = node.val?.[1] ?? ')';
      const body = this.buildMathBox(node.children![0], displayMode);
      const yLo = Math.min(-0.22, body.descent - 0.08);
      const yHi = Math.max(1.45, body.ascent + 0.08);
      const span = yHi - yLo;
      const makeDelim = (ch: string) => {
        if (ch === '.') return new MathBox(0.05, yHi, yLo, []);
        const g = resolveGlyph(ch, this.glyphs);
        if (!g) return new MathBox(0.35, yHi, yLo, []);
        const pts = g.strokes.flat();
        const gyMin = Math.min(...pts.map((p) => p[1]));
        const gyMax = Math.max(...pts.map((p) => p[1]));
        const sy = span / Math.max(0.2, gyMax - gyMin);
        const sx = Math.min(1.35, Math.max(1.0, sy * 0.45));
        const sc = g.strokes.map((st) => st.map((p) => [p[0] * sx, yLo + (p[1] - gyMin) * sy] as Point2D));
        return new MathBox(g.width * sx, yHi, yLo, sc);
      };
      const lb = makeDelim(lCh);
      const rb = makeDelim(rCh);
      const bp = body.translate(lb.width + 0.08, 0);
      const rbp = rb.translate(lb.width + 0.08 + bp.width + 0.08, 0);
      return new MathBox(lb.width + 0.16 + bp.width + rb.width, Math.max(yHi, bp.ascent), Math.min(yLo, bp.descent), [
        ...lb.strokes,
        ...bp.strokes,
        ...rbp.strokes,
      ]);
    }
    if (node.kind === 'cases' || node.kind === 'matrix') {
      const colWidths: number[] = [];
      const rows = (node.children ?? []).map((rn) => {
        const cells = (rn.children ?? []).map((c) => this.buildMathBox(c, false).scale(0.88));
        cells.forEach((cb, ci) => {
          colWidths[ci] = Math.max(colWidths[ci] ?? 0, cb.width);
        });
        return cells;
      });
      const colGap = 0.55, rowGap = 0.35;
      const totalInnerW = colWidths.reduce((a, b) => a + b, 0) + colGap * Math.max(0, colWidths.length - 1);
      const rHeights = rows.map((rc) => [
        Math.max(1.0, ...rc.map((c) => c.ascent)),
        Math.min(0.0, ...rc.map((c) => c.descent)),
      ]);
      const totalH = rHeights.reduce((a, [asc, desc]) => a + (asc - desc), 0) + rowGap * Math.max(0, rows.length - 1);
      const centerY = 0.52;
      let curY = centerY + totalH * 0.5;
      const inner: Stroke2D[] = [];
      rows.forEach((rc, rIdx) => {
        const [ascR, descR] = rHeights[rIdx];
        const baseR = curY - ascR;
        let curX = 0;
        rc.forEach((cb, cIdx) => {
          inner.push(...cb.translate(curX, baseR).strokes);
          curX += colWidths[cIdx] + colGap;
        });
        curY = baseR + descR - rowGap;
      });
      const yHi = centerY + totalH * 0.5 + 0.1;
      const yLo = centerY - totalH * 0.5 - 0.1;
      if (node.kind === 'cases') {
        const brace: Stroke2D = [
          [0.45, yHi], [0.26, yHi - 0.12], [0.26, centerY + 0.16],
          [0.08, centerY], [0.26, centerY - 0.16], [0.26, yLo + 0.12], [0.45, yLo],
        ];
        return new MathBox(0.6 + totalInnerW, yHi, yLo, [
          brace,
          ...inner.map((st) => st.map((p) => [p[0] + 0.6, p[1]] as Point2D)),
        ]);
      }
      const lp: Stroke2D = [[0.36, yHi], [0.12, centerY], [0.36, yLo]];
      const rpX = 0.48 + totalInnerW + 0.12;
      const rp: Stroke2D = [[rpX, yHi], [rpX + 0.24, centerY], [rpX, yLo]];
      return new MathBox(rpX + 0.36, yHi, yLo, [
        lp,
        rp,
        ...inner.map((st) => st.map((p) => [p[0] + 0.48, p[1]] as Point2D)),
      ]);
    }
    return new MathBox(0, 1, 0, []);
  }

  measureMath(expr: string, scaleMult = 1.0, displayMode = false) {
    const ast = new LatexMathParser(expr).parse();
    const box = this.buildMathBox(ast, displayMode);
    const h = this.xHeight * scaleMult;
    const slantK = Math.tan((Math.min(14, this.style.slantDeg * 0.55) * Math.PI) / 180);
    const extraX = Math.max(0, box.ascent * slantK);
    const wMm = (box.width + extraX) * this.style.xScale * h;
    return { box, wMm, ascMm: box.ascent * h, descMm: box.descent * h };
  }

  renderMathBox(box: MathBox, startX: number, baselineY: number, scaleMult = 1.0): Stroke2D[] {
    const slantRad = (Math.min(14, this.style.slantDeg * 0.55) * Math.PI) / 180;
    const v = this.variation * 0.6;
    const out: Stroke2D[] = [];
    for (const st of box.strokes) {
      if (st.length < 2) continue;
      const pts = st.map((p) =>
        this.transformPoint(
          [p[0] + this.rng.gauss(0, this.style.jitterAmp * 0.35 * v), p[1] + this.rng.gauss(0, this.style.jitterAmp * 0.35 * v)],
          startX,
          baselineY,
          1,
          1,
          slantRad,
          scaleMult,
        ),
      );
      out.push(simplifyMinDist(centripetalCatmullRomChain(pts, 0.28)));
    }
    return out;
  }
}

// ================= MARKDOWN & DOCUMENT PARSER =================
interface InlineToken {
  kind: 'word' | 'math';
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  underline?: boolean;
  mathBox?: MathBox;
  widthMm: number;
  ascentMm: number;
  descentMm: number;
}

interface DocBlock {
  kind: 'blank' | 'hr' | 'math_block' | 'heading' | 'quote' | 'list_item' | 'code_block' | 'paragraph';
  level?: number;
  prefix?: string;
  tokens: InlineToken[];
  rawText?: string;
}

const INLINE_RE =
  /(\$\$.+?\$\$|\$(?!\s)(?:\\.|[^$\n])+?(?<!\s)\$|\\\(.*?\\\)|`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_|\[[^\]\n]+\]\([^\)\n]+\))/g;

function tokenizeInline(text: string, enableMd: boolean): InlineToken[] {
  const mkWord = (t: string, extra: Partial<InlineToken> = {}): InlineToken => ({
    kind: 'word',
    text: t,
    widthMm: 0,
    ascentMm: 0,
    descentMm: 0,
    ...extra,
  });
  if (!enableMd) {
    return text.split(/\s+/).filter(Boolean).map((w) => mkWord(w));
  }
  const tokens: InlineToken[] = [];
  let pos = 0;
  let match: RegExpExecArray | null;
  INLINE_RE.lastIndex = 0;
  while ((match = INLINE_RE.exec(text)) !== null) {
    if (match.index > pos) {
      for (const w of text.slice(pos, match.index).split(/\s+/).filter(Boolean)) tokens.push(mkWord(w));
    }
    const seg = match[0];
    if (seg.startsWith('$$') && seg.endsWith('$$')) {
      tokens.push({ kind: 'math', text: seg.slice(2, -2).trim(), widthMm: 0, ascentMm: 0, descentMm: 0 });
    } else if (seg.startsWith('$') && seg.endsWith('$')) {
      tokens.push({ kind: 'math', text: seg.slice(1, -1).trim(), widthMm: 0, ascentMm: 0, descentMm: 0 });
    } else if (seg.startsWith('\\(') && seg.endsWith('\\)')) {
      tokens.push({ kind: 'math', text: seg.slice(2, -2).trim(), widthMm: 0, ascentMm: 0, descentMm: 0 });
    } else if (seg.startsWith('`')) {
      for (const w of seg.slice(1, -1).split(/\s+/).filter(Boolean)) tokens.push(mkWord(w, { code: true }));
    } else if (seg.startsWith('**') || seg.startsWith('__')) {
      for (const w of seg.slice(2, -2).split(/\s+/).filter(Boolean)) tokens.push(mkWord(w, { bold: true }));
    } else if (seg.startsWith('*') || seg.startsWith('_')) {
      for (const w of seg.slice(1, -1).split(/\s+/).filter(Boolean)) tokens.push(mkWord(w, { italic: true }));
    } else if (seg.startsWith('[') && seg.includes('](')) {
      const label = seg.slice(1, seg.indexOf(']('));
      for (const w of label.split(/\s+/).filter(Boolean)) tokens.push(mkWord(w, { underline: true }));
    }
    pos = match.index + seg.length;
  }
  if (pos < text.length) {
    for (const w of text.slice(pos).split(/\s+/).filter(Boolean)) tokens.push(mkWord(w));
  }
  return tokens;
}

function parseMarkdownDocument(text: string, enableMd: boolean): DocBlock[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (!enableMd) {
    return lines.map((ln) => {
      const st = ln.trim();
      return st ? { kind: 'paragraph', tokens: tokenizeInline(st, false) } : { kind: 'blank', tokens: [] };
    });
  }
  const blocks: DocBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const stripped = lines[i].trim();
    if (!stripped) {
      blocks.push({ kind: 'blank', tokens: [] });
      i++;
      continue;
    }
    if (stripped.startsWith('```')) {
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        const cl = lines[i].trim();
        if (cl) {
          blocks.push({
            kind: 'code_block',
            tokens: cl.split(/\s+/).filter(Boolean).map((w) => ({
              kind: 'word', text: w, code: true, widthMm: 0, ascentMm: 0, descentMm: 0,
            })),
          });
        } else blocks.push({ kind: 'blank', tokens: [] });
        i++;
      }
      i++;
      continue;
    }
    if (stripped.startsWith('$$') || stripped.startsWith('\\[')) {
      const endTok = stripped.startsWith('$$') ? '$$' : '\\]';
      if (stripped.length > 2 && stripped.endsWith(endTok)) {
        blocks.push({ kind: 'math_block', rawText: stripped.slice(2, -endTok.length).trim(), tokens: [] });
        i++;
        continue;
      }
      const buf = [stripped.slice(2)];
      i++;
      while (i < lines.length) {
        const s2 = lines[i].trim();
        if (s2.endsWith(endTok)) {
          buf.push(s2.slice(0, -endTok.length));
          i++;
          break;
        }
        buf.push(s2);
        i++;
      }
      blocks.push({ kind: 'math_block', rawText: buf.join(' ').trim(), tokens: [] });
      continue;
    }
    if (/^([-*_])\1{2,}$/.test(stripped)) {
      blocks.push({ kind: 'hr', tokens: [] });
      i++;
      continue;
    }
    const hm = stripped.match(/^(#{1,4})\s+(.+)$/);
    if (hm) {
      blocks.push({ kind: 'heading', level: hm[1].length, tokens: tokenizeInline(hm[2], true) });
      i++;
      continue;
    }
    const qm = stripped.match(/^>\s*(.*)$/);
    if (qm) {
      blocks.push({ kind: 'quote', tokens: tokenizeInline(qm[1], true) });
      i++;
      continue;
    }
    const lm = stripped.match(/^[-*+]\s+(.+)$/);
    if (lm) {
      blocks.push({ kind: 'list_item', prefix: '-', tokens: tokenizeInline(lm[1], true) });
      i++;
      continue;
    }
    const nm = stripped.match(/^(\d+[.)])\s+(.+)$/);
    if (nm) {
      blocks.push({ kind: 'list_item', prefix: nm[1], tokens: tokenizeInline(nm[2], true) });
      i++;
      continue;
    }
    blocks.push({ kind: 'paragraph', tokens: tokenizeInline(stripped, true) });
    i++;
  }
  return blocks;
}

export function resolvePaperGeometry(paper: PaperConfig, printer: PrinterProfile, pageCountGuess = 1) {
  const baseW = paper.widthMm;
  const baseH = paper.heightMm;
  let orientation: 'portrait' | 'landscape' = paper.orientation === 'landscape' ? 'landscape' : 'portrait';
  if (paper.orientation === 'auto') {
    const pOver = Math.max(0, baseW - printer.bedWidthMm) + Math.max(0, baseH - printer.bedHeightMm);
    const lOver = Math.max(0, baseH - printer.bedWidthMm) + Math.max(0, baseW - printer.bedHeightMm);
    orientation = lOver < pOver && pageCountGuess === 1 ? 'landscape' : 'portrait';
  }
  const paperW = orientation === 'portrait' ? baseW : baseH;
  const paperH = orientation === 'portrait' ? baseH : baseW;

  let bedOffsetX = 0;
  let bedOffsetY = 0;
  if (paper.align === 'top-center') {
    bedOffsetX = Math.max(0, (printer.bedWidthMm - paperW) / 2);
    bedOffsetY = printer.bedHeightMm - paperH;
  } else if (paper.align === 'center') {
    bedOffsetX = (printer.bedWidthMm - paperW) / 2;
    bedOffsetY = (printer.bedHeightMm - paperH) / 2;
  }
  return { paperW, paperH, orientation, bedOffsetX, bedOffsetY };
}

export interface TextLayoutPage {
  pageNumber: number;
  paperW: number;
  paperH: number;
  orientation: 'portrait' | 'landscape';
  bedOffsetX: number;
  bedOffsetY: number;
  strokes: Stroke2D[];
  lineCount: number;
}

/**
 * Generates multi-page handwritten strokes from a TextPlotObject,
 * supporting Markdown, 2D LaTeX formulas, custom JSON fonts, and
 * exact notebook grid-line snapping (e.g. 5mm school squared paper).
 */
export function layoutTextObject(
  obj: TextPlotObject,
  paper: PaperConfig,
  printer: PrinterProfile,
  penWidthMm: number,
): TextLayoutPage[] {
  const defaultGlyphs = buildDefaultGlyphs();
  const glyphs = obj.customGlyphs ? { ...defaultGlyphs, ...obj.customGlyphs } : defaultGlyphs;
  const style = BUILTIN_STYLES[obj.fontStyle] ?? BUILTIN_STYLES.school;
  const geom = resolvePaperGeometry(paper, printer);
  const { paperW, paperH, orientation, bedOffsetX, bedOffsetY } = geom;
  const [mTop, mRight, mBottom, mLeft] = paper.margins;

  const usableLeft = Math.max(bedOffsetX + mLeft, printer.safeMinX) + obj.offsetX;
  const usableRight = Math.min(bedOffsetX + paperW - mRight, printer.safeMaxX) + obj.offsetX;
  const usableTop = Math.min(bedOffsetY + paperH - mTop, printer.safeMaxY) + obj.offsetY;
  const usableBottom = Math.max(bedOffsetY + mBottom, printer.safeMinY) + obj.offsetY;
  const textAreaW = Math.max(20, usableRight - usableLeft);

  // When snapToGrid is active, scale xHeight nicely inside the notebook cell
  const stepMm = Math.max(2, paper.gridStepMm || 5);
  const effectiveXHeight =
    paper.snapToGrid && paper.gridType !== 'none'
      ? Math.min(obj.xHeightMm, stepMm * 0.72) * obj.scale
      : obj.xHeightMm * obj.scale;

  const probe = new CursiveEngine(style, glyphs, effectiveXHeight, penWidthMm, obj.variation, obj.seed);
  const blocks = parseMarkdownDocument(obj.text, obj.enableMarkdown);
  const spaceW = style.wordSpace * probe.xHeight;

  interface VLine {
    kind: 'blank' | 'hr' | 'math_block' | 'tokens';
    tokens: InlineToken[];
    scaleMult: number;
    indentMm: number;
    prefix: string;
    isQuote: boolean;
    isH1: boolean;
    isH2: boolean;
    ascentMm: number;
    descentMm: number;
    centered: boolean;
    totalWMm: number;
  }

  const measureToken = (tok: InlineToken, scaleM: number, forceBold = false, forceItalic = false): InlineToken => {
    const t: InlineToken = {
      ...tok,
      bold: tok.bold || forceBold,
      italic: tok.italic || forceItalic,
    };
    if (t.kind === 'math') {
      const m = probe.measureMath(t.text, scaleM, false);
      t.mathBox = m.box;
      t.widthMm = m.wMm;
      t.ascentMm = m.ascMm;
      t.descentMm = m.descMm;
    } else {
      t.widthMm = probe.measureWord(t.text, scaleM, t.code);
      t.ascentMm = 1.85 * probe.xHeight * scaleM;
      t.descentMm = -0.75 * probe.xHeight * scaleM;
    }
    return t;
  };

  const vlines: VLine[] = [];
  for (const blk of blocks) {
    if (blk.kind === 'blank') {
      vlines.push({
        kind: 'blank', tokens: [], scaleMult: 1, indentMm: 0, prefix: '',
        isQuote: false, isH1: false, isH2: false, ascentMm: 0.6 * probe.xHeight, descentMm: 0,
        centered: false, totalWMm: 0,
      });
      continue;
    }
    if (blk.kind === 'hr') {
      vlines.push({
        kind: 'hr', tokens: [], scaleMult: 1, indentMm: 0, prefix: '',
        isQuote: false, isH1: false, isH2: false, ascentMm: 0.9 * probe.xHeight, descentMm: -0.3 * probe.xHeight,
        centered: false, totalWMm: 0,
      });
      continue;
    }
    if (blk.kind === 'math_block') {
      let scaleM = 1.12;
      let m = probe.measureMath(blk.rawText ?? '', scaleM, true);
      if (m.wMm > textAreaW && m.wMm > 1) {
        scaleM *= Math.max(0.55, textAreaW / m.wMm);
        m = probe.measureMath(blk.rawText ?? '', scaleM, true);
      }
      const tok: InlineToken = {
        kind: 'math', text: blk.rawText ?? '', mathBox: m.box,
        widthMm: m.wMm, ascentMm: m.ascMm, descentMm: m.descMm,
      };
      vlines.push({
        kind: 'math_block', tokens: [tok], scaleMult: scaleM, indentMm: 0, prefix: '',
        isQuote: false, isH1: false, isH2: false,
        ascentMm: m.ascMm + 0.35 * probe.xHeight, descentMm: m.descMm - 0.35 * probe.xHeight,
        centered: true, totalWMm: m.wMm,
      });
      continue;
    }

    let scaleM = 1, indentMm = 0, forceBold = false, forceItalic = false, isH1 = false, isH2 = false, isQuote = false;
    if (blk.kind === 'heading') {
      forceBold = true;
      if (blk.level === 1) { scaleM = paper.snapToGrid ? 1.25 : 1.5; isH1 = true; }
      else if (blk.level === 2) { scaleM = paper.snapToGrid ? 1.15 : 1.28; isH2 = true; }
      else scaleM = 1.12;
    } else if (blk.kind === 'list_item') {
      indentMm = paper.snapToGrid ? stepMm * 2 : 2.2 * probe.xHeight;
    } else if (blk.kind === 'quote') {
      indentMm = paper.snapToGrid ? stepMm * 2 : 2.0 * probe.xHeight;
      forceItalic = true;
      isQuote = true;
    } else if (blk.kind === 'code_block') {
      indentMm = paper.snapToGrid ? stepMm : 1.4 * probe.xHeight;
      scaleM = 0.9;
    }

    const availW = Math.max(18, textAreaW - indentMm);
    let curTokens: InlineToken[] = [];
    let curW = 0;
    let firstRow = true;

    for (const rawTok of blk.tokens) {
      const mt = measureToken(rawTok, scaleM, forceBold, forceItalic);
      const sp = spaceW * scaleM;
      const needed = curTokens.length ? curW + sp + mt.widthMm : mt.widthMm;
      if (needed <= availW || !curTokens.length) {
        curTokens.push(mt);
        curW = needed;
      } else {
        vlines.push({
          kind: 'tokens', tokens: curTokens, scaleMult: scaleM, indentMm,
          prefix: firstRow ? blk.prefix ?? '' : '', isQuote, isH1, isH2,
          ascentMm: Math.max(...curTokens.map((t) => t.ascentMm)),
          descentMm: Math.min(...curTokens.map((t) => t.descentMm)),
          centered: false, totalWMm: curW,
        });
        firstRow = false;
        curTokens = [mt];
        curW = mt.widthMm;
      }
    }
    if (curTokens.length) {
      vlines.push({
        kind: 'tokens', tokens: curTokens, scaleMult: scaleM, indentMm,
        prefix: firstRow ? blk.prefix ?? '' : '', isQuote, isH1, isH2,
        ascentMm: Math.max(...curTokens.map((t) => t.ascentMm)),
        descentMm: Math.min(...curTokens.map((t) => t.descentMm)),
        centered: false, totalWMm: curW,
      });
    }
    if (isH1) {
      vlines.push({
        kind: 'blank', tokens: [], scaleMult: 1, indentMm: 0, prefix: '',
        isQuote: false, isH1: false, isH2: false, ascentMm: 0.35 * probe.xHeight, descentMm: 0,
        centered: false, totalWMm: 0,
      });
    }
  }

  // Helper to snap a Y baseline down to the nearest notebook grid line
  const gridBaseY = bedOffsetY + paper.gridOffsetY;
  const gridBaseX = bedOffsetX + paper.gridOffsetX;
  const snapDownToGridY = (y: number): number => {
    const idx = Math.floor((y - gridBaseY) / stepMm);
    return gridBaseY + idx * stepMm + 0.35; // slight nudge above line like real ink
  };
  const snapToGridX = (x: number): number => {
    const idx = Math.round((x - gridBaseX) / stepMm);
    return gridBaseX + idx * stepMm;
  };

  // Paginate
  const pagesRows: Array<Array<{ vl: VLine; baselineY: number }>> = [[]];
  let curY = usableTop;
  const minStep = style.lineSpacing * probe.xHeight;
  const rowPitchMm = (1 + Math.max(0, paper.skipRows)) * stepMm;

  for (const vl of vlines) {
    if (vl.kind === 'blank') {
      if (pagesRows[pagesRows.length - 1].length) {
        curY -= paper.snapToGrid && paper.gridType !== 'none' ? rowPitchMm : Math.max(vl.ascentMm, 0.55 * minStep);
      }
      continue;
    }

    let baselineY: number;
    let stepDown: number;
    const topNeed = Math.max(1.15 * probe.xHeight * vl.scaleMult, vl.ascentMm + 0.15 * probe.xHeight);
    const botNeed = Math.min(-0.55 * probe.xHeight * vl.scaleMult, vl.descentMm - 0.15 * probe.xHeight);

    if (paper.snapToGrid && paper.gridType !== 'none') {
      baselineY = snapDownToGridY(curY - (vl.kind === 'math_block' ? topNeed : stepMm * 0.85));
      const heightCells = Math.max(1, Math.ceil((topNeed - botNeed) / stepMm));
      stepDown = Math.max(rowPitchMm, heightCells * stepMm);
      if (baselineY + botNeed < usableBottom && pagesRows[pagesRows.length - 1].length) {
        pagesRows.push([]);
        curY = usableTop;
        baselineY = snapDownToGridY(curY - (vl.kind === 'math_block' ? topNeed : stepMm * 0.85));
      }
    } else {
      baselineY = curY - topNeed;
      stepDown = Math.max(minStep * vl.scaleMult, topNeed - botNeed + 0.35 * probe.xHeight);
      if (baselineY + botNeed < usableBottom && pagesRows[pagesRows.length - 1].length) {
        pagesRows.push([]);
        curY = usableTop;
        baselineY = curY - topNeed;
      }
    }

    pagesRows[pagesRows.length - 1].push({ vl, baselineY });
    curY = baselineY - stepDown + (paper.snapToGrid && paper.gridType !== 'none' ? stepMm * 0.85 : topNeed);
  }

  // Render strokes
  const engine = new CursiveEngine(style, glyphs, effectiveXHeight, penWidthMm, obj.variation, obj.seed);
  const rngLine = new SeededRng(obj.seed || 42);
  const startLeftX = paper.snapToGrid && paper.gridType !== 'none' ? snapToGridX(usableLeft) : usableLeft;

  const outPages: TextLayoutPage[] = [];
  pagesRows.forEach((rows, pIdx) => {
    const strokes: Stroke2D[] = [];
    const pushSafe = (list: Stroke2D[]) => {
      for (const st of list) {
        const safe = st.map((p) => [
          Math.min(printer.safeMaxX, Math.max(printer.safeMinX, p[0])),
          Math.min(printer.safeMaxY, Math.max(printer.safeMinY, p[1])),
        ] as Point2D);
        if (safe.length >= 2) strokes.push(safe);
      }
    };

    for (const { vl, baselineY } of rows) {
      const linePhase = rngLine.uniform(0, Math.PI * 2);
      if (vl.kind === 'hr') {
        const yHr = baselineY + 0.5 * engine.xHeight;
        pushSafe([
          centripetalCatmullRomChain([
            [startLeftX, yHr],
            [startLeftX + textAreaW * 0.35, yHr + rngLine.gauss(0, 0.2)],
            [startLeftX + textAreaW * 0.7, yHr + rngLine.gauss(0, 0.2)],
            [usableRight, yHr],
          ]),
        ]);
        continue;
      }
      if (vl.isQuote) {
        const qx = startLeftX + 0.7 * engine.xHeight;
        pushSafe([
          centripetalCatmullRomChain([
            [qx, baselineY - 0.35 * engine.xHeight],
            [qx, baselineY + 1.35 * engine.xHeight],
          ]),
        ]);
      }
      if (vl.prefix) {
        const prefX = startLeftX + 0.3 * engine.xHeight;
        if (vl.prefix === '-') {
          const ym = baselineY + 0.45 * engine.xHeight;
          pushSafe([[[prefX, ym], [prefX + 0.7 * engine.xHeight, ym + 0.05]]]);
        } else {
          pushSafe(engine.renderWord(vl.prefix, prefX, baselineY, linePhase, { codeMode: true }));
        }
      }

      let curX = vl.centered
        ? startLeftX + Math.max(0, (textAreaW - vl.totalWMm) * 0.5)
        : startLeftX + vl.indentMm + rngLine.gauss(0, (paper.snapToGrid ? 0.1 : 0.3) * obj.variation);
      const startLineX = curX;

      for (const tok of vl.tokens) {
        if (tok.kind === 'math' && tok.mathBox) {
          pushSafe(engine.renderMathBox(tok.mathBox, curX, baselineY, vl.scaleMult));
          curX += tok.widthMm + spaceW * vl.scaleMult * 0.85;
        } else {
          pushSafe(
            engine.renderWord(tok.text, curX, baselineY, linePhase, {
              scaleMult: vl.scaleMult,
              bold: tok.bold,
              italic: tok.italic,
              codeMode: tok.code,
              underline: tok.underline,
            }),
          );
          curX += tok.widthMm + spaceW * vl.scaleMult * (1 + rngLine.gauss(0, 0.05 * obj.variation));
        }
      }

      if (vl.isH1 && curX > startLineX) {
        const uy = baselineY - 0.35 * engine.xHeight;
        pushSafe([
          centripetalCatmullRomChain([
            [startLineX, uy],
            [(startLineX + curX) * 0.5, uy - 0.06],
            [curX - 0.5, uy + 0.04],
          ]),
        ]);
      }
    }

    outPages.push({
      pageNumber: pIdx + 1,
      paperW,
      paperH,
      orientation,
      bedOffsetX,
      bedOffsetY,
      strokes,
      lineCount: rows.length,
    });
  });

  return outPages.length
    ? outPages
    : [{ pageNumber: 1, paperW, paperH, orientation, bedOffsetX, bedOffsetY, strokes: [], lineCount: 0 }];
}

export function suggestFilenameFromText(text: string, ext = '.gcode', maxWords = 4, maxLen = 42): string {
  const cleaned = text
    .replace(/\[([^\]\n]+)\]\([^\)\n]+\)/g, '$1')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\\/g, ' ');
  const matches = cleaned.match(/[0-9A-Za-zА-Яа-яЁёІіЇїЄєҐґЎў-]+/g) ?? [];
  const words: string[] = [];
  let curLen = 0;
  for (const tok of matches) {
    const w = tok.replace(/^-+|-+$/g, '');
    if (!w) continue;
    if (words.length >= maxWords) break;
    const added = w.length + (words.length ? 1 : 0);
    if (words.length && curLen + added > maxLen) break;
    words.push(w.slice(0, maxLen));
    curLen += added;
  }
  const stem = words.length ? words.join('_') : 'bambu_plot';
  return `${stem}${ext}`;
}
