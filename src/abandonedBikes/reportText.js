import { BIKE_LOCATIONS, CHAINED_TO, CONDITIONS } from './constants.js';

const pad = number => String(number).padStart(2, '0');

/**
 * The value an `<input type="datetime-local">` takes for a date, in the
 * browser's time zone: `YYYY-MM-DDTHH:MM`.
 */
export const toDateTimeLocal = date =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

// 311 shows the time as `MM/DD/YYYY h:mm AM`.
const formatObserved = value => {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value || '');
  if (!match) {
    return '';
  }
  const [, year, month, day, hours, minutes] = match;
  const hour = Number(hours);
  const hour12 = hour % 12 || 12;
  return `${month}/${day}/${year} ${hour12}:${minutes} ${
    hour < 12 ? 'AM' : 'PM'
  }`;
};

const labelOf = (list, key) => list.find(item => item.key === key)?.label;

/**
 * The report as text, in the order of 311's form, so the user can copy each
 * value into the matching 311 field. A field with no value is left out.
 */
export default function reportText(fields) {
  const conditions = CONDITIONS.filter(({ key }) =>
    (fields.conditions || []).includes(key),
  ).map(({ label }) => label);

  const lines = [
    ['Problem', 'Abandoned Bike'],
    ['Problem Detail', 'Chained to Public Property'],
    ['Date/Time Observed', formatObserved(fields.dateObserved)],
    ['Description', fields.description],
    [
      'Is this a recurring problem?',
      fields.recurring ? 'Yes' : 'No/Unknown',
    ],
    ['Bike Location', labelOf(BIKE_LOCATIONS, fields.bikeLocation)],
    ['Bike Chained to', labelOf(CHAINED_TO, fields.chainedTo)],
    ['Derelict Bike Conditions', conditions.join(', ')],
    ['Color/Brand', fields.colorBrand],
    ['Address', fields.address],
  ];

  return lines
    .filter(([, value]) => value && String(value).trim())
    .map(([name, value]) => `${name}: ${String(value).trim()}`)
    .join('\n');
}
