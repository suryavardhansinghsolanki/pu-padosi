import { describe, expect, it } from 'vitest';
import {
  buildPresetWindow,
  createOfferSchema,
  createRequestSchema,
  formatRequestTimeWindow,
} from './requests';

describe('createRequestSchema', () => {
  const validZoneId = '11111111-1111-4111-8111-111111111111';

  it('accepts valid ask-first borrow request', () => {
    const res = createRequestSchema.safeParse({
      title: 'Need a scientific calculator for exam',
      category: 'Electronics',
      notes: 'Casio fx-991ES preferred, will return right after paper.',
      neededFrom: '2026-12-12T10:00',
      neededUntil: '2026-12-12T14:00',
      zoneId: validZoneId,
      meetupPointId: '',
    });
    expect(res.success).toBe(true);
  });

  it('rejects return time before pickup time and prohibited items', () => {
    const invalidTime = createRequestSchema.safeParse({
      title: 'Lab coat size M',
      category: 'Lab Equipment',
      notes: '',
      neededFrom: '2026-12-12T14:00',
      neededUntil: '2026-12-12T10:00',
      zoneId: validZoneId,
    });
    expect(invalidTime.success).toBe(false);

    const prohibited = createRequestSchema.safeParse({
      title: 'Need urgent cash money',
      category: 'Other',
      notes: '',
      neededFrom: '2026-12-12T10:00',
      neededUntil: '2026-12-12T14:00',
      zoneId: validZoneId,
    });
    expect(prohibited.success).toBe(false);
  });
});

describe('createOfferSchema', () => {
  it('validates offer message length', () => {
    expect(createOfferSchema.safeParse({ message: 'hi' }).success).toBe(false);
    expect(
      createOfferSchema.safeParse({
        message: 'I can bring it to Central Library at 9:45 AM.',
        listingId: '',
        meetupPointId: '',
      }).success,
    ).toBe(true);
  });
});

describe('time window helpers', () => {
  it('builds valid preset windows and formats same-day ranges', () => {
    const ref = new Date('2026-12-11T09:00:00');
    const win = buildPresetWindow('tomorrow_morning', ref);
    expect(win.from).toBe('2026-12-12T10:00');
    expect(win.until).toBe('2026-12-12T14:00');
    expect(formatRequestTimeWindow(win.from, win.until)).toContain('12 Dec');
  });
});
