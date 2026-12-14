import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Bookmark,
  Clock,
  Flag,
  MapPin,
  Package,
  Send,
  ShieldAlert,
  Sparkles,
  ToggleLeft,
  ToggleRight,
  Trash2,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { PublicReliabilityCard } from '../components/PublicReliabilityCard';
import { ReportBlockModal } from '../components/ReportBlockModal';
import { useAuth } from '../contexts/useAuth';
import {
  fetchMyBorrowEligibility,
  fetchPublicTrustStats,
  meetsBorrowerTier,
} from '../lib/accountability';
import { resolveAvatarUrl } from '../lib/avatars';
import { fetchCampusConfig } from '../lib/campusConfig';
import { computeRequiredStakeKarma } from '../lib/karma';
import { isFreeSharingMode } from '../lib/safety';
import {
  fetchListingById,
  fetchMyWishlistIds,
  formatListingDurationSummary,
  formatListingModeLabel,
  isListingEffectivelyAvailable,
  softDeleteListing,
  toggleListingAvailability,
  toggleWishlistItem,
} from '../lib/listings';
import { requestBorrowSchema, requestListingLoan } from '../lib/loans';
import { toDateTimeLocalValue } from '../lib/requests';
import type {
  BorrowEligibility,
  Department,
  ListingWithOwner,
  MeetupPoint,
  PublicTrustStats,
  Zone,
} from '../types/database';

export function ItemDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [listing, setListing] = useState<ListingWithOwner | null>(null);
  const [zonesById, setZonesById] = useState<Map<string, Zone>>(new Map());
  const [departmentsById, setDepartmentsById] = useState<Map<string, Department>>(new Map());
  const [meetupPoints, setMeetupPoints] = useState<MeetupPoint[]>([]);
  const [dueAt, setDueAt] = useState<string>(() =>
    toDateTimeLocalValue(new Date(Date.now() + 24 * 60 * 60 * 1000)),
  );
  const [meetupPointId, setMeetupPointId] = useState('');
  const [borrowNote, setBorrowNote] = useState('');
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);
  const [ownerAvatarUrl, setOwnerAvatarUrl] = useState<string | null>(null);
  const [eligibility, setEligibility] = useState<BorrowEligibility | null>(null);
  const [ownerTrustStats, setOwnerTrustStats] = useState<PublicTrustStats | null>(null);
  const [myTrustStats, setMyTrustStats] = useState<PublicTrustStats | null>(null);
  const [wishlisted, setWishlisted] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function loadItem() {
      if (!id) return;
      try {
        const [item, cfg, saved, borrowStatus] = await Promise.all([
          fetchListingById(id),
          fetchCampusConfig(),
          user ? fetchMyWishlistIds(user.id) : Promise.resolve(new Set<string>()),
          user ? fetchMyBorrowEligibility().catch(() => null) : Promise.resolve(null),
        ]);
        if (!active) return;
        setListing(item);
        setEligibility(borrowStatus);
        if (item && user) {
          fetchPublicTrustStats([item.owner_id, user.id])
            .then((statsMap) => {
              if (!active) return;
              setOwnerTrustStats(statsMap[item.owner_id] ?? null);
              setMyTrustStats(statsMap[user.id] ?? null);
            })
            .catch(() => {});
        }
        if (item?.owner?.avatar_path) {
          resolveAvatarUrl(item.owner.avatar_path)
            .then((url) => {
              if (active) setOwnerAvatarUrl(url);
            })
            .catch(() => {});
        }
        setZonesById(new Map(cfg.zones.map((z) => [z.id, z])));
        setDepartmentsById(new Map(cfg.departments.map((d) => [d.id, d])));
        setMeetupPoints(cfg.meetupPoints);
        if (cfg.meetupPoints[0]) {
          setMeetupPointId((prev) => prev || cfg.meetupPoints[0]!.id);
        }
        if (item) {
          const defaultHours = Math.min(24, item.max_duration_hours ?? 24);
          let targetMs = Date.now() + defaultHours * 60 * 60 * 1000;
          if (item.available_until) {
            const untilMs = new Date(item.available_until).getTime();
            if (!Number.isNaN(untilMs) && untilMs > Date.now() + 20 * 60 * 1000) {
              targetMs = Math.min(targetMs, untilMs);
            }
          }
          setDueAt(toDateTimeLocalValue(new Date(targetMs)));
        }
        setWishlisted(saved.has(id));
        setLoading(false);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load item details.');
        setLoading(false);
      }
    }
    void loadItem();
    return () => {
      active = false;
    };
  }, [id, user]);

  const isOwner = Boolean(user && listing && user.id === listing.owner_id);
  const effectivelyAvailable = listing
    ? isListingEffectivelyAvailable(listing) && !listing.is_frozen_dispute
    : false;
  const newUserValueBlocked = Boolean(
    eligibility &&
      !eligibility.is_full_access &&
      listing?.estimated_value_inr != null &&
      eligibility.max_allowed_value_inr != null &&
      listing.estimated_value_inr > eligibility.max_allowed_value_inr,
  );
  const stakeInfo = computeRequiredStakeKarma(listing?.estimated_value_inr);
  const insufficientStakeKarma = Boolean(
    eligibility && stakeInfo.stakeKarma > 0 && eligibility.available_karma < stakeInfo.stakeKarma,
  );
  const tierRestricted = Boolean(
    listing?.min_borrower_tier &&
      listing.min_borrower_tier !== 'New' &&
      !meetsBorrowerTier(myTrustStats?.trust_tier ?? 'New', listing.min_borrower_tier),
  );
  const borrowBlockedByEligibility = Boolean(
    (eligibility && (!eligibility.allowed || newUserValueBlocked || insufficientStakeKarma)) ||
      tierRestricted,
  );
  const ownerZone = listing?.owner?.zone_id ? zonesById.get(listing.owner.zone_id)?.name : null;
  const ownerDept = listing?.owner?.department_id
    ? departmentsById.get(listing.owner.department_id)
    : null;

  async function handleToggleWishlist() {
    if (!user || !listing) return;
    setBusy(true);
    try {
      const nextSaved = await toggleWishlistItem(user.id, listing.id, wishlisted);
      setWishlisted(nextSaved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update wishlist.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleAvailability() {
    if (!listing || !isOwner) return;
    setBusy(true);
    try {
      const next = !listing.is_available;
      await toggleListingAvailability(listing.id, next);
      setListing({ ...listing, is_available: next });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update availability.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!listing || !isOwner) return;
    setBusy(true);
    try {
      await softDeleteListing(listing.id);
      navigate('/explore', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete listing.');
      setBusy(false);
    }
  }

  async function handleRequestBorrow(e: FormEvent) {
    e.preventDefault();
    if (!listing || isOwner) return;
    if (borrowBlockedByEligibility) {
      setError(
        eligibility?.reasons[0] ??
          'New members can borrow items up to the campus low-tier limit until they complete starter returns.',
      );
      return;
    }
    setError(null);

    const parsed = requestBorrowSchema.safeParse({
      dueAt,
      meetupPointId,
      note: borrowNote,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check your borrow request details.');
      return;
    }

    setBusy(true);
    try {
      const loan = await requestListingLoan(
        listing.id,
        new Date(parsed.data.dueAt).toISOString(),
        parsed.data.meetupPointId,
        parsed.data.note,
      );
      navigate(`/loans/${loan.id}`, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send borrow request.');
      setBusy(false);
    }
  }

  return (
    <AppShell title="Item Detail">
      <div>
        <Link
          to="/explore"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-pu-navy hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Explore
        </Link>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="h-80 animate-pulse rounded-2xl bg-white" />
      ) : !listing ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-card">
          <p className="text-sm font-bold text-slate-900">Item not found</p>
          <p className="mt-1 text-xs text-slate-500">
            This resource may have been removed or hidden by moderators.
          </p>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Photos */}
          <div className="space-y-3 lg:col-span-7">
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card">
              {listing.photoUrls[activePhotoIndex] ? (
                <img
                  src={listing.photoUrls[activePhotoIndex]}
                  alt={listing.title}
                  className="aspect-[4/3] w-full object-cover"
                />
              ) : (
                <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 bg-pu-navy-soft text-pu-navy/50">
                  <Package className="h-12 w-12" />
                  <span className="text-xs font-semibold">No photos uploaded</span>
                </div>
              )}
            </div>

            {listing.photoUrls.length > 1 && (
              <div className="flex gap-2">
                {listing.photoUrls.map((url, idx) => (
                  <button
                    key={url}
                    type="button"
                    onClick={() => setActivePhotoIndex(idx)}
                    className={`overflow-hidden rounded-xl border-2 transition ${
                      activePhotoIndex === idx ? 'border-pu-navy' : 'border-transparent opacity-70'
                    }`}
                  >
                    <img src={url} alt={`Thumb ${idx + 1}`} className="h-16 w-16 object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Info & Actions */}
          <div className="space-y-4 lg:col-span-5">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
              <div className="flex items-start justify-between gap-3">
                <h1 className="text-xl font-extrabold text-slate-900">{listing.title}</h1>
                <span
                  className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${
                    effectivelyAvailable
                      ? 'bg-green-100 text-green-800'
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {effectivelyAvailable ? 'Available' : 'Unavailable'}
                </span>
              </div>

              <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-600">
                <span className="rounded-full bg-pu-navy px-2.5 py-0.5 font-bold text-pu-gold-bright">
                  {formatListingModeLabel(listing)}
                </span>
                <span className="rounded-full bg-pu-navy-soft px-2.5 py-0.5 font-semibold text-pu-navy">
                  {listing.category}
                </span>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold">
                  Condition: {listing.condition}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-pu-gold-soft px-2.5 py-0.5 font-semibold text-amber-900">
                  <Clock className="h-3 w-3" />
                  {formatListingDurationSummary(listing)}
                </span>
                {listing.estimated_value_inr != null && (
                  <span
                    className="rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold text-slate-700"
                    title="Informational reference value only — not compensation, deposit, or insurance"
                  >
                    Ref. Value (Not Comp.): ₹{listing.estimated_value_inr.toLocaleString('en-IN')}
                  </span>
                )}
              </div>

              <div className="mt-4">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Description
                </h2>
                <p className="mt-1 whitespace-pre-line text-sm text-slate-700">
                  {listing.description}
                </p>
              </div>

              {listing.accessories && listing.accessories.length > 0 && (
                <div className="mt-4 rounded-xl border border-slate-200 bg-pu-surface p-3.5">
                  <p className="text-xs font-bold text-pu-navy">
                    Included Accessories Checklist (Verified at Pickup &amp; Return)
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {listing.accessories.map((item) => (
                      <span
                        key={item}
                        className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200"
                      >
                        ✓ {item}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* Public Owner Card (NEVER exposes email or room_number) */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Owner Details (Public Campus Info)
              </h2>
              <div className="mt-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-full bg-pu-navy text-sm font-bold text-white">
                    {ownerAvatarUrl ? (
                      <img
                        src={ownerAvatarUrl}
                        alt={listing.owner?.display_name ?? 'Owner avatar'}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      (listing.owner?.display_name ?? 'P').slice(0, 1).toUpperCase()
                    )}
                  </span>
                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      {listing.owner?.display_name ?? 'Verified Padosi'}
                    </p>
                    <p className="text-xs text-slate-500">
                      {ownerDept ? `${ownerDept.program} • ` : ''}
                      {listing.owner?.year_label ?? 'Student'}
                    </p>
                  </div>
                </div>

                <span className="inline-flex items-center gap-1 rounded-full bg-pu-gold-soft px-2.5 py-1 text-xs font-bold text-amber-900">
                  <Sparkles className="h-3.5 w-3.5" />
                  {listing.owner?.karma_balance ?? 50}
                </span>
              </div>

              <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-600">
                <MapPin className="h-3.5 w-3.5 text-pu-navy" />
                Zone: <strong>{ownerZone ?? 'PU Campus'}</strong>
              </p>

              <div className="mt-3">
                <PublicReliabilityCard stats={ownerTrustStats} title="Owner Reliability Record" />
              </div>
            </section>

            {/* Actions */}
            <section className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
              {isOwner ? (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggleAvailability()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-pu-navy py-2.5 text-xs font-bold text-white transition hover:bg-pu-navy-light disabled:opacity-50"
                  >
                    {listing.is_available ? (
                      <>
                        <ToggleRight className="h-4 w-4 text-pu-gold-bright" />
                        Mark as Temporarily Unavailable
                      </>
                    ) : (
                      <>
                        <ToggleLeft className="h-4 w-4" />
                        Mark as Available
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDelete()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 py-2.5 text-xs font-bold text-red-700 transition hover:bg-red-100 disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" />
                    Delete Listing
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggleWishlist()}
                    className={`flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-bold transition ${
                      wishlisted
                        ? 'bg-pu-gold text-pu-navy-dark'
                        : 'border border-pu-navy text-pu-navy hover:bg-pu-navy-soft'
                    }`}
                  >
                    <Bookmark className={`h-4 w-4 ${wishlisted ? 'fill-current' : ''}`} />
                    {wishlisted ? 'Saved in Wishlist' : 'Add to Wishlist'}
                  </button>

                  {effectivelyAvailable ? (
                    <form onSubmit={handleRequestBorrow} className="space-y-3 border-t border-slate-100 pt-3">
                      {eligibility && !eligibility.allowed && (
                        <div
                          role="alert"
                          className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-900"
                        >
                          <p className="flex items-center gap-1.5 font-extrabold">
                            <ShieldAlert className="h-4 w-4 shrink-0 text-red-700" />
                            Borrowing Currently Paused
                          </p>
                          <p className="mt-1">
                            {eligibility.reasons[0] ??
                              `Active borrow limit reached (${eligibility.active_borrows}/${eligibility.max_active_borrows}).`}
                          </p>
                          {eligibility.overdue_count > 0 && (
                            <Link
                              to="/loans"
                              className="mt-1.5 inline-block font-bold text-red-800 underline"
                            >
                              Go to My Requests &amp; Loans to return your overdue item →
                            </Link>
                          )}
                        </div>
                      )}

                      {eligibility && eligibility.allowed && newUserValueBlocked && (
                        <div
                          role="status"
                          className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
                        >
                          <p className="flex items-center gap-1.5 font-extrabold">
                            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" />
                            New-Member Tier Limit (Up to ₹
                            {(eligibility.max_allowed_value_inr ?? 500).toLocaleString('en-IN')})
                          </p>
                          <p className="mt-1 text-amber-900">
                            To build campus trust safely, new members start with items valued up to ₹
                            {(eligibility.max_allowed_value_inr ?? 500).toLocaleString('en-IN')}. You have
                            completed{' '}
                            <strong>
                              {eligibility.completed_returns}/{eligibility.new_user_loans_required}
                            </strong>{' '}
                            returns — complete{' '}
                            {Math.max(
                              1,
                              eligibility.new_user_loans_required - eligibility.completed_returns,
                            )}{' '}
                            more return(s) to unlock higher-value items.
                          </p>
                        </div>
                      )}

                      {isFreeSharingMode(listing.listing_mode) && (
                        <div className="rounded-xl border border-blue-200 bg-pu-navy-soft px-3 py-2 text-[11px] font-semibold text-pu-navy">
                          Padosi is free. Never pay anyone. Report if asked.
                        </div>
                      )}

                      {tierRestricted && listing.min_borrower_tier && (
                        <div
                          role="status"
                          className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
                        >
                          <p className="font-extrabold">
                            Requires {listing.min_borrower_tier} Trust Tier
                          </p>
                          <p className="mt-0.5 text-[11px]">
                            Owner prefers {listing.min_borrower_tier}+ members (your tier:{' '}
                            <strong>{myTrustStats?.trust_tier ?? 'New'}</strong>).
                          </p>
                        </div>
                      )}

                      <p className="text-xs font-bold text-slate-900">
                        {listing.listing_mode === 'sell'
                          ? `Request to Buy (₹${listing.price_inr ?? 0})`
                          : listing.listing_mode === 'give_free'
                            ? 'Request Free Item'
                            : listing.listing_mode === 'lend_paid'
                              ? `Request to Rent (₹${listing.price_inr ?? 0})`
                              : 'Request to Borrow'}
                      </p>
                      <div>
                        <label htmlFor="borrow-due" className="block text-[11px] font-semibold text-slate-600">
                          {listing.is_lifetime ? 'Pickup / Handover Time' : 'Return By'}
                        </label>
                        <input
                          id="borrow-due"
                          type="datetime-local"
                          value={dueAt}
                          onChange={(e) => setDueAt(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-pu-navy focus:outline-none"
                          required
                        />
                      </div>

                      <div>
                        <label htmlFor="borrow-meetup" className="block text-[11px] font-semibold text-slate-600">
                          Public Meetup Point
                        </label>
                        <select
                          id="borrow-meetup"
                          value={meetupPointId}
                          onChange={(e) => setMeetupPointId(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-pu-navy focus:outline-none"
                          required
                        >
                          <option value="">Select meetup spot</option>
                          {meetupPoints.map((mp) => (
                            <option key={mp.id} value={mp.id}>
                              {mp.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label htmlFor="borrow-note" className="block text-[11px] font-semibold text-slate-600">
                          Note to Lender (Optional)
                        </label>
                        <input
                          id="borrow-note"
                          type="text"
                          maxLength={400}
                          placeholder="e.g., Need for tomorrow morning lab, will take care."
                          value={borrowNote}
                          onChange={(e) => setBorrowNote(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-pu-navy focus:outline-none"
                        />
                      </div>

                      <div
                        className={`rounded-xl border p-3 text-xs ${
                          insufficientStakeKarma
                            ? 'border-red-200 bg-red-50 text-red-900'
                            : 'border-amber-200 bg-pu-gold-soft/40 text-slate-800'
                        }`}
                      >
                        <p className="flex items-center justify-between gap-2 font-bold">
                          <span>Karma Stake ({stakeInfo.tierLabel} Tier)</span>
                          <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-extrabold text-pu-navy">
                            {stakeInfo.stakeKarma} Karma
                          </span>
                        </p>
                        <p className="mt-1 text-[11px] leading-relaxed">
                          Held only at pickup and auto-released 48h after a clean return (not money).
                          {eligibility && (
                            <>
                              {' '}
                              Your available Karma: <strong>{eligibility.available_karma}</strong>.
                            </>
                          )}
                        </p>
                        {insufficientStakeKarma && (
                          <p className="mt-1 font-semibold text-red-800">
                            Need {stakeInfo.stakeKarma - (eligibility?.available_karma ?? 0)} more available
                            Karma to request this item.
                          </p>
                        )}
                      </div>

                      <button
                        type="submit"
                        disabled={busy || borrowBlockedByEligibility}
                        className="flex w-full items-center justify-center gap-2 rounded-xl bg-pu-navy py-3 text-xs font-bold text-white shadow-sm transition hover:bg-pu-navy-light disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5 text-pu-gold-bright" />
                        {busy ? 'Sending Request...' : 'Request Item'}
                      </button>
                    </form>
                  ) : (
                    <div className="rounded-xl bg-slate-100 p-3 text-xs text-slate-600">
                      {listing.is_frozen_dispute
                        ? 'This item is temporarily frozen while a dispute is under admin review.'
                        : 'This item is currently lent out or marked unavailable by the owner.'}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowReportModal(true)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    <Flag className="h-3.5 w-3.5 text-red-600" />
                    Report Listing / Block Owner
                  </button>
                </>
              )}
            </section>
          </div>

          <ReportBlockModal
            open={showReportModal}
            onClose={() => setShowReportModal(false)}
            targetType="listing"
            targetId={listing.id}
            targetLabel={listing.title}
            targetUserId={listing.owner_id}
            targetUserName={listing.owner?.display_name}
            onBlocked={() => navigate('/explore', { replace: true })}
          />
        </div>
      )}
    </AppShell>
  );
}
