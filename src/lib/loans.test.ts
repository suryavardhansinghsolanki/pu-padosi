import { describe, expect, it } from 'vitest';
import {
  areAllAccessoriesChecked,
  canTransitionLoan,
  getNoShowWaitStatus,
  parseHandoverQrText,
  requestBorrowSchema,
} from './loans';

describe('loan state machine matrix', () => {
  it('allows valid transitions and blocks invalid jumps', () => {
    expect(canTransitionLoan('requested', 'accepted')).toBe(true);
    expect(canTransitionLoan('requested', 'rejected')).toBe(true);
    expect(canTransitionLoan('accepted', 'handed_over')).toBe(true);
    expect(canTransitionLoan('handed_over', 'returned')).toBe(true);
    expect(canTransitionLoan('overdue', 'returned')).toBe(true);

    // Invalid jumps
    expect(canTransitionLoan('requested', 'returned')).toBe(false);
    expect(canTransitionLoan('returned', 'accepted')).toBe(false);
    expect(canTransitionLoan('cancelled', 'handed_over')).toBe(false);
  });
});

describe('parseHandoverQrText', () => {
  it('parses valid signed QR JSON payload', () => {
    const raw = JSON.stringify({
      v: 1,
      loan_id: '11111111-1111-4111-8111-111111111111',
      phase: 'pickup',
      nonce: 'abcd1234efgh5678',
      exp: 1800000000,
      sig: '0123456789abcdef0123456789abcdef',
    });
    const parsed = parseHandoverQrText(raw);
    expect(parsed.phase).toBe('pickup');
    expect(parsed.loan_id).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('rejects malformed or tampered QR strings', () => {
    expect(() => parseHandoverQrText('not-json')).toThrow(/Invalid QR code format/i);
    expect(() => parseHandoverQrText('{"v":2}')).toThrow(/not a valid PU Padosi/i);
  });
});

describe('requestBorrowSchema', () => {
  it('requires future return time and valid meetup point UUID', () => {
    const future = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    expect(
      requestBorrowSchema.safeParse({
        dueAt: future,
        meetupPointId: '11111111-1111-4111-8111-111111111111',
        note: 'Need for lab',
      }).success,
    ).toBe(true);

    const past = new Date(Date.now() - 60 * 1000).toISOString();
    expect(
      requestBorrowSchema.safeParse({
        dueAt: past,
        meetupPointId: '11111111-1111-4111-8111-111111111111',
      }).success,
    ).toBe(false);
  });
});

describe('areAllAccessoriesChecked', () => {
  it('passes for empty snapshot and requires all accessories case-insensitively', () => {
    expect(areAllAccessoriesChecked([], [])).toBe(true);
    expect(areAllAccessoriesChecked(undefined, [])).toBe(true);
    expect(areAllAccessoriesChecked(['Charger', 'Case'], ['charger'])).toBe(false);
    expect(areAllAccessoriesChecked(['Charger', 'Case'], ['CASE', ' charger '])).toBe(true);
  });
});

describe('getNoShowWaitStatus', () => {
  it('enforces grace minutes strictly before unlocking no-show reporting', () => {
    const t0 = new Date('2026-12-12T10:00:00Z');
    const after10Min = new Date('2026-12-12T10:10:00Z').getTime();
    const after30Min = new Date('2026-12-12T10:30:00Z').getTime();

    expect(getNoShowWaitStatus(t0.toISOString(), 30, after10Min)).toEqual({
      eligible: false,
      minutesRemaining: 20,
    });
    expect(getNoShowWaitStatus(t0.toISOString(), 30, after30Min)).toEqual({
      eligible: true,
      minutesRemaining: 0,
    });
  });
});
