import { describe, expect, it } from 'vitest';
import {
  createListingSchema,
  formatDurationHours,
  formatListingDurationSummary,
  formatListingModeLabel,
  isListingEffectivelyAvailable,
  normalizeAccessories,
} from './listings';

describe('formatDurationHours', () => {
  it('formats hours and days cleanly', () => {
    expect(formatDurationHours(1)).toBe('1 hour');
    expect(formatDurationHours(6)).toBe('6 hours');
    expect(formatDurationHours(24)).toBe('1 day');
    expect(formatDurationHours(72)).toBe('3 days');
  });
});

describe('listing availability and formatting helpers', () => {
  it('marks listings with a past available_until date as unavailable', () => {
    const now = new Date('2026-12-12T12:00:00Z').getTime();
    expect(
      isListingEffectivelyAvailable(
        { is_available: true, available_until: '2026-12-12T10:00:00Z' },
        now,
      ),
    ).toBe(false);
    expect(
      isListingEffectivelyAvailable(
        { is_available: true, available_until: '2026-12-15T10:00:00Z' },
        now,
      ),
    ).toBe(true);
    expect(
      isListingEffectivelyAvailable({ is_available: false, available_until: null }, now),
    ).toBe(false);
  });

  it('formats mode badges and duration summaries accurately', () => {
    expect(formatListingModeLabel({ listing_mode: 'give_free', price_inr: null })).toBe(
      'Free Giveaway',
    );
    expect(formatListingModeLabel({ listing_mode: 'lend_paid', price_inr: 75 })).toBe('Rent ₹75');
    expect(formatListingModeLabel({ listing_mode: 'sell', price_inr: 450 })).toBe('Buy ₹450');
    expect(
      formatListingDurationSummary({
        is_lifetime: true,
        available_until: null,
        max_duration_hours: null,
      }),
    ).toBe('Lifetime');
  });
});

describe('createListingSchema', () => {
  it('accepts valid campus resource listings across modes', () => {
    expect(
      createListingSchema.safeParse({
        title: 'Engineering Mathematics Notes',
        category: 'Books & Notes',
        condition: 'Good',
        listingMode: 'lend_free',
        priceInr: null,
        estimatedValueInr: 1200,
        durationType: 'preset',
        maxDurationHours: 72,
        availableUntil: null,
        description: 'Complete handwritten unit 1 to 5 notes for B.Tech CSE 3rd sem.',
      }).success,
    ).toBe(true);

    expect(
      createListingSchema.safeParse({
        title: 'Casio fx-991ES Scientific Calculator',
        category: 'Electronics',
        condition: 'Like New',
        listingMode: 'sell',
        priceInr: 650,
        durationType: 'lifetime',
        maxDurationHours: null,
        availableUntil: null,
        description: 'Barely used scientific calculator, works perfectly.',
      }).success,
    ).toBe(true);
  });

  it('requires price for paid rent / sell and future date for custom duration', () => {
    expect(
      createListingSchema.safeParse({
        title: 'Casio fx-991ES Calculator',
        category: 'Electronics',
        condition: 'Good',
        listingMode: 'lend_paid',
        priceInr: null,
        durationType: 'preset',
        maxDurationHours: 72,
        availableUntil: null,
        description: 'Available for end-sem exams.',
      }).success,
    ).toBe(false);

    expect(
      createListingSchema.safeParse({
        title: 'Chemistry Lab Coat',
        category: 'Lab Equipment',
        condition: 'Good',
        listingMode: 'lend_free',
        priceInr: null,
        estimatedValueInr: 100001,
        durationType: 'preset',
        maxDurationHours: 24,
        availableUntil: null,
        description: 'Clean white lab coat size M.',
      }).success,
    ).toBe(false);

    expect(
      createListingSchema.safeParse({
        title: 'Chemistry Lab Coat',
        category: 'Lab Equipment',
        condition: 'Good',
        listingMode: 'lend_free',
        priceInr: null,
        durationType: 'custom_date',
        maxDurationHours: 24,
        availableUntil: '2020-01-01T10:00',
        description: 'Clean white lab coat size M.',
      }).success,
    ).toBe(false);
  });

  it('rejects prohibited items and short descriptions', () => {
    expect(
      createListingSchema.safeParse({
        title: 'Scooter keys and scooter',
        category: 'Other',
        condition: 'Good',
        listingMode: 'lend_free',
        priceInr: null,
        estimatedValueInr: 1200,
        durationType: 'preset',
        maxDurationHours: 24,
        availableUntil: null,
        description: 'Borrow my scooty for a trip to Jaipur city.',
      }).success,
    ).toBe(false);

    expect(
      createListingSchema.safeParse({
        title: 'Drafter',
        category: 'Stationery',
        condition: 'Like New',
        listingMode: 'give_free',
        priceInr: null,
        durationType: 'lifetime',
        maxDurationHours: null,
        availableUntil: null,
        description: 'Too short',
      }).success,
    ).toBe(false);
  });
});

describe('normalizeAccessories', () => {
  it('trims, deduplicates case-insensitively, and caps accessories at 12 items', () => {
    const raw = [
      ' Charger ',
      'charger',
      'X', // too short
      'Hard Case',
      ...Array.from({ length: 15 }, (_, i) => `Extra Part ${i + 1}`),
    ];
    const normalized = normalizeAccessories(raw);
    expect(normalized).toHaveLength(12);
    expect(normalized.slice(0, 3)).toEqual(['Charger', 'Hard Case', 'Extra Part 1']);
  });
});
