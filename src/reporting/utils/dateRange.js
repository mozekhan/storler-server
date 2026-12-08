const { AppError } = require('../../middleware/errorHandler');

const MAX_RANGE_DAYS = 731; // 2 years safety bound for synchronous analytical queries

const VALID_PERIODS = [
  'today',
  'yesterday',
  'this_week',
  'last_week',
  'this_month',
  'last_month',
  'this_quarter',
  'last_quarter',
  'this_year',
  'last_year',
  'last_7_days',
  'last_30_days',
  'last_90_days',
  'custom',
];

function getTimeZoneOffsetMs(date, timeZone = 'Africa/Lagos') {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(date);
    const map = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = Number(p.value);
    }
    const tzAsUtc = Date.UTC(
      map.year,
      (map.month || 1) - 1,
      map.day || 1,
      map.hour === 24 ? 0 : map.hour || 0,
      map.minute || 0,
      map.second || 0,
    );
    return tzAsUtc - date.getTime();
  } catch {
    return 0;
  }
}

function getLocalParts(date, timeZone = 'Africa/Lagos') {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
    }).formatToParts(date);
    const map = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = p.value;
    }
    return {
      year: Number(map.year),
      month: Number(map.month),
      day: Number(map.day),
    };
  } catch {
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
    };
  }
}

function makeTzDate(year, month, day, endOfDay = false, timeZone = 'Africa/Lagos') {
  const approxUtc = new Date(
    Date.UTC(
      year,
      month - 1,
      day,
      endOfDay ? 23 : 0,
      endOfDay ? 59 : 0,
      endOfDay ? 59 : 0,
      endOfDay ? 999 : 0,
    ),
  );
  const offset = getTimeZoneOffsetMs(approxUtc, timeZone);
  return new Date(approxUtc.getTime() - offset);
}

function parseDateInput(input, endOfDay = false, timeZone = 'Africa/Lagos') {
  if (!input) return null;
  if (input instanceof Date) return input;
  const str = String(input).trim();
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  if (ymd) {
    return makeTzDate(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]), endOfDay, timeZone);
  }
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError(`Invalid date parameter: ${str}`, 400);
  }
  return parsed;
}

/**
 * Resolves reporting date range using the business's configured timezone.
 */
function resolveDateRange(
  { period = 'this_month', startDate, endDate, compare = 'previous', compareStartDate, compareEndDate } = {},
  timeZone = 'Africa/Lagos',
) {
  const now = new Date();
  const local = getLocalParts(now, timeZone);
  let start;
  let end;
  let resolvedPeriod = period;

  if (startDate || endDate) {
    resolvedPeriod = 'custom';
    start = startDate
      ? parseDateInput(startDate, false, timeZone)
      : makeTzDate(local.year, local.month, 1, false, timeZone);
    end = endDate
      ? parseDateInput(endDate, true, timeZone)
      : makeTzDate(local.year, local.month, local.day, true, timeZone);
  } else {
    const todayUtc = new Date(Date.UTC(local.year, local.month - 1, local.day));
    const dow = todayUtc.getUTCDay(); // 0=Sun..6=Sat
    const mondayShift = dow === 0 ? 6 : dow - 1;

    switch (resolvedPeriod) {
      case 'today':
        start = makeTzDate(local.year, local.month, local.day, false, timeZone);
        end = makeTzDate(local.year, local.month, local.day, true, timeZone);
        break;
      case 'yesterday': {
        const y = new Date(todayUtc.getTime() - 86400000);
        start = makeTzDate(y.getUTCFullYear(), y.getUTCMonth() + 1, y.getUTCDate(), false, timeZone);
        end = makeTzDate(y.getUTCFullYear(), y.getUTCMonth() + 1, y.getUTCDate(), true, timeZone);
        break;
      }
      case 'this_week': {
        const mon = new Date(todayUtc.getTime() - mondayShift * 86400000);
        start = makeTzDate(mon.getUTCFullYear(), mon.getUTCMonth() + 1, mon.getUTCDate(), false, timeZone);
        end = makeTzDate(local.year, local.month, local.day, true, timeZone);
        break;
      }
      case 'last_week': {
        const thisMon = new Date(todayUtc.getTime() - mondayShift * 86400000);
        const lastMon = new Date(thisMon.getTime() - 7 * 86400000);
        const lastSun = new Date(thisMon.getTime() - 86400000);
        start = makeTzDate(lastMon.getUTCFullYear(), lastMon.getUTCMonth() + 1, lastMon.getUTCDate(), false, timeZone);
        end = makeTzDate(lastSun.getUTCFullYear(), lastSun.getUTCMonth() + 1, lastSun.getUTCDate(), true, timeZone);
        break;
      }
      case 'last_7_days': {
        const s = new Date(todayUtc.getTime() - 6 * 86400000);
        start = makeTzDate(s.getUTCFullYear(), s.getUTCMonth() + 1, s.getUTCDate(), false, timeZone);
        end = makeTzDate(local.year, local.month, local.day, true, timeZone);
        break;
      }
      case 'last_30_days': {
        const s = new Date(todayUtc.getTime() - 29 * 86400000);
        start = makeTzDate(s.getUTCFullYear(), s.getUTCMonth() + 1, s.getUTCDate(), false, timeZone);
        end = makeTzDate(local.year, local.month, local.day, true, timeZone);
        break;
      }
      case 'last_90_days': {
        const s = new Date(todayUtc.getTime() - 89 * 86400000);
        start = makeTzDate(s.getUTCFullYear(), s.getUTCMonth() + 1, s.getUTCDate(), false, timeZone);
        end = makeTzDate(local.year, local.month, local.day, true, timeZone);
        break;
      }
      case 'last_month': {
        const prevMonth = local.month === 1 ? 12 : local.month - 1;
        const prevYear = local.month === 1 ? local.year - 1 : local.year;
        const lastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
        start = makeTzDate(prevYear, prevMonth, 1, false, timeZone);
        end = makeTzDate(prevYear, prevMonth, lastDay, true, timeZone);
        break;
      }
      case 'this_quarter': {
        const qStartMonth = Math.floor((local.month - 1) / 3) * 3 + 1;
        start = makeTzDate(local.year, qStartMonth, 1, false, timeZone);
        end = makeTzDate(local.year, local.month, local.day, true, timeZone);
        break;
      }
      case 'last_quarter': {
        let qStartMonth = Math.floor((local.month - 1) / 3) * 3 + 1 - 3;
        let qYear = local.year;
        if (qStartMonth <= 0) {
          qStartMonth += 12;
          qYear -= 1;
        }
        const qEndMonth = qStartMonth + 2;
        const lastDay = new Date(Date.UTC(qYear, qEndMonth, 0)).getUTCDate();
        start = makeTzDate(qYear, qStartMonth, 1, false, timeZone);
        end = makeTzDate(qYear, qEndMonth, lastDay, true, timeZone);
        break;
      }
      case 'this_year':
        start = makeTzDate(local.year, 1, 1, false, timeZone);
        end = makeTzDate(local.year, local.month, local.day, true, timeZone);
        break;
      case 'last_year':
        start = makeTzDate(local.year - 1, 1, 1, false, timeZone);
        end = makeTzDate(local.year - 1, 12, 31, true, timeZone);
        break;
      case 'this_month':
      default:
        resolvedPeriod = 'this_month';
        start = makeTzDate(local.year, local.month, 1, false, timeZone);
        end = makeTzDate(local.year, local.month, local.day, true, timeZone);
        break;
    }
  }

  if (start > end) {
    throw new AppError('startDate cannot be after endDate', 400);
  }

  const diffDays = (end.getTime() - start.getTime()) / 86400000;
  if (diffDays > MAX_RANGE_DAYS) {
    throw new AppError(`Date range exceeds maximum allowed window (${MAX_RANGE_DAYS} days)`, 400);
  }

  // Resolve comparison range
  let previousStart = null;
  let previousEnd = null;
  if (compare === 'custom' && compareStartDate && compareEndDate) {
    previousStart = parseDateInput(compareStartDate, false, timeZone);
    previousEnd = parseDateInput(compareEndDate, true, timeZone);
  } else if (compare === 'last_year') {
    previousStart = new Date(start.getTime());
    previousStart.setUTCFullYear(previousStart.getUTCFullYear() - 1);
    previousEnd = new Date(end.getTime());
    previousEnd.setUTCFullYear(previousEnd.getUTCFullYear() - 1);
  } else if (compare !== 'none') {
    const durationMs = end.getTime() - start.getTime() + 1;
    previousEnd = new Date(start.getTime() - 1);
    previousStart = new Date(previousEnd.getTime() - durationMs + 1);
  }

  return {
    period: resolvedPeriod,
    timeZone,
    startDate: start,
    endDate: end,
    compare: compare || 'previous',
    previousStartDate: previousStart,
    previousEndDate: previousEnd,
    dayCount: Math.max(1, Math.round(diffDays)),
  };
}

/**
 * MongoDB date bucket expression respecting business timezone.
 */
function getMongoDateBucket(dateField = '$createdAt', groupBy = 'day', timeZone = 'Africa/Lagos') {
  switch (groupBy) {
    case 'hour':
      return {
        $dateToString: { format: '%Y-%m-%d %H:00', date: dateField, timezone: timeZone },
      };
    case 'week':
      return {
        $dateToString: { format: '%Y-W%V', date: dateField, timezone: timeZone },
      };
    case 'month':
      return {
        $dateToString: { format: '%Y-%m', date: dateField, timezone: timeZone },
      };
    case 'quarter':
      return {
        $concat: [
          { $toString: { $year: { date: dateField, timezone: timeZone } } },
          '-Q',
          {
            $toString: {
              $ceil: {
                $divide: [{ $month: { date: dateField, timezone: timeZone } }, 3],
              },
            },
          },
        ],
      };
    case 'year':
      return {
        $dateToString: { format: '%Y', date: dateField, timezone: timeZone },
      };
    case 'day':
    default:
      return {
        $dateToString: { format: '%Y-%m-%d', date: dateField, timezone: timeZone },
      };
  }
}

module.exports = {
  MAX_RANGE_DAYS,
  VALID_PERIODS,
  resolveDateRange,
  parseDateInput,
  getMongoDateBucket,
};
