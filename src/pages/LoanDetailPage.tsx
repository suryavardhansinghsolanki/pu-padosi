import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Flag,
  History,
  MapPin,
  MessageSquare,
  ShieldAlert,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { QrHandoverPanel } from '../components/QrHandoverPanel';
import { ReportBlockModal } from '../components/ReportBlockModal';
import { useAuth } from '../contexts/useAuth';
import { fetchLoanEvents, fetchPolicyConfig } from '../lib/accountability';
import { isLoanChatUnlocked } from '../lib/chat';
import { fetchCampusConfig } from '../lib/campusConfig';
import {
  areAllAccessoriesChecked,
  ATTESTED_DISPUTE_CATEGORIES,
  checkInAtMeetup,
  fetchHandoversForLoan,
  fetchLoanById,
  fetchLoanCheckins,
  getNoShowWaitStatus,
  reportHandoverNoShow,
  respondAttestedPickup,
  transitionLoanStatus,
} from '../lib/loans';
import { syncLoanReminders } from '../lib/notifications';
import type {
  HandoverRecord,
  LoanCheckinRecord,
  LoanEventRecord,
  LoanWithParties,
  MeetupPoint,
} from '../types/database';

export function LoanDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();

  const [loan, setLoan] = useState<LoanWithParties | null>(null);
  const [handovers, setHandovers] = useState<HandoverRecord[]>([]);
  const [checkins, setCheckins] = useState<LoanCheckinRecord[]>([]);
  const [events, setEvents] = useState<LoanEventRecord[]>([]);
  const [graceMinutes, setGraceMinutes] = useState<number>(30);
  const [meetupPointsById, setMeetupPointsById] = useState<Map<string, MeetupPoint>>(new Map());
  const [disputeReason, setDisputeReason] = useState('');
  const [showDisputeBox, setShowDisputeBox] = useState(false);
  const [showAttestedDisputeBox, setShowAttestedDisputeBox] = useState(false);
  const [attestedDisputeCat, setAttestedDisputeCat] = useState<string>('not_received');
  const [attestedDisputeReason, setAttestedDisputeReason] = useState('');
  const [attestedAccessories, setAttestedAccessories] = useState<string[]>([]);
  const [showReportModal, setShowReportModal] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLoan = useCallback(async () => {
    if (!id) return;
    try {
      await syncLoanReminders();
      const [loanData, handoverRows, checkinRows, eventRows, policyRows, cfg] = await Promise.all([
        fetchLoanById(id),
        fetchHandoversForLoan(id),
        fetchLoanCheckins(id),
        fetchLoanEvents(id),
        fetchPolicyConfig().catch(() => []),
        fetchCampusConfig(),
      ]);
      setLoan(loanData);
      setHandovers(handoverRows);
      setCheckins(checkinRows);
      setEvents(eventRows);
      const gracePolicy = policyRows.find((p) => p.key === 'pickup_checkin_grace_minutes');
      if (gracePolicy && typeof gracePolicy.value_json === 'number') {
        setGraceMinutes(gracePolicy.value_json);
      }
      setMeetupPointsById(new Map(cfg.meetupPoints.map((m) => [m.id, m])));
      setLoading(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load loan details.');
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void loadLoan();
  }, [loadLoan]);

  const isLender = Boolean(user && loan && user.id === loan.lender_id);
  const isBorrower = Boolean(user && loan && user.id === loan.borrower_id);
  const pickupHandover = handovers.find((h) => h.phase === 'pickup');
  const returnHandover = handovers.find((h) => h.phase === 'return');
  const activeCheckinPhase = loan?.status === 'accepted' ? 'pickup' : 'return';
  const myCheckin = checkins.find(
    (c) => c.phase === activeCheckinPhase && c.user_id === user?.id,
  );
  const peerCheckin = checkins.find(
    (c) => c.phase === activeCheckinPhase && c.user_id !== user?.id,
  );
  const noShowWait = getNoShowWaitStatus(myCheckin?.checked_in_at, graceMinutes);
  const isPendingAttestedConfirm = Boolean(
    pickupHandover &&
      pickupHandover.method === 'lender_attested' &&
      !pickupHandover.confirmed_at &&
      (loan?.status === 'handed_over' || loan?.status === 'overdue'),
  );

  async function handleTransition(nextStatus: 'accepted' | 'rejected' | 'cancelled' | 'disputed', reason?: string) {
    if (!loan) return;
    setBusy(true);
    setError(null);
    try {
      await transitionLoanStatus(loan.id, nextStatus, reason);
      setShowDisputeBox(false);
      await loadLoan();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckIn() {
    if (!loan) return;
    setBusy(true);
    setError(null);
    try {
      await checkInAtMeetup(loan.id, activeCheckinPhase);
      await loadLoan();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Check-in failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleReportNoShow() {
    if (!loan) return;
    setBusy(true);
    setError(null);
    try {
      await reportHandoverNoShow(loan.id, activeCheckinPhase);
      await loadLoan();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not report no-show.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRespondAttested(decision: 'confirm' | 'dispute') {
    if (!loan) return;
    setBusy(true);
    setError(null);
    try {
      await respondAttestedPickup(loan.id, decision, {
        disputeCategory: attestedDisputeCat,
        reason: attestedDisputeReason,
        checklist: attestedAccessories,
      });
      setShowAttestedDisputeBox(false);
      await loadLoan();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit response.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell title="Loan Detail">
      <div>
        <Link
          to="/loans"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-pu-navy hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to My Requests
        </Link>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="h-72 animate-pulse rounded-2xl bg-white" />
      ) : !loan ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-card">
          <p className="text-sm font-bold text-slate-900">Loan not found or access restricted</p>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Top Loan Summary Card */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-pu-navy">
                  {isLender ? 'You are Lending' : 'You are Borrowing'}
                </p>
                <h1 className="mt-0.5 text-xl font-extrabold text-slate-900">{loan.item_title}</h1>
              </div>
              <span className="rounded-full bg-pu-navy px-3 py-1 text-xs font-bold uppercase tracking-wide text-pu-gold-bright">
                {loan.status.replace('_', ' ')}
              </span>
            </div>

            <div className="mt-4 grid gap-3 rounded-xl bg-pu-surface p-4 text-xs sm:grid-cols-2">
              <p className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-pu-navy" />
                <span>
                  <strong>Return Due:</strong>{' '}
                  {new Date(loan.due_at).toLocaleString('en-IN', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </span>
              </p>
              <p className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-pu-navy" />
                <span>
                  <strong>Meetup Point:</strong>{' '}
                  {loan.meetup_point_id
                    ? meetupPointsById.get(loan.meetup_point_id)?.name ?? 'Campus Spot'
                    : 'Main Gate Hub'}
                </span>
              </p>
              <p>
                <strong>Lender:</strong> {loan.lender?.display_name ?? 'Padosi'}
              </p>
              <p>
                <strong>Borrower:</strong> {loan.borrower?.display_name ?? 'Padosi'}
              </p>
              {loan.estimated_value_inr != null && (
                <p className="sm:col-span-2">
                  <strong>Declared Original Value (Claim Reference):</strong> ₹
                  {loan.estimated_value_inr.toLocaleString('en-IN')}
                </p>
              )}
            </div>

            {loan.borrower_note && (
              <p className="mt-3 text-xs text-slate-600">
                <strong>Note:</strong> {loan.borrower_note}
              </p>
            )}

            {/* State Actions */}
            <div className="mt-4 flex flex-wrap gap-2">
              {loan.status === 'requested' && isLender && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTransition('accepted')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-pu-navy px-4 py-2 text-xs font-bold text-white hover:bg-pu-navy-light disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4 text-pu-gold-bright" />
                    Accept Request
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTransition('rejected')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-50"
                  >
                    <XCircle className="h-4 w-4" />
                    Reject
                  </button>
                </>
              )}

              {((loan.status === 'requested' && isBorrower) || loan.status === 'accepted') && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleTransition('cancelled')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  Cancel Loan
                </button>
              )}

              {(loan.status === 'handed_over' || loan.status === 'overdue') && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setShowDisputeBox((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-bold text-red-700 hover:bg-red-100"
                >
                  <AlertTriangle className="h-4 w-4" />
                  Report / Dispute Issue
                </button>
              )}

              {isLoanChatUnlocked(loan.status) && (
                <Link
                  to={`/chat/${loan.id}`}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-pu-navy-soft px-4 py-2 text-xs font-bold text-pu-navy"
                >
                  <MessageSquare className="h-4 w-4" />
                  Open Loan Chat
                </Link>
              )}

              {(isLender || isBorrower) && (
                <button
                  type="button"
                  onClick={() => setShowReportModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  <Flag className="h-3.5 w-3.5 text-red-600" />
                  Report / Block
                </button>
              )}
            </div>

            {showDisputeBox && (
              <div className="mt-4 space-y-2 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs">
                <label htmlFor="dispute-reason" className="block font-bold text-red-900">
                  Describe the issue (damage, loss, missing accessory, unreturned item)
                </label>
                {loan.estimated_value_inr != null && (
                  <p className="font-semibold text-red-800">
                    Declared Item Value for Claim Reference: ₹
                    {loan.estimated_value_inr.toLocaleString('en-IN')}
                  </p>
                )}
                <textarea
                  id="dispute-reason"
                  rows={2}
                  value={disputeReason}
                  onChange={(e) => setDisputeReason(e.target.value)}
                  className="w-full rounded-lg border border-red-200 bg-white p-2 text-xs"
                />
                <button
                  type="button"
                  disabled={busy || disputeReason.trim().length < 5}
                  onClick={() => void handleTransition('disputed', disputeReason)}
                  className="rounded-lg bg-red-700 px-3.5 py-1.5 font-bold text-white disabled:opacity-50"
                >
                  Submit Dispute
                </button>
              </div>
            )}
          </section>

          {/* Meetup Check-In ("I'm Here") & No-Show Protection */}
          {(isLender || isBorrower) &&
            (loan.status === 'accepted' ||
              loan.status === 'handed_over' ||
              loan.status === 'overdue') && (
              <section className="rounded-2xl border border-slate-200 bg-white p-5 text-xs shadow-card">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                      <MapPin className="h-4 w-4 text-pu-navy" />
                      Meetup Check-In ({activeCheckinPhase === 'pickup' ? 'Pickup' : 'Return'})
                    </h2>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Tap &ldquo;I&apos;m here&rdquo; when you arrive at the public meetup point.
                      Late cancel without notice or no-show carries a Karma penalty.
                    </p>
                  </div>
                  {!myCheckin ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleCheckIn()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-pu-navy px-4 py-2 font-bold text-white shadow-sm hover:bg-pu-navy-light disabled:opacity-50"
                    >
                      <UserCheck className="h-4 w-4 text-pu-gold-bright" />
                      I&apos;m Here
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-3 py-1 font-bold text-green-800">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      You checked in{' '}
                      {new Date(myCheckin.checked_in_at).toLocaleTimeString('en-IN', {
                        timeStyle: 'short',
                      })}
                    </span>
                  )}
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-pu-surface p-3">
                  <span className="text-slate-700">
                    <strong>Peer status:</strong>{' '}
                    {peerCheckin
                      ? `Checked in at ${new Date(peerCheckin.checked_in_at).toLocaleTimeString(
                          'en-IN',
                          { timeStyle: 'short' },
                        )}`
                      : 'Not checked in yet'}
                  </span>

                  {myCheckin && !peerCheckin && (
                    noShowWait.eligible ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleReportNoShow()}
                        className="inline-flex items-center gap-1 rounded-lg bg-red-700 px-3 py-1.5 font-bold text-white hover:bg-red-800 disabled:opacity-50"
                      >
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Report Peer No-Show
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                        <Clock className="h-3.5 w-3.5" />
                        No-show report unlocks in {noShowWait.minutesRemaining} min
                      </span>
                    )
                  )}
                </div>
              </section>
            )}

          {/* Lender-Attested Fallback 24h Confirmation / Dispute Card */}
          {isPendingAttestedConfirm && pickupHandover && (
            <section className="space-y-3 rounded-2xl border border-amber-300 bg-amber-50 p-5 text-xs shadow-card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-amber-950">
                  <AlertTriangle className="h-4 w-4 text-amber-700" />
                  Lender-Attested Pickup — Awaiting Confirmation
                </h2>
                <span className="rounded-full bg-amber-200 px-2.5 py-0.5 text-[10px] font-bold text-amber-950">
                  Method: lender_attested
                </span>
              </div>
              <p className="text-amber-900">
                The lender confirmed handing this item over without a QR scan.
                {pickupHandover.confirm_deadline
                  ? ` Auto-confirms on ${new Date(pickupHandover.confirm_deadline).toLocaleString(
                      'en-IN',
                      { dateStyle: 'medium', timeStyle: 'short' },
                    )} unless confirmed or disputed earlier.`
                  : ''}
              </p>

              {isBorrower && (
                <div className="space-y-3 rounded-xl border border-amber-200 bg-white p-3.5">
                  {loan.accessories_snapshot && loan.accessories_snapshot.length > 0 && (
                    <div>
                      <p className="font-bold text-slate-900">
                        Confirm Received Accessories:
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        {loan.accessories_snapshot.map((acc) => (
                          <label key={acc} className="inline-flex cursor-pointer items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={attestedAccessories.includes(acc)}
                              onChange={() =>
                                setAttestedAccessories((prev) =>
                                  prev.includes(acc)
                                    ? prev.filter((x) => x !== acc)
                                    : [...prev, acc],
                                )
                              }
                              className="h-4 w-4 rounded border-slate-300 text-pu-navy"
                            />
                            <span>{acc}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={
                        busy ||
                        !areAllAccessoriesChecked(loan.accessories_snapshot, attestedAccessories)
                      }
                      onClick={() => void handleRespondAttested('confirm')}
                      className="rounded-xl bg-green-700 px-4 py-2 font-bold text-white hover:bg-green-800 disabled:opacity-50"
                    >
                      Confirm I Received Item
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setShowAttestedDisputeBox((v) => !v)}
                      className="rounded-xl border border-red-300 bg-red-50 px-4 py-2 font-bold text-red-700 hover:bg-red-100"
                    >
                      Dispute: Didn&apos;t Receive / Not as Described
                    </button>
                  </div>

                  {showAttestedDisputeBox && (
                    <div className="space-y-2 border-t border-slate-100 pt-2.5">
                      <select
                        value={attestedDisputeCat}
                        onChange={(e) => setAttestedDisputeCat(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                      >
                        {ATTESTED_DISPUTE_CATEGORIES.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                      <textarea
                        rows={2}
                        value={attestedDisputeReason}
                        onChange={(e) => setAttestedDisputeReason(e.target.value)}
                        placeholder="Describe why you are disputing this handover..."
                        className="w-full rounded-lg border border-red-200 p-2"
                      />
                      <button
                        type="button"
                        disabled={busy || attestedDisputeReason.trim().length < 5}
                        onClick={() => void handleRespondAttested('dispute')}
                        className="rounded-lg bg-red-700 px-3.5 py-1.5 font-bold text-white disabled:opacity-50"
                      >
                        Submit Handover Dispute
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Accessories Snapshot Info */}
          {loan.accessories_snapshot && loan.accessories_snapshot.length > 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-4 text-xs shadow-card">
              <p className="flex items-center gap-1.5 font-bold text-pu-navy">
                <ClipboardCheck className="h-4 w-4" />
                Included Accessories Snapshot
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {loan.accessories_snapshot.map((acc) => (
                  <span
                    key={acc}
                    className="rounded-full bg-pu-surface px-2.5 py-0.5 font-semibold text-slate-700 ring-1 ring-slate-200"
                  >
                    {acc}
                  </span>
                ))}
              </div>
            </section>
          )}

          {/* Active QR Handover Panel */}
          {loan.status === 'accepted' && (isLender || isBorrower) && (
            <QrHandoverPanel
              loan={loan}
              phase="pickup"
              isLender={isLender}
              existingHandover={pickupHandover}
              onCompleted={loadLoan}
            />
          )}

          {(loan.status === 'handed_over' || loan.status === 'overdue') &&
            (isLender || isBorrower) && (
              <QrHandoverPanel
                loan={loan}
                phase="return"
                isLender={isLender}
                existingHandover={returnHandover}
                onCompleted={loadLoan}
              />
            )}

          {/* Saved Condition Photos & Timestamps */}
          {(pickupHandover || returnHandover) && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
              <h2 className="text-sm font-bold text-slate-900">Verified Condition Photos</h2>
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                {[
                  { label: 'Pickup Handover', rec: pickupHandover },
                  { label: 'Return Handover', rec: returnHandover },
                ].map(({ label, rec }) =>
                  rec ? (
                    <div key={label} className="rounded-xl border border-slate-200 bg-pu-surface p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <p className="font-bold text-pu-navy">{label}</p>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            rec.method === 'lender_attested'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-green-100 text-green-800'
                          }`}
                        >
                          Method: {rec.method ?? 'qr'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {rec.confirmed_at
                          ? `Confirmed ${new Date(rec.confirmed_at).toLocaleString('en-IN')}${
                              rec.confirmed_by ? ` (${rec.confirmed_by})` : ''
                            }`
                          : 'Awaiting confirmation'}
                      </p>
                      <div className="mt-2.5 grid grid-cols-2 gap-2">
                        {rec.lenderPhotoUrl && (
                          <div>
                            <p className="mb-1 text-[10px] font-semibold text-slate-500">Lender</p>
                            <img
                              src={rec.lenderPhotoUrl}
                              alt={`${label} lender`}
                              className="aspect-square w-full rounded-lg object-cover"
                            />
                          </div>
                        )}
                        {rec.borrowerPhotoUrl && (
                          <div>
                            <p className="mb-1 text-[10px] font-semibold text-slate-500">Borrower</p>
                            <img
                              src={rec.borrowerPhotoUrl}
                              alt={`${label} borrower`}
                              className="aspect-square w-full rounded-lg object-cover"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  ) : null,
                )}
              </div>
            </section>
          )}
          {/* Chronological Verified Loan Events Timeline */}
          {events.length > 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
              <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                <History className="h-4 w-4 text-pu-navy" />
                Verified Loan Timeline ({events.length})
              </h2>
              <ol className="mt-3 space-y-2 border-l-2 border-pu-navy/20 pl-3.5 text-xs">
                {events.map((ev) => (
                  <li key={ev.id} className="relative">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-800">
                        {ev.event_type.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {new Date(ev.created_at).toLocaleString('en-IN', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Actor: <span className="capitalize font-semibold">{ev.actor_role}</span>
                      {ev.from_status || ev.to_status
                        ? ` • ${ev.from_status ?? 'start'} → ${ev.to_status ?? ''}`
                        : ''}
                    </p>
                  </li>
                ))}
              </ol>
            </section>
          )}
          <ReportBlockModal
            open={showReportModal}
            onClose={() => setShowReportModal(false)}
            targetType="loan"
            targetId={loan.id}
            targetLabel={loan.item_title}
            targetUserId={isLender ? loan.borrower_id : loan.lender_id}
            targetUserName={
              isLender ? loan.borrower?.display_name : loan.lender?.display_name
            }
          />
        </div>
      )}
    </AppShell>
  );
}
