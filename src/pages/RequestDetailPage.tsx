import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  HandHelping,
  MapPin,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { useAuth } from '../contexts/useAuth';
import { fetchCampusConfig } from '../lib/campusConfig';
import { fetchMyListings } from '../lib/listings';
import {
  acceptRequestOffer,
  cancelBorrowRequest,
  createOfferSchema,
  createRequestOffer,
  fetchBorrowRequestById,
  fetchOffersForRequest,
  formatRequestTimeWindow,
  subscribeToRequestsRealtime,
  withdrawRequestOffer,
} from '../lib/requests';
import type {
  BorrowRequestWithBorrower,
  ListingWithOwner,
  MeetupPoint,
  RequestOfferWithLender,
  Zone,
} from '../types/database';

export function RequestDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();

  const [request, setRequest] = useState<BorrowRequestWithBorrower | null>(null);
  const [offers, setOffers] = useState<RequestOfferWithLender[]>([]);
  const [myListings, setMyListings] = useState<ListingWithOwner[]>([]);
  const [zonesById, setZonesById] = useState<Map<string, Zone>>(new Map());
  const [meetupPoints, setMeetupPoints] = useState<MeetupPoint[]>([]);

  const [offerMessage, setOfferMessage] = useState('');
  const [selectedListingId, setSelectedListingId] = useState('');
  const [selectedMeetupId, setSelectedMeetupId] = useState('');

  const [createdLoanId, setCreatedLoanId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    if (!id) return;
    try {
      const [reqData, offerRows, cfg, ownItems] = await Promise.all([
        fetchBorrowRequestById(id),
        fetchOffersForRequest(id),
        fetchCampusConfig(),
        user ? fetchMyListings(user.id) : Promise.resolve([]),
      ]);

      setRequest(reqData);
      setOffers(offerRows);
      setMyListings(ownItems.filter((item) => item.is_available));
      setZonesById(new Map(cfg.zones.map((z) => [z.id, z])));
      setMeetupPoints(cfg.meetupPoints);
      if (reqData?.meetup_point_id) {
        setSelectedMeetupId((prev) => prev || reqData.meetup_point_id || '');
      }
      setLoading(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load request.');
      setLoading(false);
    }
  }, [id, user]);

  useEffect(() => {
    void loadAll();
    const unsubscribe = subscribeToRequestsRealtime(() => {
      void loadAll();
    });
    return unsubscribe;
  }, [loadAll]);

  const isBorrower = Boolean(user && request && user.id === request.borrower_id);
  const myActiveOffer = offers.find(
    (o) => user && o.lender_id === user.id && (o.status === 'pending' || o.status === 'accepted'),
  );

  const meetupMap = new Map(meetupPoints.map((m) => [m.id, m]));

  async function handleSubmitOffer(e: FormEvent) {
    e.preventDefault();
    if (!user || !request || busy) return;
    setError(null);

    const parsed = createOfferSchema.safeParse({
      message: offerMessage,
      listingId: selectedListingId,
      meetupPointId: selectedMeetupId,
    });

    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Please check your offer details.');
      return;
    }

    setBusy(true);
    try {
      await createRequestOffer(request.id, user.id, parsed.data);
      setOfferMessage('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit offer.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAcceptOffer(offerId: string) {
    if (!request || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await acceptRequestOffer(request.id, offerId);
      if (res.loanId) setCreatedLoanId(res.loanId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not accept offer.');
    } finally {
      setBusy(false);
    }
  }

  async function handleWithdrawOffer(offerId: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await withdrawRequestOffer(offerId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not withdraw offer.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelRequest() {
    if (!request || busy) return;
    setBusy(true);
    setError(null);
    try {
      await cancelBorrowRequest(request.id);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not cancel request.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell title="Request Detail">
      <div>
        <Link
          to="/requests"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-pu-navy hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Live Requests
        </Link>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="h-64 animate-pulse rounded-2xl bg-white" />
      ) : !request ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-card">
          <p className="text-sm font-bold text-slate-900">Borrow request not found</p>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Request Summary */}
          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-card lg:col-span-6">
            <div className="flex items-start justify-between gap-2">
              <span className="rounded-full bg-pu-navy-soft px-3 py-1 text-xs font-bold text-pu-navy">
                {request.category}
              </span>
              <span className="rounded-full bg-green-100 px-3 py-1 text-xs font-bold capitalize text-green-800">
                {request.status}
              </span>
            </div>

            <h1 className="text-xl font-extrabold text-slate-900">{request.title}</h1>
            {request.notes && (
              <p className="whitespace-pre-line text-sm text-slate-700">{request.notes}</p>
            )}

            <div className="space-y-2 rounded-xl bg-pu-surface p-3.5 text-xs text-slate-700">
              <p className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-pu-navy" />
                <strong>Needed:</strong>{' '}
                {formatRequestTimeWindow(request.needed_from, request.needed_until)}
              </p>
              <p className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-pu-navy" />
                <strong>Zone:</strong> {zonesById.get(request.zone_id)?.name ?? 'Campus'}
                {request.meetup_point_id && meetupMap.get(request.meetup_point_id)
                  ? ` • Meetup: ${meetupMap.get(request.meetup_point_id)?.name}`
                  : ''}
              </p>
            </div>

            {/* Public Borrower Card */}
            <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs">
              <div>
                <p className="text-[11px] text-slate-500">Requested by</p>
                <p className="font-bold text-slate-900">
                  {isBorrower ? 'You' : request.borrower?.display_name ?? 'Verified Padosi'} (
                  {request.borrower?.year_label ?? 'Student'})
                </p>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-pu-gold-soft px-2.5 py-1 font-bold text-amber-900">
                <Sparkles className="h-3.5 w-3.5" />
                {request.borrower?.karma_balance ?? 50} Karma
              </span>
            </div>

            {isBorrower && request.status === 'open' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCancelRequest()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-50"
              >
                <XCircle className="h-4 w-4" />
                Cancel Request
              </button>
            )}
          </section>

          {/* Offers Panel */}
          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-card lg:col-span-6">
            {isBorrower ? (
              <>
                <h2 className="text-sm font-bold text-slate-900">
                  Incoming Offers ({offers.length})
                </h2>

                {offers.length === 0 ? (
                  <p className="rounded-xl bg-pu-surface p-4 text-xs text-slate-600">
                    No offers yet. Other students see this request live in their feed and can offer
                    to help.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {offers.map((offer) => (
                      <div
                        key={offer.id}
                        className="rounded-xl border border-slate-200 bg-pu-surface p-3.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-bold text-slate-900">
                            {offer.lender?.display_name ?? 'Campus Padosi'} •{' '}
                            <span className="font-normal text-slate-600">
                              {offer.lender?.year_label ?? 'Student'}
                            </span>
                          </p>
                          <span className="rounded-full bg-white px-2 py-0.5 font-semibold capitalize text-pu-navy ring-1 ring-slate-200">
                            {offer.status}
                          </span>
                        </div>

                        <p className="mt-1.5 text-slate-700">{offer.message}</p>

                        {offer.listingTitle && (
                          <p className="mt-1 text-[11px] font-medium text-pu-navy">
                            Linked listing: {offer.listingTitle}
                          </p>
                        )}
                        {offer.meetup_point_id && meetupMap.get(offer.meetup_point_id) && (
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            Suggested meetup: {meetupMap.get(offer.meetup_point_id)?.name}
                          </p>
                        )}

                        {request.status === 'open' && offer.status === 'pending' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleAcceptOffer(offer.id)}
                            className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-pu-navy px-3.5 py-2 text-xs font-bold text-white hover:bg-pu-navy-light disabled:opacity-50"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 text-pu-gold-bright" />
                            Accept Offer
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {request.status === 'accepted' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-green-200 bg-green-50 p-3 text-xs text-green-900">
                    <span>Offer accepted! Ready for QR handover at your meetup point.</span>
                    <Link
                      to={createdLoanId ? `/loans/${createdLoanId}` : '/loans'}
                      className="rounded-lg bg-pu-navy px-3 py-1.5 font-bold text-white"
                    >
                      Open Loan &amp; QR →
                    </Link>
                  </div>
                )}
              </>
            ) : (
              <>
                <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <HandHelping className="h-4 w-4 text-pu-navy" />
                  Offer to Lend
                </h2>

                {myActiveOffer ? (
                  <div className="space-y-3 rounded-xl border border-pu-navy/20 bg-pu-navy-soft p-4 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-pu-navy">Your Offer</span>
                      <span className="rounded-full bg-white px-2.5 py-0.5 font-bold capitalize text-pu-navy">
                        {myActiveOffer.status}
                      </span>
                    </div>
                    <p className="text-slate-700">{myActiveOffer.message}</p>
                    {myActiveOffer.status === 'pending' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleWithdrawOffer(myActiveOffer.id)}
                        className="rounded-lg border border-red-200 bg-white px-3 py-1.5 font-bold text-red-700 hover:bg-red-50"
                      >
                        Withdraw Offer
                      </button>
                    )}
                  </div>
                ) : request.status !== 'open' ? (
                  <p className="rounded-xl bg-pu-surface p-4 text-xs text-slate-600">
                    This request is already <strong>{request.status}</strong> and no longer accepting
                    new offers.
                  </p>
                ) : (
                  <form onSubmit={handleSubmitOffer} className="space-y-3.5" noValidate>
                    {myListings.length > 0 && (
                      <div>
                        <label
                          htmlFor="offer-listing"
                          className="block text-xs font-semibold text-slate-700"
                        >
                          Link one of your listed items (Optional)
                        </label>
                        <select
                          id="offer-listing"
                          value={selectedListingId}
                          onChange={(e) => setSelectedListingId(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-pu-navy focus:outline-none"
                        >
                          <option value="">Offer without a listing</option>
                          {myListings.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.title}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div>
                      <label
                        htmlFor="offer-meetup"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        Meetup Point
                      </label>
                      <select
                        id="offer-meetup"
                        value={selectedMeetupId}
                        onChange={(e) => setSelectedMeetupId(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-pu-navy focus:outline-none"
                      >
                        <option value="">Flexible campus meetup</option>
                        {meetupPoints.map((mp) => (
                          <option key={mp.id} value={mp.id}>
                            {mp.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="offer-message"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        Message to Borrower *
                      </label>
                      <textarea
                        id="offer-message"
                        rows={3}
                        maxLength={400}
                        placeholder="e.g., I have a Casio fx-991ES free tomorrow morning, can meet at Library at 9:45 AM."
                        value={offerMessage}
                        onChange={(e) => setOfferMessage(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-pu-navy focus:outline-none"
                        required
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full rounded-xl bg-pu-navy py-2.5 text-xs font-bold text-white shadow-sm hover:bg-pu-navy-light disabled:opacity-50"
                    >
                      {busy ? 'Sending Offer...' : 'Send Offer to Lend'}
                    </button>
                  </form>
                )}
              </>
            )}
          </section>
        </div>
      )}
    </AppShell>
  );
}
