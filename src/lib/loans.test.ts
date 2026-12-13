import { describe, expect, it } from 'vitest';
import {
  areAllAccessoriesChecked,
  canRequestExtensionSummary,
  canTransitionLoan,
  getNoShowWaitStatus,
  getNudgeCooldownStatus,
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

describe('getNudgeCooldownStatus', () => {
  it('allows nudging when never nudged or cooldown elapsed, and computes remaining time during cooldown', () => {
    const t0 = new Date('2026-12-12T10:00:00Z');
    expect(getNudgeCooldownStatus(null, 24, t0.getTime())).toEqual({
      eligible: true,
      hoursRemaining: 0,
      minutesRemaining: 0,
    });

    const after2h15m = t0.getTime() + (2 * 60 + 15) * 60_000;
    expect(getNudgeCooldownStatus(t0.toISOString(), 24, after2h15m)).toEqual({
      eligible: false,
      hoursRemaining: 21,
      minutesRemaining: 1305,
    });

    const after24h = t0.getTime() + 24 * 60 * 60_000;
    expect(getNudgeCooldownStatus(t0.toISOString(), 24, after24h)).toEqual({
      eligible: true,
      hoursRemaining: 0,
      minutesRemaining: 0,
    });
  });
});

describe('canRequestExtensionSummary', () => {
  it('enforces max extensions and blocks duplicate pending requests or closed loans', () => {
    expect(
      canRequestExtensionSummary({ status: 'handed_over', extension_count: 0 }, [], 1),
    ).toEqual({
      eligible: true,
      pendingExtension: null,
      reason: null,
    });

    const pendingRes = canRequestExtensionSummary(
      { status: 'overdue', extension_count: 0 },
      [
        {
          id: 'ext-1',
          loan_id: 'loan-1',
          requested_by: 'borrower-1',
          requested_hours: 24,
          previous_due_at: '2026-12-12T10:00:00Z',
          requested_due_at: '2026-12-13T10:00:00Z',
          reason: '',
          status: 'pending',
          responded_by: null,
          responded_at: null,
          created_at: '2026-12-12T10:05:00Z',
        },
      ],
      1,
    );
    expect(pendingRes.eligible).toBe(false);
    expect(pendingRes.pendingExtension?.id).toBe('ext-1');

    expect(
      canRequestExtensionSummary({ status: 'overdue', extension_count: 1 }, [], 1).eligible,
    ).toBe(false);
    expect(
      canRequestExtensionSummary({ status: 'returned', extension_count: 0 }, [], 1).eligible,
    ).toBe(false);
  });
});
