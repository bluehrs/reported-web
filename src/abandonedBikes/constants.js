// The choices on NYC311's "Unusable Bike Chained to Public Property" form
// (Abandoned Bike, Chained to Public Property). Each `label` is the text 311
// shows. The `value` of a condition is the checkbox value 311 posts.
export const NYC311_FORM_URL =
  'https://portal.311.nyc.gov/servicerequest-create/What?caid=7c93fd9a-32d6-e811-a96b-000d3a1c5716&kasid=c46b6b59-8f32-f011-8c4d-7c1e524927c0';

export const BIKE_LOCATIONS = [
  { key: 'in_front', label: 'In front of the street address' },
  { key: 'next_to', label: 'Next to the street address' },
  { key: 'opposite', label: 'Opposite side of the street' },
];

export const CHAINED_TO = [
  { key: 'parking_meter', label: 'Parking meter' },
  { key: 'payphone_or_call_box', label: 'Payphone or 911 call box' },
  { key: 'stoplight', label: 'Stoplight or pedestrian crossing signal' },
  { key: 'street_or_bus_sign', label: 'Street or bus sign' },
  { key: 'streetlight_or_pole', label: 'Streetlight or utility pole' },
  { key: 'tree_pit_railing', label: 'Tree pit railing' },
  { key: 'city_rack', label: 'City Rack' },
  { key: 'private_property', label: 'Private Property' },
];

export const CONDITIONS = [
  {
    key: 'damaged',
    label: 'Damaged',
    value: '614110000',
    hint: 'Damaged or bent handlebars, pedals, spokes, frame, or rims',
  },
  {
    key: 'missing_parts',
    label: 'Missing Parts',
    value: '614110001',
    hint: 'Missing handlebars, pedals, rear wheel, or bicycle chain',
  },
  {
    key: 'rusted',
    label: 'Rusted',
    value: '614110002',
    hint: 'Rusted bicycle chain and over 50% of the bike, including handlebars, pedals and frames',
  },
  {
    key: 'unusable',
    label: 'Unusable',
    value: '614110003',
    hint: 'Unusable or crushed',
  },
];

// The main parts of a bike that the photo analysis checks one by one. The
// 311 conditions come from these results (see `deriveConditions`).
export const PARTS = [
  { key: 'frame', label: 'Frame' },
  { key: 'front_wheel', label: 'Front wheel' },
  { key: 'rear_wheel', label: 'Rear wheel' },
  { key: 'handlebars', label: 'Handlebars' },
  { key: 'seat', label: 'Seat' },
  { key: 'pedals', label: 'Pedals and cranks' },
  { key: 'chain', label: 'Chain' },
];

export const PART_STATUSES = [
  { key: 'ok', label: 'Present' },
  { key: 'missing', label: 'Missing' },
  { key: 'damaged', label: 'Damaged' },
  { key: 'not_visible', label: 'Not visible' },
];

// The City removes a bike only when it matches two or more conditions.
export const MIN_CONDITIONS = 2;

export const MAX_DESCRIPTION_LENGTH = 2000;
export const MAX_COLOR_BRAND_LENGTH = 100;

// Phone photos often exceed 10 MB. The server shrinks each photo before the
// analysis, so this limit only bounds the upload.
export const MAX_PHOTO_BYTES = 20 * 1000 * 1000;
