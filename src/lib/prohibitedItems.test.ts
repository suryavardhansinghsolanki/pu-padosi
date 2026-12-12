import { describe, expect, it } from 'vitest';
import { findProhibitedItemMatch } from './prohibitedItems';

describe('findProhibitedItemMatch', () => {
  it('detects all 6 prohibited item categories', () => {
    expect(findProhibitedItemMatch('Need 500 cash', 'Urgent money').matched).toBe(true);
    expect(findProhibitedItemMatch('Paracetamol tablet', 'Fever medicine').matched).toBe(true);
    expect(findProhibitedItemMatch('Pocket knife', 'Sharp blade').matched).toBe(true);
    expect(findProhibitedItemMatch('Honda scooter', 'Scooty for weekend').matched).toBe(true);
    expect(findProhibitedItemMatch('Small LPG gas cylinder', 'Hostel cooking').matched).toBe(true);
    expect(findProhibitedItemMatch('Original Aadhaar card', 'ID card backup').matched).toBe(true);
  });

  it('allows normal campus study and hostel items', () => {
    expect(
      findProhibitedItemMatch(
        'Casio fx-991ES Scientific Calculator',
        'Clean calculator in good condition for exam use.',
      ).matched,
    ).toBe(false);
    expect(
      findProhibitedItemMatch('Chemistry Lab Coat (Size M)', 'Washed and ironed white apron.').matched,
    ).toBe(false);
  });
});
