import { validPurchaseDate } from './calc.js';
import { dateForPurchaseForm } from './supplier-prices.js';

// Match the history dialog: calendar dates are local dates as written.
// ISO timestamps are displayed in the device's current time zone.
export function closingDay(raw) {
  if (typeof raw !== 'string' || !validPurchaseDate(raw.slice(0, 10))) return null;
  if (raw.length === 10) return raw;
  if (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?$/u.test(raw)) return null;
  const day = dateForPurchaseForm(new Date(raw));
  return validPurchaseDate(day) ? day : null;
}
