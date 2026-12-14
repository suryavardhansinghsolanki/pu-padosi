import { describe, expect, it } from 'vitest';
import {
  computeOnTimeStreak,
  computeRequiredStakeKarma,
  formatKarmaEntryMeta,
  formatLendBorrowBalance,
  resolveKarmaBreakdown,
  shouldShowBalanceNudge,
} from './karma';
import type { KarmaLedgerEntry, TrustSummary } from '../types/database';

describe('shouldShowBalanceNudge', () => {
  it('shows nudge when user borrowed 3+ times and has 0-1 active listings', () => {
    expect(shouldShowBalanceNudge(3, 0)).toBe(true);
    expect(shouldShowBalanceNudge(4, 1)).toBe(true);
    expect(shouldShowBalanceNudge(3, 2)).toBe(false);
    expect(shouldShowBalanceNudge(2, 0)).toBe(false);
  });
});

describe('formatLendBorrowBalance', () => {
  it('formats positive, zero, and negative balances cleanly', () => {
    expect(formatLendBorrowBalance(3)).toBe('+3');
    expect(formatLendBorrowBalance(0)).toBe('0');
    expect(formatLendBorrowBalance(-2)).toBe('-2');
  });
});

describe('computeOnTimeStreak', () => {
  it('counts consecutive on-time returns and resets on a late return', () => {
    expect(
      computeOnTimeStreak([
        { returnedAt: '2026-12-10T09:00:00Z', dueAt: '2026-12-10T10:00:00Z' },
        { returnedAt: '2026-12-08T10:00:00Z', dueAt: '2026-12-08T10:00:00Z' },
        { returnedAt: '2026-12-05T12:00:00Z', dueAt: '2026-12-05T10:00:00Z' }, // late!
        { returnedAt: '2026-12-01T09:00:00Z', dueAt: '2026-12-01T10:00:00Z' },
      ]),
    ).toBe(2);

    expect(
      computeOnTimeStreak([
        { returnedAt: '2026-12-10T11:00:00Z', dueAt: '2026-12-10T10:00:00Z' }, // latest was late
      ]),
    ).toBe(0);
  });
});

describe('resolveKarmaBreakdown', () => {
  it('returns available, held, and total karma cleanly and falls back gracefully', () => {
    const withHold: TrustSummary = {
      karma_balance: 35,
      available_karma: 35,
      held_karma: 15,
      total_karma: 50,
      karma_30d: 50,
      loans_given: 0,
      loans_taken: 1,
      lend_borrow_balance: -1,
      active_listings_count: 0,
      on_time_streak: 0,
      badges: [],
    };
    expect(resolveKarmaBreakdown(withHold, 50)).toEqual({
      availableKarma: 35,
      heldKarma: 15,
      totalKarma: 50,
    });
    expect(resolveKarmaBreakdown(null, 50)).toEqual({
      availableKarma: 50,
      heldKarma: 0,
      totalKarma: 50,
    });
  });
});

describe('formatKarmaEntryMeta', () => {
  const baseEntry: KarmaLedgerEntry = {
    id: 'k1',
    user_id: 'u1',
    delta: 50,
    reason_code: 'starter_bonus',
    description: 'Welcome bonus',
    ref_type: 'profile',
    ref_id: 'u1',
    created_at: '2026-12-12T00:00:00Z',
  };

  it('formats standard reward, penalty, hold, release, and forfeit entries clearly', () => {
    expect(formatKarmaEntryMeta(baseEntry)).toMatchObject({
      typeLabel: 'Earned',
      deltaLabel: '+50',
      reasonLabel: 'Welcome Bonus',
    });
    expect(
      formatKarmaEntryMeta({
        ...baseEntry,
        delta: -5,
        reason_code: 'late_return',
      }),
    ).toMatchObject({
      typeLabel: 'Penalty',
      deltaLabel: '-5',
      reasonLabel: 'Late Return Penalty',
    });
    expect(
      formatKarmaEntryMeta({
        ...baseEntry,
        entry_type: 'hold',
        delta: -15,
        reason_code: 'stake_hold',
      }),
    ).toMatchObject({
      typeLabel: 'Held Stake',
      deltaLabel: '-15 held',
    });
    expect(
      formatKarmaEntryMeta({
        ...baseEntry,
        entry_type: 'release',
        delta: 15,
        reason_code: 'stake_release',
      }),
    ).toMatchObject({
      typeLabel: 'Stake Released',
      deltaLabel: '+15 released',
    });
    expect(
      formatKarmaEntryMeta({
        ...baseEntry,
        entry_type: 'forfeit',
        delta: 0,
        reason_code: 'stake_forfeit',
      }),
    ).toMatchObject({
      typeLabel: 'Stake Forfeited',
      deltaLabel: 'Forfeited',
    });
  });
});

describe('computeRequiredStakeKarma', () => {
  it('maps Low, Medium, and High value tiers to default Karma stakes', () => {
    expect(computeRequiredStakeKarma(null)).toEqual({ tierLabel: 'Low', stakeKarma: 5 });
    expect(computeRequiredStakeKarma(500)).toEqual({ tierLabel: 'Low', stakeKarma: 5 });
    expect(computeRequiredStakeKarma(501)).toEqual({ tierLabel: 'Medium', stakeKarma: 15 });
    expect(computeRequiredStakeKarma(3000)).toEqual({ tierLabel: 'Medium', stakeKarma: 15 });
    expect(computeRequiredStakeKarma(3001)).toEqual({ tierLabel: 'High', stakeKarma: 30 });
  });
});
