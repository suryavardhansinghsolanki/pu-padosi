import { describe, expect, it } from 'vitest';
import {
  canOpenLoanDispute,
  getDisputeResponseWindowStatus,
  getDisputeSlaStatus,
} from './disputes';

describe('canOpenLoanDispute', () => {
  it('allows opening during handed_over, overdue, and within post-return window', () => {
    const now = new Date('2026-12-13T12:00:00Z').getTime();

    expect(
      canOpenLoanDispute({ status: 'handed_over', returned_at: null }, [], 48, now).eligible,
    ).toBe(true);
    expect(
      canOpenLoanDispute({ status: 'overdue', returned_at: null }, [], 48, now).eligible,
    ).toBe(true);

    const returned12hAgo = new Date(now - 12 * 3_600_000).toISOString();
    expect(
      canOpenLoanDispute({ status: 'returned', returned_at: returned12hAgo }, [], 48, now),
    ).toEqual({
      eligible: true,
      hoursRemaining: 36,
      reason: null,
    });

    const returned60hAgo = new Date(now - 60 * 3_600_000).toISOString();
    expect(
      canOpenLoanDispute({ status: 'returned', returned_at: returned60hAgo }, [], 48, now)
        .eligible,
    ).toBe(false);
  });

  it('blocks duplicate active disputes or appealed disputes on the same loan', () => {
    expect(
      canOpenLoanDispute({ status: 'overdue', returned_at: null }, [{ status: 'open' }], 48)
        .eligible,
    ).toBe(false);
    expect(
      canOpenLoanDispute(
        { status: 'returned', returned_at: new Date().toISOString() },
        [{ status: 'appealed' }],
        48,
      ).eligible,
    ).toBe(false);
  });
});

describe('getDisputeSlaStatus', () => {
  it('reports remaining SLA hours and breached SLA hours accurately', () => {
    const now = new Date('2026-12-13T12:00:00Z').getTime();
    const in10h = new Date(now + 10 * 3_600_000).toISOString();
    const past5h = new Date(now - 5 * 3_600_000).toISOString();

    expect(getDisputeSlaStatus(in10h, now)).toEqual({
      breached: false,
      hoursRemaining: 10,
      label: 'SLA: 10h remaining',
    });
    expect(getDisputeSlaStatus(past5h, now)).toEqual({
      breached: true,
      hoursRemaining: 0,
      label: 'SLA breached by 5h',
    });
  });
});

describe('getDisputeResponseWindowStatus', () => {
  it('closes response window after submission or once deadline passes', () => {
    const now = new Date('2026-12-13T12:00:00Z').getTime();
    expect(
      getDisputeResponseWindowStatus(
        {
          status: 'open',
          response_deadline: new Date(now + 8 * 3_600_000).toISOString(),
          responded_at: null,
        },
        now,
      ),
    ).toEqual({ open: true, hoursRemaining: 8 });

    expect(
      getDisputeResponseWindowStatus(
        {
          status: 'open',
          response_deadline: new Date(now - 1000).toISOString(),
          responded_at: null,
        },
        now,
      ).open,
    ).toBe(false);
  });
});
