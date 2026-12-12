import { useEffect, useMemo, useState } from 'react';
import { Flame, Medal, Sparkles, Trophy } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { useAuth } from '../contexts/useAuth';
import { fetchCampusConfig } from '../lib/campusConfig';
import { BADGE_META, fetchCampusLeaderboard } from '../lib/karma';
import type { Department, LeaderboardEntry, Zone } from '../types/database';

export function LeaderboardPage() {
  const { user } = useAuth();
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [zonesById, setZonesById] = useState<Map<string, Zone>>(new Map());
  const [departmentsById, setDepartmentsById] = useState<Map<string, Department>>(new Map());
  const [period, setPeriod] = useState<'all_time' | '30d'>('all_time');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([fetchCampusLeaderboard(50), fetchCampusConfig()])
      .then(([rows, cfg]) => {
        if (!active) return;
        setEntries(rows);
        setZonesById(new Map(cfg.zones.map((z) => [z.id, z])));
        setDepartmentsById(new Map(cfg.departments.map((d) => [d.id, d])));
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load leaderboard.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const sortedEntries = useMemo(() => {
    const copy = [...entries];
    copy.sort((a, b) =>
      period === '30d'
        ? b.karma_30d - a.karma_30d || b.karma_balance - a.karma_balance
        : b.karma_balance - a.karma_balance || b.loans_given - a.loans_given,
    );
    return copy;
  }, [entries, period]);

  return (
    <AppShell title="Leaderboard">
      <section className="flex flex-col gap-3 rounded-2xl bg-gradient-to-r from-pu-navy to-[#133682] p-5 text-white shadow-card sm:flex-row sm:items-center sm:justify-between">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-bold text-pu-gold-bright">
            <Trophy className="h-3.5 w-3.5" />
            Poornima Campus Contributors
          </span>
          <h1 className="mt-1.5 text-xl font-extrabold">Karma Leaderboard</h1>
          <p className="text-xs text-slate-200">
            Top 10% Karma earners in the last 30 days earn the Top Contributor badge.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1 rounded-xl bg-white/10 p-1 text-xs font-bold">
          <button
            type="button"
            onClick={() => setPeriod('all_time')}
            className={`rounded-lg px-3 py-1.5 transition ${
              period === 'all_time' ? 'bg-pu-gold text-pu-navy-dark' : 'text-white/85'
            }`}
          >
            All-Time
          </button>
          <button
            type="button"
            onClick={() => setPeriod('30d')}
            className={`rounded-lg px-3 py-1.5 transition ${
              period === '30d' ? 'bg-pu-gold text-pu-navy-dark' : 'text-white/85'
            }`}
          >
            Last 30 Days
          </button>
        </div>
      </section>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="space-y-2.5">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-20 animate-pulse rounded-2xl bg-white" />
          ))}
        </div>
      ) : sortedEntries.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-card">
          <p className="text-sm font-bold text-slate-900">No verified members ranked yet</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {sortedEntries.map((entry, idx) => {
            const rank = idx + 1;
            const zone = entry.zone_id ? zonesById.get(entry.zone_id)?.name : null;
            const dept = entry.department_id
              ? departmentsById.get(entry.department_id)?.program
              : null;
            const isMe = user?.id === entry.user_id;
            const score = period === '30d' ? entry.karma_30d : entry.karma_balance;

            return (
              <div
                key={entry.user_id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 shadow-card ${
                  isMe
                    ? 'border-pu-navy bg-pu-navy-soft/40'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex items-center gap-3.5">
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold ${
                      rank === 1
                        ? 'bg-pu-gold text-pu-navy-dark'
                        : rank === 2
                          ? 'bg-slate-200 text-slate-800'
                          : rank === 3
                            ? 'bg-amber-200 text-amber-900'
                            : 'bg-pu-surface text-slate-600'
                    }`}
                  >
                    {rank <= 3 ? <Medal className="h-4 w-4" /> : `#${rank}`}
                  </span>

                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      {entry.display_name ?? 'Campus Padosi'}{' '}
                      {isMe && <span className="text-xs font-semibold text-pu-navy">(You)</span>}
                    </p>
                    <p className="text-xs text-slate-500">
                      {[dept, entry.year_label, zone].filter(Boolean).join(' • ')}
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {entry.badges.map((code) => (
                        <span
                          key={code}
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            BADGE_META[code]?.tone ?? 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {BADGE_META[code]?.title ?? code}
                        </span>
                      ))}
                      {entry.on_time_streak > 0 && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-orange-800">
                          <Flame className="h-2.5 w-2.5" />
                          Streak: {entry.on_time_streak}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="text-right">
                  <p className="inline-flex items-center gap-1 text-base font-extrabold text-pu-navy">
                    <Sparkles className="h-4 w-4 text-pu-gold" />
                    {score}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {entry.loans_given} lent • {entry.loans_taken} borrowed
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </AppShell>
  );
}
