import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Calendar, ChevronRight, Package } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { BalanceNudgeBanner } from '../components/BalanceNudgeBanner';
import { useAuth } from '../contexts/useAuth';
import { fetchMyTrustSummary } from '../lib/karma';
import { fetchMyLoans } from '../lib/loans';
import { syncLoanReminders } from '../lib/notifications';
import type { LoanStatus, LoanWithParties, TrustSummary } from '../types/database';

const STATUS_BADGE: Record<LoanStatus, { label: string; classes: string }> = {
  requested: { label: 'Pending', classes: 'bg-amber-100 text-amber-800' },
  accepted: { label: 'Accepted', classes: 'bg-green-100 text-green-800' },
  handed_over: { label: 'Handed Over', classes: 'bg-pu-navy-soft text-pu-navy' },
  returned: { label: 'Returned', classes: 'bg-blue-100 text-blue-800' },
  rejected: { label: 'Rejected', classes: 'bg-slate-200 text-slate-700' },
  cancelled: { label: 'Cancelled', classes: 'bg-slate-200 text-slate-600' },
  overdue: { label: 'Overdue', classes: 'bg-red-100 text-red-800' },
  disputed: { label: 'Disputed', classes: 'bg-red-100 text-red-900' },
};

export function MyRequestsPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<'borrowed' | 'lent'>('borrowed');
  const [loans, setLoans] = useState<LoanWithParties[]>([]);
  const [trustSummary, setTrustSummary] = useState<TrustSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;
    void syncLoanReminders();
    Promise.all([fetchMyLoans(user.id), fetchMyTrustSummary().catch(() => null)])
      .then(([rows, trust]) => {
        if (!active) return;
        setLoans(rows);
        setTrustSummary(trust);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load loans.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  const displayed = useMemo(() => {
    if (!user) return [];
    return loans.filter((l) =>
      tab === 'borrowed' ? l.borrower_id === user.id : l.lender_id === user.id,
    );
  }, [loans, tab, user]);

  return (
    <AppShell title="My Requests">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-extrabold text-slate-900">My Requests &amp; Loans</h1>
        <Link
          to="/requests"
          className="text-xs font-semibold text-pu-navy hover:underline"
        >
          Ask-First Feed →
        </Link>
      </div>

      {trustSummary && (
        <BalanceNudgeBanner
          loansTaken={trustSummary.loans_taken}
          activeListingsCount={trustSummary.active_listings_count}
        />
      )}

      {/* Borrowed / Lent Tabs (matches reference mockup) */}
      <div
        className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 text-xs font-bold shadow-card"
        role="tablist"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'borrowed'}
          onClick={() => setTab('borrowed')}
          className={`rounded-xl py-2.5 transition ${
            tab === 'borrowed' ? 'bg-pu-navy text-white shadow-sm' : 'text-slate-600'
          }`}
        >
          Borrowed
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'lent'}
          onClick={() => setTab('lent')}
          className={`rounded-xl py-2.5 transition ${
            tab === 'lent' ? 'bg-pu-navy text-white shadow-sm' : 'text-slate-600'
          }`}
        >
          Lent
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-24 animate-pulse rounded-2xl bg-white" />
          ))}
        </div>
      ) : displayed.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-card">
          <p className="text-sm font-bold text-slate-900">
            No {tab === 'borrowed' ? 'borrowed items' : 'lent items'} yet
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {tab === 'borrowed'
              ? 'Explore available items or post an Ask-First request to borrow.'
              : 'List an item or offer help on open campus requests.'}
          </p>
          <Link
            to={tab === 'borrowed' ? '/explore' : '/add'}
            className="mt-4 inline-flex rounded-xl bg-pu-navy px-4 py-2 text-xs font-bold text-white"
          >
            {tab === 'borrowed' ? 'Explore Items' : 'List an Item'}
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {displayed.map((loan) => {
            const badge = STATUS_BADGE[loan.status];
            const counterpart = tab === 'borrowed' ? loan.lender : loan.borrower;
            return (
              <Link
                key={loan.id}
                to={`/loans/${loan.id}`}
                className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-card transition hover:border-pu-navy/35"
              >
                <div className="flex items-center gap-3.5">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-pu-navy-soft text-pu-navy">
                    <Package className="h-6 w-6" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">{loan.item_title}</h2>
                    <p className="text-xs text-slate-500">
                      {tab === 'borrowed' ? 'Lender' : 'Borrower'}:{' '}
                      <strong>{counterpart?.display_name ?? 'Campus Padosi'}</strong>
                    </p>
                    <p className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500">
                      <Calendar className="h-3 w-3 text-pu-navy" />
                      Due {new Date(loan.due_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col items-end gap-2">
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${badge.classes}`}>
                    {badge.label}
                  </span>
                  <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-pu-navy">
                    View Details
                    <ChevronRight className="h-3.5 w-3.5" />
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </AppShell>
  );
}
