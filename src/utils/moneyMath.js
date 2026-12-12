/**
 * Decimal-safe integer-scaled financial arithmetic utility.
 * Eliminates IEEE-754 floating-point drift across pricing, discounts,
 * quantity tiers, UOM conversions, and tax calculations.
 */

const ROUNDING_MODES = {
  HALF_UP: 'HALF_UP',
  HALF_EVEN: 'HALF_EVEN',
  UP: 'UP',
  DOWN: 'DOWN',
};

function getScale(decimalPlaces = 2) {
  const dp = Number.isInteger(decimalPlaces) && decimalPlaces >= 0 && decimalPlaces <= 6 ? decimalPlaces : 2;
  return Math.pow(10, dp);
}

/**
 * Round a numeric value to `decimalPlaces` using the specified rounding mode.
 */
function round(value, decimalPlaces = 2, mode = ROUNDING_MODES.HALF_UP) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const scale = getScale(decimalPlaces);
  // Mitigate binary representation noise (e.g., 1.005 * 100 = 100.49999999999999)
  const scaled = Number((num * scale).toPrecision(15));

  let roundedInt;
  switch (mode) {
    case ROUNDING_MODES.HALF_EVEN: {
      const floor = Math.floor(scaled);
      const diff = scaled - floor;
      if (Math.abs(diff - 0.5) < 1e-9) {
        roundedInt = floor % 2 === 0 ? floor : floor + 1;
      } else {
        roundedInt = Math.round(scaled);
      }
      break;
    }
    case ROUNDING_MODES.UP:
      roundedInt = scaled >= 0 ? Math.ceil(scaled - 1e-12) : Math.floor(scaled + 1e-12);
      break;
    case ROUNDING_MODES.DOWN:
      roundedInt = scaled >= 0 ? Math.floor(scaled + 1e-12) : Math.ceil(scaled - 1e-12);
      break;
    case ROUNDING_MODES.HALF_UP:
    default:
      roundedInt = scaled >= 0 ? Math.floor(scaled + 0.5 + 1e-12) : Math.ceil(scaled - 0.5 - 1e-12);
      break;
  }

  const result = roundedInt / scale;
  return Object.is(result, -0) ? 0 : result;
}

function toMinor(value, decimalPlaces = 2, mode = ROUNDING_MODES.HALF_UP) {
  const scale = getScale(decimalPlaces);
  return Math.round(round(value, decimalPlaces, mode) * scale);
}

function fromMinor(minorInt, decimalPlaces = 2) {
  const scale = getScale(decimalPlaces);
  const result = Math.round(Number(minorInt) || 0) / scale;
  return Object.is(result, -0) ? 0 : result;
}

function add(a, b, decimalPlaces = 2, mode = ROUNDING_MODES.HALF_UP) {
  return fromMinor(toMinor(a, decimalPlaces, mode) + toMinor(b, decimalPlaces, mode), decimalPlaces);
}

function sub(a, b, decimalPlaces = 2, mode = ROUNDING_MODES.HALF_UP) {
  return fromMinor(toMinor(a, decimalPlaces, mode) - toMinor(b, decimalPlaces, mode), decimalPlaces);
}

function mul(a, b, decimalPlaces = 2, mode = ROUNDING_MODES.HALF_UP) {
  const na = Number(a) || 0;
  const nb = Number(b) || 0;
  return round(na * nb, decimalPlaces, mode);
}

function div(a, b, decimalPlaces = 2, mode = ROUNDING_MODES.HALF_UP) {
  const na = Number(a) || 0;
  const nb = Number(b);
  if (!Number.isFinite(nb) || nb === 0) return 0;
  return round(na / nb, decimalPlaces, mode);
}

function percentOf(amount, percent, decimalPlaces = 2, mode = ROUNDING_MODES.HALF_UP) {
  return round(((Number(amount) || 0) * (Number(percent) || 0)) / 100, decimalPlaces, mode);
}

function sum(values = [], decimalPlaces = 2, mode = ROUNDING_MODES.HALF_UP) {
  const totalMinor = values.reduce((acc, v) => acc + toMinor(v, decimalPlaces, mode), 0);
  return fromMinor(totalMinor, decimalPlaces);
}

function clampMin(value, minVal = 0, decimalPlaces = 2, mode = ROUNDING_MODES.HALF_UP) {
  const v = round(value, decimalPlaces, mode);
  return v < minVal ? minVal : v;
}

/**
 * Compute tax for a net or gross amount.
 * - Exclusive: tax = amount * rate / 100, total = amount + tax
 * - Inclusive: net = amount / (1 + rate / 100), tax = amount - net, total = amount
 */
function calculateTax(amount, taxRate, { taxInclusive = false, decimalPlaces = 2, roundingMode = ROUNDING_MODES.HALF_UP } = {}) {
  const amt = round(amount, decimalPlaces, roundingMode);
  const rate = Math.max(0, Number(taxRate) || 0);
  if (rate === 0 || amt <= 0) {
    return { netAmount: amt, taxAmount: 0, grossAmount: amt };
  }
  if (taxInclusive) {
    const netAmount = round(amt / (1 + rate / 100), decimalPlaces, roundingMode);
    const taxAmount = sub(amt, netAmount, decimalPlaces, roundingMode);
    return { netAmount, taxAmount, grossAmount: amt };
  }
  const taxAmount = percentOf(amt, rate, decimalPlaces, roundingMode);
  const grossAmount = add(amt, taxAmount, decimalPlaces, roundingMode);
  return { netAmount: amt, taxAmount, grossAmount };
}

module.exports = {
  ROUNDING_MODES,
  round,
  toMinor,
  fromMinor,
  add,
  sub,
  mul,
  div,
  percentOf,
  sum,
  clampMin,
  calculateTax,
};
