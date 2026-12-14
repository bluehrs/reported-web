import reportText, { toDateTimeLocal } from './reportText.js';

describe('reportText', () => {
  it('lists the fields in the order of the 311 form', () => {
    expect(
      reportText({
        dateObserved: '2026-12-14T15:05',
        description: 'Blue Trek locked to a meter.',
        recurring: false,
        bikeLocation: 'in_front',
        chainedTo: 'parking_meter',
        conditions: ['rusted', 'damaged'],
        colorBrand: 'Blue Trek',
        address: '146 HOYT STREET, BROOKLYN',
      }),
    ).toBe(
      [
        'Problem: Abandoned Bike',
        'Problem Detail: Chained to Public Property',
        'Date/Time Observed: 12/14/2026 3:05 PM',
        'Description: Blue Trek locked to a meter.',
        'Is this a recurring problem?: No/Unknown',
        'Bike Location: In front of the street address',
        'Bike Chained to: Parking meter',
        'Derelict Bike Conditions: Damaged, Rusted',
        'Color/Brand: Blue Trek',
        'Address: 146 HOYT STREET, BROOKLYN',
      ].join('\n'),
    );
  });

  it('leaves out empty fields and writes midnight as 12 AM', () => {
    expect(
      reportText({
        dateObserved: '2026-01-02T00:07',
        recurring: true,
        conditions: [],
      }),
    ).toBe(
      [
        'Problem: Abandoned Bike',
        'Problem Detail: Chained to Public Property',
        'Date/Time Observed: 01/02/2026 12:07 AM',
        'Is this a recurring problem?: Yes',
      ].join('\n'),
    );
  });
});

describe('toDateTimeLocal', () => {
  it('formats a date in local time for a datetime-local input', () => {
    expect(toDateTimeLocal(new Date(2026, 11, 4, 9, 3))).toBe(
      '2026-12-04T09:03',
    );
  });
});
