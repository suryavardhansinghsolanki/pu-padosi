import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bookmark, Plus, Search, SlidersHorizontal } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { ListingCard } from '../components/ListingCard';
import { useAuth } from '../contexts/useAuth';
import { fetchCampusConfig } from '../lib/campusConfig';
import {
  fetchListings,
  fetchMyWishlistIds,
  isListingEffectivelyAvailable,
  toggleWishlistItem,
} from '../lib/listings';
import { fetchMyBlockedUserIds } from '../lib/safety';
import {
  LISTING_CATEGORIES,
  type Department,
  type ListingCategory,
  type ListingWithOwner,
  type Zone,
} from '../types/database';

export function ExplorePage() {
  const { user, profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialCat = searchParams.get('category');
  const [selectedCategory, setSelectedCategory] = useState<'All' | ListingCategory>(
    LISTING_CATEGORIES.includes(initialCat as ListingCategory)
      ? (initialCat as ListingCategory)
      : 'All',
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyMyZone, setOnlyMyZone] = useState(false);
  const [onlyMyDept, setOnlyMyDept] = useState(false);
  const [onlyAvailable, setOnlyAvailable] = useState(true);
  const [onlyWishlist, setOnlyWishlist] = useState(false);

  const [listings, setListings] = useState<ListingWithOwner[]>([]);
  const [wishlistIds, setWishlistIds] = useState<Set<string>>(new Set());
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set());
  const [zonesById, setZonesById] = useState<Map<string, Zone>>(new Map());
  const [departmentsById, setDepartmentsById] = useState<Map<string, Department>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function loadExplore() {
      try {
        const [items, cfg, saved, blocked] = await Promise.all([
          fetchListings(),
          fetchCampusConfig(),
          user ? fetchMyWishlistIds(user.id) : Promise.resolve(new Set<string>()),
          user ? fetchMyBlockedUserIds(user.id) : Promise.resolve(new Set<string>()),
        ]);

        if (!active) return;
        setListings(items);
        setWishlistIds(saved);
        setBlockedIds(blocked);
        setZonesById(new Map(cfg.zones.map((z) => [z.id, z])));
        setDepartmentsById(new Map(cfg.departments.map((d) => [d.id, d])));
        setLoading(false);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load campus items.');
        setLoading(false);
      }
    }
    void loadExplore();
    return () => {
      active = false;
    };
  }, [user]);

  function handleCategoryChange(cat: 'All' | ListingCategory) {
    setSelectedCategory(cat);
    if (cat === 'All') {
      searchParams.delete('category');
    } else {
      searchParams.set('category', cat);
    }
    setSearchParams(searchParams, { replace: true });
  }

  async function handleToggleWishlist(listingId: string, currentlySaved: boolean) {
    if (!user) return;
    // Optimistic update
    setWishlistIds((prev) => {
      const next = new Set(prev);
      if (currentlySaved) next.delete(listingId);
      else next.add(listingId);
      return next;
    });
    try {
      await toggleWishlistItem(user.id, listingId, currentlySaved);
    } catch {
      // Revert on failure
      setWishlistIds((prev) => {
        const next = new Set(prev);
        if (currentlySaved) next.add(listingId);
        else next.delete(listingId);
        return next;
      });
    }
  }

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return listings.filter((item) => {
      if (blockedIds.has(item.owner_id)) return false;
      if (selectedCategory !== 'All' && item.category !== selectedCategory) return false;
      if (onlyAvailable && !isListingEffectivelyAvailable(item)) return false;
      if (onlyMyZone && profile?.zone_id && item.owner?.zone_id !== profile.zone_id) return false;
      if (onlyMyDept && profile?.department_id && item.owner?.department_id !== profile.department_id)
        return false;
      if (onlyWishlist && !wishlistIds.has(item.id)) return false;
      if (q) {
        const haystack = `${item.title} ${item.description} ${item.category}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    blockedIds,
    listings,
    onlyAvailable,
    onlyMyDept,
    onlyMyZone,
    onlyWishlist,
    profile?.department_id,
    profile?.zone_id,
    searchQuery,
    selectedCategory,
    wishlistIds,
  ]);

  return (
    <AppShell title="Explore">
      {/* Search + Quick Add */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search resources (calculator, notes, lab coat...)"
            className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm shadow-sm focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
          />
        </div>
        <Link
          to="/add"
          className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-pu-navy px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-pu-navy-light"
        >
          <Plus className="h-4 w-4" />
          List Item
        </Link>
      </div>

      {/* Category Pills */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {(['All', ...LISTING_CATEGORIES] as const).map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => handleCategoryChange(cat)}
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

      {/* Campus Filters */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="inline-flex items-center gap-1 font-semibold text-slate-500">
          <SlidersHorizontal className="h-3.5 w-3.5" />
          Filters:
        </span>
        <button
          type="button"
          onClick={() => setOnlyAvailable((v) => !v)}
          className={`rounded-full px-3 py-1 font-semibold transition ${
            onlyAvailable
              ? 'bg-green-100 text-green-800 ring-1 ring-green-300'
              : 'bg-white text-slate-600 ring-1 ring-slate-200'
          }`}
        >
          Available Only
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
          onClick={() => setOnlyMyDept((v) => !v)}
          className={`rounded-full px-3 py-1 font-semibold transition ${
            onlyMyDept
              ? 'bg-pu-navy-soft text-pu-navy ring-1 ring-pu-navy/30'
              : 'bg-white text-slate-600 ring-1 ring-slate-200'
          }`}
        >
          My Department
        </button>
        <button
          type="button"
          onClick={() => setOnlyWishlist((v) => !v)}
          className={`inline-flex items-center gap-1 rounded-full px-3 py-1 font-semibold transition ${
            onlyWishlist
              ? 'bg-pu-gold-soft text-amber-900 ring-1 ring-amber-300'
              : 'bg-white text-slate-600 ring-1 ring-slate-200'
          }`}
        >
          <Bookmark className="h-3 w-3" />
          Wishlist ({wishlistIds.size})
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-64 animate-pulse rounded-2xl bg-white/80" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-card">
          <p className="text-sm font-bold text-slate-900">No matching campus items found</p>
          <p className="mt-1 text-xs text-slate-500">
            Try clearing a filter or be the first Padosi to share something useful!
          </p>
          <Link
            to="/add"
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-pu-navy px-4 py-2 text-xs font-bold text-white"
          >
            <Plus className="h-4 w-4" />
            Add a Resource
          </Link>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((item) => (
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
    </AppShell>
  );
}
