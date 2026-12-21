/** An easing curve: `0..1` time in, eased progress out. */
export type EaseFunction = (t: number) => number;

/**
 * An ease: a function, or a name in the GSAP style the engine has always
 * accepted, so configs written for gsap keep working unchanged.
 *
 * Names: `none` / `linear`, `power0`-`power4` (aliases `quad`, `cubic`,
 * `quart`, `quint`, `strong`), `sine`, `expo`, `circ`, `back`, `elastic`,
 * `bounce`, each with `.in`, `.out` or `.inOut` (a bare name is `.out`),
 * plus `steps(n)`. `back` takes an overshoot (`back.out(1.7)`), `elastic` an
 * amplitude and period (`elastic.out(1, 0.3)`).
 */
export type Ease = string | EaseFunction;

/** The ease a tween runs on when it names none. GSAP's default, kept for the same feel. */
export const DEFAULT_EASE = 'power1.out';

type Family = (params: number[]) => { in?: EaseFunction; out?: EaseFunction; inOut?: EaseFunction };

const linear: EaseFunction = (t) => t;

function power(exponent: number): Family {
  return () => ({ in: (t) => t ** exponent });
}

/** From an in-curve, the matching out and in-out curves. */
function outOf(easeIn: EaseFunction): EaseFunction {
  return (t) => 1 - easeIn(1 - t);
}
function inOutOf(easeIn: EaseFunction): EaseFunction {
  return (t) => (t < 0.5 ? easeIn(t * 2) / 2 : 1 - easeIn((1 - t) * 2) / 2);
}
function inOutFromOut(easeOut: EaseFunction): EaseFunction {
  return (t) => (t < 0.5 ? (1 - easeOut(1 - t * 2)) / 2 : 0.5 + easeOut((t - 0.5) * 2) / 2);
}

const bounceOut: EaseFunction = (t) => {
  const n = 7.5625;
  const d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
};

function elasticOut(amplitude: number, period: number): EaseFunction {
  const a = amplitude >= 1 ? amplitude : 1;
  const p = period / (amplitude < 1 ? amplitude : 1);
  const shift = (p / (2 * Math.PI)) * (Math.asin(1 / a) || 0);
  const w = (2 * Math.PI) / p;
  return (t) => (t === 1 ? 1 : a * 2 ** (-10 * t) * Math.sin((t - shift) * w) + 1);
}

const FAMILIES: Record<string, Family> = {
  power0: () => ({ in: linear, out: linear, inOut: linear }),
  power1: power(2),
  power2: power(3),
  power3: power(4),
  power4: power(5),
  quad: power(2),
  cubic: power(3),
  quart: power(4),
  quint: power(5),
  strong: power(5),
  sine: () => ({ in: (t) => 1 - Math.cos((t * Math.PI) / 2) }),
  expo: () => ({ in: (t) => (t ? 2 ** (10 * (t - 1)) : 0) }),
  circ: () => ({ in: (t) => -(Math.sqrt(1 - t * t) - 1) }),
  back: ([overshoot = 1.70158]) => ({ in: (t) => t * t * ((overshoot + 1) * t - overshoot) }),
  bounce: () => ({ out: bounceOut }),
  elastic: ([amplitude = 1, period]) => {
    const out = elasticOut(amplitude, period ?? 0.3);
    return { out, in: (t) => 1 - out(1 - t), inOut: inOutFromOut(elasticOut(amplitude, period ?? 0.45)) };
  },
};

const NAME = /^([a-z]+[0-9]?)(?:\.(in|out|inOut))?(?:\(([^)]*)\))?$/;
/** gsap 2's names, which gsap 3 still reads: `Power2.easeOut`, `Linear.easeNone`. */
const LEGACY = /^([A-Z][a-z]+[0-9]?)\.ease(In|Out|InOut|None)$/;

const cache = new Map<string, EaseFunction>();

function unknownEase(name: string, why: string): Error {
  return new Error(
    `unknown ease '${name}': ${why}. Use a function, 'none', 'steps(n)', or one of ` +
      `${Object.keys(FAMILIES).join(', ')} with .in, .out or .inOut (e.g. 'power2.out').`,
  );
}

function parse(name: string): EaseFunction {
  const trimmed = name.trim();
  if (trimmed === 'none' || trimmed === 'linear') return linear;
  const steps = /^steps\(\s*(\d+)\s*\)$/.exec(trimmed);
  if (steps) {
    const n = Number(steps[1]);
    if (!(n > 0)) throw unknownEase(name, 'steps(n) needs n of 1 or more');
    return (t) => (t >= 1 ? 1 : Math.floor(t * n) / n);
  }
  const legacy = LEGACY.exec(trimmed);
  if (legacy) {
    const [, family, type] = legacy;
    const lower = family!.toLowerCase();
    if (type === 'None' || lower === 'linear') return linear;
    return parse(`${lower}.${type === 'InOut' ? 'inOut' : type!.toLowerCase()}`);
  }
  const match = NAME.exec(trimmed);
  if (!match) throw unknownEase(name, 'not a name the engine can read');
  const [, family, type = 'out', rawParams] = match;
  const build = FAMILIES[family!];
  if (!build) throw unknownEase(name, `no ease family '${family}'`);
  const params = rawParams ? rawParams.split(',').map((p) => Number(p.trim())) : [];
  if (params.some((p) => !Number.isFinite(p))) throw unknownEase(name, 'its parameters must be numbers');
  const curves = build(params);
  const easeIn = curves.in ?? (curves.out ? (t: number) => 1 - curves.out!(1 - t) : undefined);
  if (!easeIn) throw unknownEase(name, 'no curve');
  if (type === 'in') return easeIn;
  if (type === 'out') return curves.out ?? outOf(easeIn);
  return curves.inOut ?? inOutOf(easeIn);
}

/** The function behind an {@link Ease}. Throws on a name it cannot read, naming what it can. */
export function resolveEase(ease: Ease | undefined): EaseFunction {
  if (typeof ease === 'function') return ease;
  const name = ease ?? DEFAULT_EASE;
  let fn = cache.get(name);
  if (!fn) {
    fn = parse(name);
    cache.set(name, fn);
  }
  return fn;
}

/** Samples in a baked ease table: the curve is read by linear interpolation between them. */
export const EASE_TABLE_SIZE = 1024;

/** How far a baked table may be off its curve; a curve the table cannot follow this closely is called directly. */
export const EASE_TABLE_TOLERANCE = 1e-4;

/**
 * @internal An ease ready for a tween's hot loop: a baked table of
 * {@link EASE_TABLE_SIZE} + 1 samples where the curve is smooth enough to
 * read by interpolation, or the function itself (`steps(n)`, `bounce`,
 * `circ` and functions you pass, which are called as they are).
 */
export interface BakedEase {
  readonly table: Float64Array | null;
  readonly fn: EaseFunction;
}

const baked = new Map<string, BakedEase>();

/**
 * @internal Bake `ease` once per name. When it bakes a table it measures it:
 * at the middle of every gap between samples, where a straight line strays
 * furthest from a smooth curve, the table must be within
 * {@link EASE_TABLE_TOLERANCE} of the curve, or it is thrown away and the
 * curve is called directly. `0` and `1` are exact either way. So `expo`,
 * sharp `elastic` settings and the like stay exact, and the common curves
 * (`power`, `sine`, `back`) read from a table. Never baked: `steps(n)` (a
 * jump a straight line would smear), `bounce` (kinks where it hits the floor)
 * and `circ` (vertical at its ends).
 */
export function bakeEase(ease: Ease | undefined): BakedEase {
  if (typeof ease === 'function') return { table: null, fn: ease };
  const name = ease ?? DEFAULT_EASE;
  let entry = baked.get(name);
  if (!entry) {
    const fn = resolveEase(name);
    let table: Float64Array | null = null;
    if (!/^\s*(steps\(|circ|bounce)/.test(name)) {
      table = new Float64Array(EASE_TABLE_SIZE + 2);
      for (let i = 0; i <= EASE_TABLE_SIZE; i++) table[i] = fn(i / EASE_TABLE_SIZE);
      table[0] = fn(0);
      table[EASE_TABLE_SIZE] = fn(1);
      // One spare sample so a read at exactly 1 needs no bounds check.
      table[EASE_TABLE_SIZE + 1] = table[EASE_TABLE_SIZE]!;
      for (let i = 0; i < EASE_TABLE_SIZE; i++) {
        const mid = fn((i + 0.5) / EASE_TABLE_SIZE);
        if (Math.abs((table[i]! + table[i + 1]!) / 2 - mid) > EASE_TABLE_TOLERANCE) {
          table = null;
          break;
        }
      }
    }
    entry = { table, fn };
    baked.set(name, entry);
  }
  return entry;
}

/**
 * @internal Check every ease a config names, where the config is accepted:
 * any `ease` or `...Ease` string field, at any depth. A bad name thrown here
 * points at the config; read later, in the middle of a spin, it would throw
 * inside a phase and land the reels before their result.
 */
export function checkEases(config: unknown, where: string): void {
  walkEases(config, where, new Set());
}

function walkEases(value: unknown, path: string, seen: Set<object>): void {
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) walkEases(value[i], `${path}[${i}]`, seen);
    return;
  }
  // Only plain config objects: a class instance (a symbol, a display object) is not config.
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return;
  for (const key of Object.keys(value)) {
    const field = (value as Record<string, unknown>)[key];
    if ((key === 'ease' || key.endsWith('Ease')) && typeof field === 'string') {
      try {
        resolveEase(field);
      } catch (err) {
        throw new Error(`${path}.${key}: ${(err as Error).message}`);
      }
    } else {
      walkEases(field, `${path}.${key}`, seen);
    }
  }
}
