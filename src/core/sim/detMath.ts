/**
 * Deterministic maths for simulation code.
 *
 * Multiplayer runs the same simulation in every player's browser (lockstep), so every
 * result must be bit-identical in V8, SpiderMonkey and JavaScriptCore. The basic IEEE
 * operations (+ - * /, Math.sqrt, Math.floor, Math.round, ...) are; the transcendental
 * functions (Math.sin, cos, exp, hypot, atan2, pow, `**`) are only approximated by the
 * spec and differ between engines. Simulation code uses the helpers below instead; the
 * architecture lint (`scripts/check-architecture.mjs`) rejects the banned functions.
 *
 * Number formatting for simulation text (notices, the newspaper, advisors) also lives here:
 * `toLocaleString` depends on the browser's ICU data.
 */

/** Steps in a full turn for integer angles. Angle k points at (cosA(k), sinA(k)). */
export const ANGLE_STEPS = 256;

/** sin(k · 2π / 256) for k = 0..64 (a quarter wave), fixed decimal constants. */
const QUARTER_SIN: readonly number[] = [
  0, 0.024541228522912288, 0.049067674327418015, 0.073564563599667426, 0.098017140329560604, 0.1224106751992162,
  0.14673047445536175, 0.17096188876030122, 0.19509032201612825, 0.2191012401568698, 0.24298017990326387,
  0.26671275747489837, 0.29028467725446233, 0.31368174039889152, 0.33688985339222005, 0.35989503653498811,
  0.38268343236508978, 0.40524131400498986, 0.42755509343028208, 0.44961132965460654, 0.47139673682599764,
  0.49289819222978404, 0.51410274419322166, 0.53499761988709715, 0.55557023301960218, 0.57580819141784534,
  0.59569930449243336, 0.61523159058062682, 0.63439328416364549, 0.65317284295377676, 0.67155895484701833,
  0.68954054473706683, 0.70710678118654746, 0.72424708295146689, 0.74095112535495911, 0.75720884650648457,
  0.77301045336273688, 0.78834642762660623, 0.80320753148064483, 0.81758481315158371, 0.83146961230254524,
  0.84485356524970701, 0.85772861000027212, 0.87008699110871135, 0.88192126434835494, 0.89322430119551532,
  0.90398929312344334, 0.91420975570353069, 0.92387953251128674, 0.93299279883473885, 0.94154406518302081,
  0.94952818059303667, 0.95694033573220894, 0.96377606579543984, 0.97003125319454397, 0.97570213003852857,
  0.98078528040323043, 0.98527764238894122, 0.98917650996478101, 0.99247953459870997, 0.99518472667219682,
  0.99729045667869021, 0.99879545620517241, 0.99969881869620425, 1,
];

/** The full 256-entry sine table, built from the quarter wave by symmetry (no arithmetic on the values). */
const SIN_TABLE: Float64Array = (() => {
  const t = new Float64Array(ANGLE_STEPS);
  for (let k = 0; k < ANGLE_STEPS; k++) {
    const q = k & 127;
    const v = q <= 64 ? QUARTER_SIN[q]! : QUARTER_SIN[128 - q]!;
    t[k] = k < 128 ? v : -v;
  }
  return t;
})();

/** Wraps any integer to 0..255. */
export function wrapAngle(k: number): number {
  return ((Math.round(k) % ANGLE_STEPS) + ANGLE_STEPS) % ANGLE_STEPS;
}

/** Sine of an integer angle (256 steps per turn). */
export function sinA(k: number): number {
  return SIN_TABLE[wrapAngle(k)]!;
}

/** Cosine of an integer angle (256 steps per turn). */
export function cosA(k: number): number {
  return SIN_TABLE[wrapAngle(k + 64)]!;
}

/**
 * Integer angle closest to the direction (dx, dy): the table entry with the largest dot
 * product, ties to the lower angle. A deterministic stand-in for Math.atan2.
 */
export function angleOf(dx: number, dy: number): number {
  let best = 0;
  let bestDot = -Infinity;
  for (let k = 0; k < ANGLE_STEPS; k++) {
    const d = dx * SIN_TABLE[(k + 64) & 255]! + dy * SIN_TABLE[k]!;
    if (d > bestDot) {
      bestDot = d;
      best = k;
    }
  }
  return best;
}

/** Converts radians to the nearest integer angle step (for tuning constants written in radians). */
export function radiansToSteps(rad: number): number {
  return (rad * ANGLE_STEPS) / 6.283185307179586;
}

/** Smooth sine of a fractional turn count (1 = full circle): linear interpolation of the table. */
export function sinTurns(turns: number): number {
  const p = turns * ANGLE_STEPS;
  const k = Math.floor(p);
  const f = p - k;
  const a = SIN_TABLE[((k % ANGLE_STEPS) + ANGLE_STEPS) % ANGLE_STEPS]!;
  const b = SIN_TABLE[(((k + 1) % ANGLE_STEPS) + ANGLE_STEPS) % ANGLE_STEPS]!;
  return a + (b - a) * f;
}

/** Smooth cosine of a fractional turn count. */
export function cosTurns(turns: number): number {
  return sinTurns(turns + 0.25);
}

const LN2_HI = 0.6931471803691238;
const LN2_LO = 1.9082149292705877e-10;

/**
 * e^x from basic arithmetic only (range reduction by ln 2 and a degree-13 Taylor polynomial),
 * accurate to a few ulp over the range the simulation uses. Deterministic in every engine.
 */
export function expDet(x: number): number {
  if (x !== x) return x;
  if (x > 700) return Infinity;
  if (x < -700) return 0;
  const k = Math.round(x / 0.6931471805599453);
  const r = x - k * LN2_HI - k * LN2_LO;
  let p = 1;
  for (let n = 13; n >= 1; n--) p = 1 + (p * r) / n;
  let scale = 1;
  if (k > 0) for (let j = 0; j < k; j++) scale *= 2;
  else for (let j = 0; j < -k; j++) scale *= 0.5;
  return p * scale;
}

/** Squared distance, for comparisons that would otherwise need Math.hypot. */
export function dist2(dx: number, dy: number): number {
  return dx * dx + dy * dy;
}

/** Euclidean distance (Math.sqrt is correctly rounded everywhere; Math.hypot is not). */
export function dist(dx: number, dy: number): number {
  return Math.sqrt(dx * dx + dy * dy);
}

/** `1234567` → `1,234,567`, rounded to an integer, independent of the browser's locale data. */
export function formatInt(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  const v = Math.round(n);
  const neg = v < 0;
  const digits = String(Math.abs(v));
  let out = '';
  for (let k = 0; k < digits.length; k++) {
    if (k > 0 && (digits.length - k) % 3 === 0) out += ',';
    out += digits[k];
  }
  return neg ? `-${out}` : out;
}

/** `¤1,234` / `-¤1,234`. */
export function formatMoney(n: number): string {
  return (n < 0 ? '-¤' : '¤') + formatInt(Math.abs(n));
}
