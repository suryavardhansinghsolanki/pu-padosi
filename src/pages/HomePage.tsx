import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  Cpu,
  FlaskConical,
  HandHelping,
  Home as HomeIcon,
  Pencil,
  Plus,
  Radio,
  ShieldCheck,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { BalanceNudgeBanner } from '../components/BalanceNudgeBanner';
import { ListingCard } from '../components/ListingCard';
import { RequestCard } from '../components/RequestCard';
import { useAuth } from '../contexts/useAuth';
import { fetchCampusConfig } from '../lib/campusConfig';
import { fetchMyTrustSummary } from '../lib/karma';
import {
  fetchListings,
  fetchMyWishlistIds,
  isListingEffectivelyAvailable,
  toggleWishlistItem,
} from '../lib/listings';
import { fetchBorrowRequests, subscribeToRequestsRealtime } from '../lib/requests';
import type {
  BorrowRequestWithBorrower,
  Department,
  ListingWithOwner,
  MeetupPoint,
  TrustSummary,
  Zone,
} from '../types/database';

const QUICK_CATEGORIES = [
  { label: 'Books & Notes', icon: BookOpen },
  { label: 'Electronics', icon: Cpu },
  { label: 'Stationery', icon: Pencil },
  { label: 'Lab Equipment', icon: FlaskConical },
  { label: 'Sports', icon: Trophy },
  { label: 'Hostel Essentials', icon: HomeIcon },
] as const;

export function HomePage() {
  const { user, profile, karmaBalance } = useAuth();
  const [zonesById, setZonesById] = useState<Map<string, Zone>>(new Map());
  const [departmentsById, setDepartmentsById] = useState<Map<string, Department>>(new Map());
  const [meetupPointsById, setMeetupPointsById] = useState<Map<string, MeetupPoint>>(new Map());
  const [listings, setListings] = useState<ListingWithOwner[]>([]);
  const [openRequests, setOpenRequests] = useState<BorrowRequestWithBorrower[]>([]);
  const [wishlistIds, setWishlistIds] = useState<Set<string>>(new Set());
  const [trustSummary, setTrustSummary] = useState<TrustSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshHome = useCallback(async () => {
    try {
      const [cfg, items, reqs, saved, trust] = await Promise.all([
        fetchCampusConfig(),
        fetchListings(),
        fetchBorrowRequests(),
        user ? fetchMyWishlistIds(user.id) : Promise.resolve(new Set<string>()),
        user ? fetchMyTrustSummary().catch(() => null) : Promise.resolve(null),
      ]);
      setZonesById(new Map(cfg.zones.map((z) => [z.id, z])));
      setDepartmentsById(new Map(cfg.departments.map((d) => [d.id, d])));
      setMeetupPointsById(new Map(cfg.meetupPoints.map((m) => [m.id, m])));
      setListings(items.filter((i) => isListingEffectivelyAvailable(i)));
      setOpenRequests(reqs.filter((r) => r.status === 'open'));
      setWishlistIds(saved);
      setTrustSummary(trust);
    } catch {
      // non-fatal load failure handled by empty/fallback states
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void refreshHome();
    const unsubscribe = subscribeToRequestsRealtime(() => {
      void refreshHome();
    });
    return unsubscribe;
  }, [refreshHome]);

  const zoneName = profile?.zone_id ? zonesById.get(profile.zone_id)?.name ?? 'Campus Zone' : 'Campus Zone';
  const dept = profile?.department_id ? departmentsById.get(profile.department_id) : undefined;
  const deptLabel = dept ? `${dept.program} • ${dept.faculty}` : 'Poornima University';

  const nearbyRequests = useMemo(() => {
    const sorted = [...openRequests].sort((a, b) => {
      const aMatch = profile?.zone_id && a.zone_id === profile.zone_id ? 1 : 0;
      const bMatch = profile?.zone_id && b.zone_id === profile.zone_id ? 1 : 0;
      return bMatch - aMatch;
    });
    return sorted.slice(0, 3);
  }, [openRequests, profile?.zone_id]);

  const nearbyListings = useMemo(() => {
    const sorted = [...listings].sort((a, b) => {
      const aMatch = profile?.zone_id && a.owner?.zone_id === profile.zone_id ? 1 : 0;
      const bMatch = profile?.zone_id && b.owner?.zone_id === profile.zone_id ? 1 : 0;
      return bMatch - aMatch;
    });
    return sorted.slice(0, 6);
  }, [listings, profile?.zone_id]);

  async function handleToggleWishlist(listingId: string, currentlySaved: boolean) {
    if (!user) return;
    setWishlistIds((prev) => {
      const next = new Set(prev);
      if (currentlySaved) next.delete(listingId);
      else next.add(listingId);
      return next;
    });
    try {
      await toggleWishlistItem(user.id, listingId, currentlySaved);
    } catch {
      // ignore optimistic revert edge
    }
  }

  return (
    <AppShell title="Home">
      {/* Hero Banner */}
      <section className="rounded-2xl bg-gradient-to-r from-pu-navy via-[#133682] to-pu-navy-dark p-5 text-white shadow-card sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-pu-gold-bright">
              Verified Campus Member • {profile?.role === 'admin' ? 'Admin & Student' : 'Student'}
            </p>
            <h1 className="mt-1 text-2xl font-extrabold">
              Hello, {profile?.display_name ?? 'Padosi'}!
            </h1>
            <p className="mt-1 text-xs text-slate-200">
              {profile?.year_label} • {zoneName} • {deptLabel}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/leaderboard"
              className="shrink-0 whitespace-nowrap rounded-xl bg-white/10 px-4 py-2 text-center ring-1 ring-white/20 transition hover:bg-white/20"
            >
              <div className="flex items-center justify-center gap-1 text-lg font-extrabold text-pu-gold-bright">
                <Sparkles className="h-4 w-4 shrink-0" />
                {trustSummary?.karma_balance ?? karmaBalance}
              </div>
              <p className="text-[11px] text-slate-200">Karma • Leaderboard</p>
            </Link>

            <Link
              to="/requests/new"
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-pu-gold px-4 py-3 text-xs font-bold text-pu-navy-dark shadow transition hover:bg-pu-gold-bright"
            >
              <HandHelping className="h-4 w-4 shrink-0" />
              Ask / Request
            </Link>

            <Link
              to="/add"
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-white/15 px-4 py-3 text-xs font-bold text-white ring-1 ring-white/25 transition hover:bg-white/25"
            >
              <Plus className="h-4 w-4 shrink-0" />
              List Item
            </Link>

            <Link
              to="/loans"
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-white/15 px-4 py-3 text-xs font-bold text-white ring-1 ring-white/25 transition hover:bg-white/25 lg:hidden"
            >
              My Loans
            </Link>

            {profile?.role === 'admin' && (
              <Link
                to="/admin"
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-white/15 px-4 py-3 text-xs font-bold text-white ring-1 ring-white/25 transition hover:bg-white/25"
              >
                <ShieldCheck className="h-4 w-4 shrink-0 text-pu-gold-bright" />
                Admin Portal
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* Friendly Balance Nudge Banner */}
      {trustSummary && (
        <BalanceNudgeBanner
          loansTaken={trustSummary.loans_taken}
          activeListingsCount={trustSummary.active_listings_count}
        />
      )}

      {/* Quick Access Categories */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Quick Access</h2>
          <Link to="/explore" className="text-xs font-semibold text-pu-navy hover:underline">
            See All →
          </Link>
        </div>
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
          {QUICK_CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            return (
              <Link
                key={cat.label}
                to={`/explore?category=${encodeURIComponent(cat.label)}`}
                className="flex h-full flex-col items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-3.5 text-center shadow-card transition hover:border-pu-navy/40"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-pu-navy-soft text-pu-navy">
                  <Icon className="h-5 w-5" />
                </span>
                <span className="text-xs font-semibold text-slate-800">{cat.label}</span>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Requests Near My Zone (Live Realtime Feed) */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold text-slate-900">Requests Near My Zone</h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-bold text-green-800">
              <Radio className="h-2.5 w-2.5 animate-pulse" />
              Live
            </span>
          </div>
          <Link to="/requests" className="text-xs font-semibold text-pu-navy hover:underline">
            All Requests →
          </Link>
        </div>

        {loading ? (
          <div className="grid gap-4 sm:grid-cols-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-36 animate-pulse rounded-2xl bg-white/80" />
            ))}
          </div>
        ) : nearbyRequests.length === 0 ? (
          <div className="flex flex-col items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 text-center shadow-card sm:flex-row sm:text-left">
            <div>
              <p className="text-sm font-bold text-slate-900">No open requests right now</p>
              <p className="text-xs text-slate-500">
                Need a calculator, lab coat, or charger? Ask your Padosis first!
              </p>
            </div>
            <Link
              to="/requests/new"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-pu-navy px-4 py-2 text-xs font-bold text-white"
            >
              <HandHelping className="h-4 w-4" />
              Post Request
            </Link>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {nearbyRequests.map((req) => (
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
      </section>

      {/* Available Near You (Live DB Listings) */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Available Near You</h2>
          <Link to="/explore" className="text-xs font-semibold text-pu-navy hover:underline">
            Explore All →
          </Link>
        </div>

        {loading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-56 animate-pulse rounded-2xl bg-white/80" />
            ))}
          </div>
        ) : nearbyListings.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-card">
            <p className="text-sm font-bold text-slate-900">No items listed near {zoneName} yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Be the first Padosi to share a book, calculator, or lab item with your hostelmates!
            </p>
            <Link
              to="/add"
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-pu-navy px-4 py-2 text-xs font-bold text-white"
            >
              <Plus className="h-4 w-4" />
              Post First Resource
            </Link>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {nearbyListings.map((item) => (
              <ListingCard
                key={item.id}
                listing={item}
                zonesById={zonesById}
                departmentsById={departmentsById}
                isWishlisted={wishlistIds.has(item.id)}
                onToggleWishlist={handleToggleWishlist}
              />
            ))}
          </div>
        )}
      </section>
    </AppShell>
  );
}
