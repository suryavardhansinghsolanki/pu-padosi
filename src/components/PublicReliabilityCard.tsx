import { Award, CheckCircle2, Flame, ShieldCheck } from 'lucide-react';
import type { PublicTrustStats, TrustTier } from '../types/database';

const TIER_BADGE: Record<TrustTier, string> = {
  Trusted: 'bg-green-100 text-green-800 border-green-200',
  Regular: 'bg-pu-navy-soft text-pu-navy border-blue-200',
  New: 'bg-slate-100 text-slate-700 border-slate-200',
};

interface PublicReliabilityCardProps {
  stats: PublicTrustStats | null;
  title?: string;
}

/**
 * Displays ONLY public reliability counts and tier (never dispute details or sanction history).
 */
export function PublicReliabilityCard({
  stats,
  title = 'Campus Reliability Record',
}: PublicReliabilityCardProps) {
  const tier: TrustTier = stats?.trust_tier ?? 'New';
  const completedLoans = stats?.completed_loans ?? 0;
  const onTimePct = stats?.on_time_pct ?? 100;
  const streak = stats?.current_streak ?? 0;

  return (
    <div className="rounded-xl border border-slate-200 bg-pu-surface/80 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-bold text-slate-900">
          <ShieldCheck className="h-3.5 w-3.5 text-pu-navy" />
          {title}
        </span>
        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold ${TIER_BADGE[tier]}`}
        >
          <Award className="h-3 w-3" />
          {tier} Member
        </span>
      </div>

      <div className="mt-2.5 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg bg-white px-2 py-1.5 shadow-xs">
          <p className="text-sm font-extrabold text-slate-900">{onTimePct}%</p>
          <p className="text-[10px] text-slate-500">On-Time</p>
        </div>
        <div className="rounded-lg bg-white px-2 py-1.5 shadow-xs">
          <p className="flex items-center justify-center gap-1 text-sm font-extrabold text-slate-900">
            <CheckCircle2 className="h-3.5 w-3.5 text-green-700" />
            {completedLoans}
          </p>
          <p className="text-[10px] text-slate-500">Completed</p>
        </div>
        <div className="rounded-lg bg-white px-2 py-1.5 shadow-xs">
          <p className="flex items-center justify-center gap-1 text-sm font-extrabold text-slate-900">
            <Flame className="h-3.5 w-3.5 text-orange-500" />
            {streak}
          </p>
          <p className="text-[10px] text-slate-500">Streak</p>
        </div>
      </div>
    </div>
  );
}
