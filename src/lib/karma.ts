import { supabase } from './supabase';
import type {
  BadgeCode,
  KarmaLedgerEntry,
  LeaderboardEntry,
  TrustSummary,
} from '../types/database';

export const BADGE_META: Record<
  BadgeCode,
  { title: string; subtitle: string; tone: string }
> = {
  first_lend: {
    title: 'First Lend',
    subtitle: 'Completed your first campus lend',
    tone: 'bg-pu-navy-soft text-pu-navy',
  },
  trusted_lender: {
    title: 'Trusted Lender',
    subtitle: '5+ completed lends with 0 disputes',
    tone: 'bg-green-100 text-green-800',
  },
  top_contributor: {
    title: 'Top Contributor',
    subtitle: 'Top 10% Karma in the last 30 days',
    tone: 'bg-pu-gold-soft text-amber-900',
  },
};

export function shouldShowBalanceNudge(
  loansTaken: number,
  activeListingsCount: number,
): boolean {
  return loansTaken >= 3 && activeListingsCount <= 1;
}

export function formatLendBorrowBalance(balance: number): string {
  if (balance > 0) return `+${balance}`;
  return String(balance);
}

/**
 * Pure helper mirroring server `compute_on_time_streak` for deterministic verification.
 * Expects returned loans sorted newest-first (`returnedAt` descending).
 */
export function computeOnTimeStreak(
  returnedLoansNewestFirst: Array<{ returnedAt: string; dueAt: string }>,
): number {
  let streak = 0;
  for (const item of returnedLoansNewestFirst) {
    if (new Date(item.returnedAt).getTime() <= new Date(item.dueAt).getTime()) {
      streak += 1;
    } else {
      break;
    }
  }
  return streak;
}

export interface KarmaBreakdown {
  availableKarma: number;
  heldKarma: number;
  totalKarma: number;
}

/**
 * Resolves available, held, and total Karma consistently with or without extended summary fields.
 */
export function resolveKarmaBreakdown(
  summary: TrustSummary | null,
  fallbackBalance: number,
): KarmaBreakdown {
  const availableKarma = summary?.available_karma ?? summary?.karma_balance ?? fallbackBalance;
  const heldKarma = Math.max(0, summary?.held_karma ?? 0);
  const totalKarma = summary?.total_karma ?? availableKarma + heldKarma;
  return { availableKarma, heldKarma, totalKarma };
}

export interface StakePolicyConfig {
  lowMaxInr?: number;
  medMaxInr?: number;
  lowStake?: number;
  medStake?: number;
  highStake?: number;
}

/**
 * Mirrors server `compute_required_stake_karma()` defaults (`Low 5`, `Medium 15`, `High 30`).
 */
export function computeRequiredStakeKarma(
  estimatedValueInr: number | null | undefined,
  policy: StakePolicyConfig = {},
): { tierLabel: 'Low' | 'Medium' | 'High'; stakeKarma: number } {
  const lowMax = policy.lowMaxInr ?? 500;
  const medMax = policy.medMaxInr ?? 3000;
  const lowStake = Math.max(0, policy.lowStake ?? 5);
  const medStake = Math.max(0, policy.medStake ?? 15);
  const highStake = Math.max(0, policy.highStake ?? 30);

  if (estimatedValueInr == null || estimatedValueInr <= lowMax) {
    return { tierLabel: 'Low', stakeKarma: lowStake };
  }
  if (estimatedValueInr <= medMax) {
    return { tierLabel: 'Medium', stakeKarma: medStake };
  }
  return { tierLabel: 'High', stakeKarma: highStake };
}

const REASON_LABELS: Record<string, string> = {
  starter_bonus: 'Welcome Bonus',
  listing_bonus: 'Item Listed',
  listing_bonus_reversed: 'Listing Bonus Reversed',
  completed_lend: 'Completed Lend',
  on_time_return: 'On-Time Return',
  late_return: 'Late Return Penalty',
  dispute_penalty: 'Dispute Ruled Against',
  no_show: 'Meetup No-Show Penalty',
  frivolous_dispute: 'Frivolous Dispute Penalty',
  stake_hold: 'Loan Karma Stake Held',
  stake_release: 'Loan Karma Stake Released',
  stake_forfeit: 'Damage / Loss Stake Forfeited',
  stake_forfeit_award: 'Compensation From Forfeited Stake',
  stake_forfeit_reversed: 'Forfeited Stake Restored on Appeal',
  stake_forfeit_award_reversed: 'Stake Award Reversed on Appeal',
};

/**
 * Produces human-readable entry type & reason badges for the "Why did my Karma change?" ledger.
 */
export function formatKarmaEntryMeta(entry: KarmaLedgerEntry): {
  typeLabel: string;
  typeTone: string;
  deltaLabel: string;
  reasonLabel: string;
} {
  const entryType = entry.entry_type ?? 'award_penalty';
  const reasonLabel = REASON_LABELS[entry.reason_code] ?? entry.reason_code.replace(/_/g, ' ');

  if (entryType === 'hold') {
    return {
      typeLabel: 'Held Stake',
      typeTone: 'bg-amber-100 text-amber-800',
      deltaLabel: `${entry.delta} held`,
      reasonLabel,
    };
  }
  if (entryType === 'release') {
    return {
      typeLabel: 'Stake Released',
      typeTone: 'bg-blue-100 text-blue-800',
      deltaLabel: `+${entry.delta} released`,
      reasonLabel,
    };
  }
  if (entryType === 'forfeit') {
    return {
      typeLabel: entry.delta > 0 ? 'Stake Awarded' : 'Stake Forfeited',
      typeTone: entry.delta > 0 ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-700',
      deltaLabel: entry.delta > 0 ? `+${entry.delta}` : 'Forfeited',
      reasonLabel,
    };
  }

  return {
    typeLabel: entry.delta >= 0 ? 'Earned' : 'Penalty',
    typeTone: entry.delta >= 0 ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-700',
    deltaLabel: entry.delta >= 0 ? `+${entry.delta}` : String(entry.delta),
    reasonLabel,
  };
}

export async function fetchMyTrustSummary(): Promise<TrustSummary | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('get_my_trust_summary');
  if (error) throw new Error(error.message);
  return (data ?? null) as TrustSummary | null;
}

export async function fetchMyKarmaLedger(): Promise<KarmaLedgerEntry[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('karma_ledger')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  return (data ?? []) as KarmaLedgerEntry[];
}

export async function fetchCampusLeaderboard(limit = 50): Promise<LeaderboardEntry[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('get_campus_leaderboard', { p_limit: limit });
  if (error) throw new Error(error.message);
  return (data ?? []) as LeaderboardEntry[];
}
