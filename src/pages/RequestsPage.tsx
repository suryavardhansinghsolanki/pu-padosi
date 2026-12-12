import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Radio, Search } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { RequestCard } from '../components/RequestCard';
import { useAuth } from '../contexts/useAuth';
import { fetchCampusConfig } from '../lib/campusConfig';
import { fetchBorrowRequests, subscribeToRequestsRealtime } from '../lib/requests';
import {
  LISTING_CATEGORIES,
  type BorrowRequestWithBorrower,
  type ListingCategory,
  type MeetupPoint,
  type Zone,
} from '../types/database';

export function RequestsPage() {
  const { user, profile } = useAuth();
  const [requests, setRequests] = useState<BorrowRequestWithBorrower[]>([]);
  const [zonesById, setZonesById] = useState<Map<string, Zone>>(new Map());
  const [meetupPointsById, setMeetupPointsById] = useState<Map<string, MeetupPoint>>(new Map());
  const [selectedCategory, setSelectedCategory] = useState<'All' | ListingCategory>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyMyZone, setOnlyMyZone] = useState(false);
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [onlyMine, setOnlyMine] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [reqs, cfg] = await Promise.all([fetchBorrowRequests(), fetchCampusConfig()]);
      setRequests(reqs);
      setZonesById(new Map(cfg.zones.map((z) => [z.id, z])));
      setMeetupPointsById(new Map(cfg.meetupPoints.map((m) => [m.id, m])));
      setLoading(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load requests.');
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
    const unsubscribe = subscribeToRequestsRealtime(() => {
      void loadData();
    });
    return unsubscribe;
  }, [loadData]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((req) => {
      if (selectedCategory !== 'All' && req.category !== selectedCategory) return false;
      if (onlyOpen && req.status !== 'open') return false;
      if (onlyMyZone && profile?.zone_id && req.zone_id !== profile.zone_id) return false;
      if (onlyMine && user && req.borrower_id !== user.id) return false;
      if (q) {
        const hay = `${req.title} ${req.notes} ${req.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [onlyMine, onlyMyZone, onlyOpen, profile?.zone_id, requests, searchQuery, selectedCategory, user]);

  return (
    <AppShell title="Ask-First Requests">
      {/* Header Banner */}
      <div className="flex flex-col gap-3 rounded-2xl bg-gradient-to-r from-pu-navy to-[#133682] p-5 text-white shadow-card sm:flex-row sm:items-center sm:justify-between">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-bold text-pu-gold-bright">
            <Radio className="h-3 w-3 animate-pulse" />
            Live Campus Feed
          </span>
          <h1 className="mt-1.5 text-xl font-extrabold">Ask-First Requests</h1>
          <p className="text-xs text-slate-200">
            Need something urgently? Post a time window and nearby Padosis can offer to lend it.
          </p>
        </div>

        <Link
          to="/requests/new"
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-pu-gold px-4 py-2.5 text-xs font-bold text-pu-navy-dark shadow transition hover:bg-pu-gold-bright"
        >
          <Plus className="h-4 w-4" />
          Post Request
        </Link>
      </div>

      {/* Search + Category Pills */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search live requests (scientific calculator, lab coat, HDMI cable...)"
          className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm shadow-sm focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
        />
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1">
        {(['All', ...LISTING_CATEGORIES] as const).map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setSelectedCategory(cat)}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              selectedCategory === cat
                ? 'bg-pu-navy text-white shadow-sm'
                : 'border border-slate-200 bg-white text-slate-700 hover:border-pu-navy'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        <button
          type="button"
          onClick={() => setOnlyOpen((v) => !v)}
          className={`rounded-full px-3 py-1 font-semibold transition ${
            onlyOpen
              ? 'bg-green-100 text-green-800 ring-1 ring-green-300'
              : 'bg-white text-slate-600 ring-1 ring-slate-200'
          }`}
        >
          Open Only
        </button>
        <button
          type="button"
          onClick={() => setOnlyMyZone((v) => !v)}
          className={`rounded-full px-3 py-1 font-semibold transition ${
            onlyMyZone
              ? 'bg-pu-navy-soft text-pu-navy ring-1 ring-pu-navy/30'
              : 'bg-white text-slate-600 ring-1 ring-slate-200'
          }`}
        >
          My Zone
        </button>
        <button
          type="button"
          onClick={() => setOnlyMine((v) => !v)}
          className={`rounded-full px-3 py-1 font-semibold transition ${
            onlyMine
              ? 'bg-pu-gold-soft text-amber-900 ring-1 ring-amber-300'
              : 'bg-white text-slate-600 ring-1 ring-slate-200'
          }`}
        >
          My Requests
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-44 animate-pulse rounded-2xl bg-white/80" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-card">
          <p className="text-sm font-bold text-slate-900">No requests match your filters</p>
          <p className="mt-1 text-xs text-slate-500">
            Post a request so verified Padosis in your hostel or department can help!
          </p>
          <Link
            to="/requests/new"
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-pu-navy px-4 py-2 text-xs font-bold text-white"
          >
            <Plus className="h-4 w-4" />
            Post a Request
          </Link>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((req) => (
            <RequestCard
              key={req.id}
              request={req}
              zonesById={zonesById}
              meetupPointsById={meetupPointsById}
              currentUserId={user?.id}
            />
          ))}
        </div>
      )}
    </AppShell>
  );
}
