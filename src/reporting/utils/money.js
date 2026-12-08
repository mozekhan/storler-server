/**
 * Decimal-safe monetary and ratio utilities for Storler BI.
 * Avoids IEEE-754 binary floating-point drift by operating in scaled
 * minor units where appropriate and clamping precision cleanly.
 */

const CURRENCY_DECIMALS = {
  NGN: 2,
  USD: 2,
  EUR: 2,
  GBP: 2,
  GHS: 2,
  KES: 2,
  ZAR: 2,
  JPY: 0,
};

function getDecimals(currency = 'NGN') {
  return CURRENCY_DECIMALS[String(currency || 'NGN').toUpperCase()] ?? 2;
}

function roundMoney(value, currency = 'NGN') {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const decimals = getDecimals(currency);
  const factor = Math.pow(10, decimals);
  return Math.round((num + Number.EPSILON) * factor) / factor;
}

function toMinorUnits(value, currency = 'NGN') {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const factor = Math.pow(10, getDecimals(currency));
  return Math.round((num + Number.EPSILON) * factor);
}

function fromMinorUnits(minor, currency = 'NGN') {
  const num = Number(minor);
  if (!Number.isFinite(num)) return 0;
  const factor = Math.pow(10, getDecimals(currency));
  return roundMoney(num / factor, currency);
}

function sumMoney(values = [], currency = 'NGN') {
  let totalMinor = 0;
  for (const v of values) {
    totalMinor += toMinorUnits(v, currency);
  }
  return fromMinorUnits(totalMinor, currency);
}

function addMoney(a, b, currency = 'NGN') {
  return fromMinorUnits(toMinorUnits(a, currency) + toMinorUnits(b, currency), currency);
}

function subMoney(a, b, currency = 'NGN') {
  return fromMinorUnits(toMinorUnits(a, currency) - toMinorUnits(b, currency), currency);
}

function mulMoney(amount, qty, currency = 'NGN') {
  const a = toMinorUnits(amount, currency);
  const q = Number(qty);
  if (!Number.isFinite(q)) return 0;
  return fromMinorUnits(Math.round(a * q), currency);
}

function divSafe(numerator, denominator, precision = 4) {
  const num = Number(numerator);
  const den = Number(denominator);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return 0;
  const factor = Math.pow(10, precision);
  return Math.round((num / den) * factor) / factor;
}

function safePercentage(part, total, precision = 2) {
  const p = Number(part);
  const t = Number(total);
  if (!Number.isFinite(p) || !Number.isFinite(t) || t === 0) return 0;
  const factor = Math.pow(10, precision);
  return Math.round(((p / t) * 100) * factor) / factor;
}

/**
 * Computes period-over-period growth safely without NaN or Infinity.
 */
function calculateGrowth(currentValue, previousValue, currency = 'NGN') {
  const current = roundMoney(currentValue, currency);
  const previous = roundMoney(previousValue, currency);
  const absoluteDifference = subMoney(current, previous, currency);

  let percentageChange = null;
  if (previous > 0) {
    percentageChange = safePercentage(absoluteDifference, previous, 2);
  } else if (previous === 0 && current === 0) {
    percentageChange = 0;
  } else if (previous === 0 && current > 0) {
    percentageChange = 100;
  } else if (previous < 0) {
    percentageChange = safePercentage(absoluteDifference, Math.abs(previous), 2);
  }

  let trend = 'flat';
  if (absoluteDifference > 0) trend = 'up';
  else if (absoluteDifference < 0) trend = 'down';

  return {
    actual: current,
    previous,
    absoluteDifference,
    percentageChange,
    trend,
  };
}

/**
 * Ensures consolidated records are not blindly summed across mismatched currencies
 * unless converted via an explicit exchangeRate.
 */
function resolveReportingAmount(amount, recordCurrency, targetCurrency, exchangeRate = 1) {
  const val = Number(amount) || 0;
  const src = String(recordCurrency || targetCurrency || 'NGN').toUpperCase();
  const dst = String(targetCurrency || 'NGN').toUpperCase();
  if (src === dst) return roundMoney(val, dst);
  const rate = Number(exchangeRate);
  if (Number.isFinite(rate) && rate > 0 && rate !== 1) {
    return roundMoney(val * rate, dst);
  }
  return { unsupportedConversion: true, sourceCurrency: src, targetCurrency: dst, rawAmount: val };
}

module.exports = {
  getDecimals,
  roundMoney,
  toMinorUnits,
  fromMinorUnits,
  sumMoney,
  addMoney,
  subMoney,
  mulMoney,
  divSafe,
  safePercentage,
  calculateGrowth,
  resolveReportingAmount,
};
