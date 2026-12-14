import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  BellRing,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Flag,
  History,
  ImagePlus,
  Lock,
  MapPin,
  MessageSquare,
  Scale,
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
  appealDisputeDecision,
  canOpenLoanDispute,
  DISPUTE_CATEGORIES,
  fetchDisputesForLoan,
  getDisputeResponseWindowStatus,
  openLoanDispute,
  respondToLoanDispute,
} from '../lib/disputes';
import { computeRequiredStakeKarma } from '../lib/karma';
import {
  areAllAccessoriesChecked,
  ATTESTED_DISPUTE_CATEGORIES,
  canRequestExtensionSummary,
  checkInAtMeetup,
  fetchHandoversForLoan,
  fetchLoanById,
  fetchLoanCheckins,
  fetchLoanExtensions,
  getNoShowWaitStatus,
  getNudgeCooldownStatus,
  reportHandoverNoShow,
  requestLoanExtension,
  respondAttestedPickup,
  respondLoanExtension,
  sendLoanNudge,
  transitionLoanStatus,
} from '../lib/loans';
import { syncLoanReminders } from '../lib/notifications';
import type {
  DisputeCategory,
  HandoverRecord,
  LoanCheckinRecord,
  LoanDisputeRecord,
  LoanEventRecord,
  LoanExtensionRecord,
  LoanWithParties,
  MeetupPoint,
} from '../types/database';

export function LoanDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();

  const [loan, setLoan] = useState<LoanWithParties | null>(null);
  const [handovers, setHandovers] = useState<HandoverRecord[]>([]);
  const [checkins, setCheckins] = useState<LoanCheckinRecord[]>([]);
  const [extensions, setExtensions] = useState<LoanExtensionRecord[]>([]);
  const [disputes, setDisputes] = useState<LoanDisputeRecord[]>([]);
  const [events, setEvents] = useState<LoanEventRecord[]>([]);
  const [graceMinutes, setGraceMinutes] = useState<number>(30);
  const [nudgeCooldownHours, setNudgeCooldownHours] = useState<number>(24);
  const [maxExtensions, setMaxExtensions] = useState<number>(1);
  const [maxExtensionHours, setMaxExtensionHours] = useState<number>(48);
  const [disputeWindowHours, setDisputeWindowHours] = useState<number>(48);
  const [maxAppeals, setMaxAppeals] = useState<number>(1);
  const [retentionDays, setRetentionDays] = useState<number>(30);
  const [extHours, setExtHours] = useState<number>(24);
  const [extReason, setExtReason] = useState('');
  const [meetupPointsById, setMeetupPointsById] = useState<Map<string, MeetupPoint>>(new Map());
  const [disputeCategory, setDisputeCategory] = useState<DisputeCategory>('damage');
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeFiles, setDisputeFiles] = useState<File[]>([]);
  const [responseText, setResponseText] = useState('');
  const [responseFiles, setResponseFiles] = useState<File[]>([]);
  const [appealText, setAppealText] = useState('');
  const [showDisputeBox, setShowDisputeBox] = useState(false);
  const [showAttestedDisputeBox, setShowAttestedDisputeBox] = useState(false);
  const [attestedDisputeCat, setAttestedDisputeCat] = useState<string>('not_received');
  const [attestedDisputeReason, setAttestedDisputeReason] = useState('');
  const [attestedAccessories, setAttestedAccessories] = useState<string[]>([]);
  const [showReportModal, setShowReportModal] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const loadLoan = useCallback(async () => {
    if (!id) return;
    try {
      await syncLoanReminders();
      const [
        loanData,
        handoverRows,
        checkinRows,
        extensionRows,
        disputeRows,
        eventRows,
        policyRows,
        cfg,
      ] = await Promise.all([
        fetchLoanById(id),
        fetchHandoversForLoan(id),
        fetchLoanCheckins(id),
        fetchLoanExtensions(id),
        fetchDisputesForLoan(id),
        fetchLoanEvents(id),
        fetchPolicyConfig().catch(() => []),
        fetchCampusConfig(),
      ]);
      setLoan(loanData);
      setHandovers(handoverRows);
      setCheckins(checkinRows);
      setExtensions(extensionRows);
      setDisputes(disputeRows);
      setEvents(eventRows);
      const gracePolicy = policyRows.find((p) => p.key === 'pickup_checkin_grace_minutes');
      if (gracePolicy && typeof gracePolicy.value_json === 'number') {
        setGraceMinutes(gracePolicy.value_json);
      }
      const cooldownPolicy = policyRows.find((p) => p.key === 'nudge_cooldown_hours');
      if (cooldownPolicy && typeof cooldownPolicy.value_json === 'number') {
        setNudgeCooldownHours(cooldownPolicy.value_json);
      }
      const maxExtPolicy = policyRows.find((p) => p.key === 'max_extensions');
      if (maxExtPolicy && typeof maxExtPolicy.value_json === 'number') {
        setMaxExtensions(maxExtPolicy.value_json);
      }
      const maxHoursPolicy = policyRows.find((p) => p.key === 'max_extension_hours');
      if (maxHoursPolicy && typeof maxHoursPolicy.value_json === 'number') {
        setMaxExtensionHours(maxHoursPolicy.value_json);
        setExtHours((prev) => Math.min(prev, maxHoursPolicy.value_json as number));
      }
      const dispWinPolicy = policyRows.find((p) => p.key === 'dispute_window_after_return_hours');
      if (dispWinPolicy && typeof dispWinPolicy.value_json === 'number') {
        setDisputeWindowHours(dispWinPolicy.value_json);
      }
      const maxAppealPolicy = policyRows.find((p) => p.key === 'max_appeals_per_decision');
      if (maxAppealPolicy && typeof maxAppealPolicy.value_json === 'number') {
        setMaxAppeals(maxAppealPolicy.value_json);
      }
      const retPolicy = policyRows.find((p) => p.key === 'closed_dispute_retention_days');
      if (retPolicy && typeof retPolicy.value_json === 'number') {
        setRetentionDays(retPolicy.value_json);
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
  const nudgeCooldown = getNudgeCooldownStatus(loan?.last_nudged_at, nudgeCooldownHours);
  const extSummary = loan
    ? canRequestExtensionSummary(loan, extensions, maxExtensions)
    : { eligible: false, pendingExtension: null, reason: null };
  const extHourPresets = [12, 24, 48].filter((h) => h <= maxExtensionHours);
  const extensionHourOptions = extHourPresets.length > 0 ? extHourPresets : [maxExtensionHours];
  const disputeEligibility = loan
    ? canOpenLoanDispute(loan, disputes, disputeWindowHours)
    : { eligible: false, hoursRemaining: 0, reason: null };
  const latestDispute = disputes[0] ?? null;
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
    setActionMessage(null);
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

  async function handleSendNudge() {
    if (!loan) return;
    setBusy(true);
    setError(null);
    setActionMessage(null);
    try {
      await sendLoanNudge(loan.id);
      setActionMessage('Friendly return nudge sent to borrower.');
      await loadLoan();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send return nudge.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestExtension(e: FormEvent) {
    e.preventDefault();
    if (!loan) return;
    setBusy(true);
    setError(null);
    setActionMessage(null);
    try {
      await requestLoanExtension(loan.id, extHours, extReason);
      setExtReason('');
      setActionMessage(`Extension request (+${extHours}h) sent to lender.`);
      await loadLoan();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request extension.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRespondExtension(extensionId: string, approve: boolean) {
    setBusy(true);
    setError(null);
    setActionMessage(null);
    try {
      await respondLoanExtension(extensionId, approve);
      setActionMessage(
        approve
          ? 'Extension approved and return due time updated.'
          : 'Extension request declined.',
      );
      await loadLoan();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not respond to extension.');
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenDispute(e: FormEvent) {
    e.preventDefault();
    if (!loan) return;
    setBusy(true);
    setError(null);
    setActionMessage(null);
    try {
      await openLoanDispute(loan.id, disputeCategory, disputeReason, disputeFiles);
      setDisputeReason('');
      setDisputeFiles([]);
      setShowDisputeBox(false);
      setActionMessage(
        'Dispute opened and item temporarily frozen. The other party has 48h to submit counter-evidence.',
      );
      await loadLoan();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open dispute.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRespondDispute(dispute: LoanDisputeRecord, e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setActionMessage(null);
    try {
      await respondToLoanDispute(dispute.id, dispute.loan_id, responseText, responseFiles);
      setResponseText('');
      setResponseFiles([]);
      setActionMessage('Counter-evidence submitted for admin review.');
      await loadLoan();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit response.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAppealDispute(dispute: LoanDisputeRecord, e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setActionMessage(null);
    try {
      await appealDisputeDecision(dispute.id, appealText);
      setAppealText('');
      setActionMessage('Appeal filed. A different campus admin will review this case.');
      await loadLoan();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not file appeal.');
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

      {actionMessage && (
        <div role="status" className="rounded-xl border border-green-200 bg-green-50 p-3 text-xs font-medium text-green-800">
          {actionMessage}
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
                <p>
                  <strong>Reference Value (Not Compensation):</strong> ₹
                  {loan.estimated_value_inr.toLocaleString('en-IN')}
                </p>
              )}
              <p>
                <strong>Karma Stake:</strong>{' '}
                {(() => {
                  const stakeAmount =
                    loan.stake_karma && loan.stake_karma > 0
                      ? loan.stake_karma
                      : computeRequiredStakeKarma(loan.estimated_value_inr).stakeKarma;
                  const status = loan.stake_status ?? 'none';
                  if (status === 'held') {
                    return `${stakeAmount} Karma held (auto-releases 48h after clean return)`;
                  }
                  if (status === 'released') {
                    return `${stakeAmount} Karma released back to borrower`;
                  }
                  if (status === 'forfeited') {
                    return `${stakeAmount} Karma forfeited to lender`;
                  }
                  return `${stakeAmount} Karma required at pickup`;
                })()}
              </p>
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

              {(isLender || isBorrower) && disputeEligibility.eligible && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setShowDisputeBox((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-bold text-red-700 hover:bg-red-100"
                >
                  <AlertTriangle className="h-4 w-4" />
                  Report / Open Dispute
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

            {loan.status === 'returned' &&
              (isLender || isBorrower) &&
              disputes.length === 0 &&
              disputeEligibility.reason && (
                <p className="mt-2.5 text-[11px] text-slate-500">{disputeEligibility.reason}</p>
              )}

            {showDisputeBox && disputeEligibility.eligible && (
              <form
                onSubmit={handleOpenDispute}
                className="mt-4 space-y-3 rounded-xl border border-red-200 bg-red-50 p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-extrabold text-red-950">Open Accountability Dispute</p>
                  <span className="rounded-full bg-red-200 px-2.5 py-0.5 text-[10px] font-bold text-red-900">
                    Freezes listing until resolved
                  </span>
                </div>

                {loan.estimated_value_inr != null && (
                  <p className="font-semibold text-red-900">
                    Reference Value (Not Compensation, Insurance, or Recovery): ₹
                    {loan.estimated_value_inr.toLocaleString('en-IN')}
                  </p>
                )}

                <div>
                  <label htmlFor="dispute-category" className="block font-bold text-red-900">
                    Issue Category *
                  </label>
                  <select
                    id="dispute-category"
                    value={disputeCategory}
                    onChange={(e) => setDisputeCategory(e.target.value as DisputeCategory)}
                    className="mt-1 w-full rounded-lg border border-red-200 bg-white px-2.5 py-1.5"
                  >
                    {DISPUTE_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="dispute-reason" className="block font-bold text-red-900">
                    Describe what happened *
                  </label>
                  <textarea
                    id="dispute-reason"
                    rows={3}
                    value={disputeReason}
                    onChange={(e) => setDisputeReason(e.target.value)}
                    placeholder="Explain damage, loss, missing accessories, or handover discrepancy..."
                    className="mt-1 w-full rounded-lg border border-red-200 bg-white p-2 text-xs"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="dispute-photos" className="block font-bold text-red-900">
                    Evidence Photos (Up to 4, auto-compressed)
                  </label>
                  <label
                    htmlFor="dispute-photos"
                    className="mt-1 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 font-semibold text-red-800 hover:bg-red-100"
                  >
                    <ImagePlus className="h-3.5 w-3.5" />
                    {disputeFiles.length > 0
                      ? `${disputeFiles.length} photo(s) selected`
                      : 'Attach Evidence Photos'}
                  </label>
                  <input
                    id="dispute-photos"
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) =>
                      setDisputeFiles(Array.from(e.target.files ?? []).slice(0, 4))
                    }
                    className="sr-only"
                  />
                </div>

                <p className="text-[11px] text-red-800">
                  Both parties share the same verified timeline (pickup/return photos, timestamps,
                  checklist). False or frivolous disputes incur a Karma penalty.
                </p>

                <button
                  type="submit"
                  disabled={busy || disputeReason.trim().length < 5}
                  className="rounded-lg bg-red-700 px-4 py-2 font-bold text-white disabled:opacity-50"
                >
                  Submit Dispute
                </button>
              </form>
            )}
          </section>

          {/* Automatic Overdue Borrow Lock Banner */}
          {isBorrower && loan.status === 'overdue' && (
            <section
              role="alert"
              className="rounded-2xl border border-red-300 bg-red-50 p-4 text-xs text-red-900 shadow-card"
            >
              <p className="flex items-center gap-1.5 font-extrabold">
                <Lock className="h-4 w-4 shrink-0 text-red-700" />
                Overdue Borrow Lock Active
              </p>
              <p className="mt-1">
                New borrow requests are automatically paused while this loan is overdue. Complete
                the QR return handover below (or ask your lender to approve an extension) and the
                lock lifts immediately.
              </p>
            </section>
          )}

          {/* Return Timing: Lender One-Tap Nudge & Borrower One-Time Extension */}
          {(isLender || isBorrower) &&
            (loan.status === 'handed_over' || loan.status === 'overdue') && (
              <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-xs shadow-card">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                      <CalendarPlus className="h-4 w-4 text-pu-navy" />
                      Return Timing, Nudge &amp; Extensions
                    </h2>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Extensions used: {loan.extension_count ?? 0}/{maxExtensions} (up to{' '}
                      {maxExtensionHours}h with lender approval).
                    </p>
                  </div>

                  {isLender && (
                    <div className="flex flex-col items-end gap-1">
                      <button
                        type="button"
                        disabled={busy || !nudgeCooldown.eligible}
                        onClick={() => void handleSendNudge()}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-pu-navy px-3.5 py-2 font-bold text-white shadow-sm hover:bg-pu-navy-light disabled:opacity-50"
                      >
                        <BellRing className="h-3.5 w-3.5 text-pu-gold-bright" />
                        Send Return Nudge
                      </button>
                      {!nudgeCooldown.eligible && (
                        <span className="text-[11px] font-semibold text-amber-800">
                          Next nudge available in{' '}
                          {nudgeCooldown.hoursRemaining > 0
                            ? `${nudgeCooldown.hoursRemaining}h ${nudgeCooldown.minutesRemaining % 60}m`
                            : `${nudgeCooldown.minutesRemaining}m`}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Lender Review for Pending Extension Request */}
                {isLender && extSummary.pendingExtension && (
                  <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3.5">
                    <p className="font-bold text-amber-950">
                      Borrower requested +{extSummary.pendingExtension.requested_hours}h return
                      extension
                    </p>
                    <p className="text-amber-900">
                      Requested new due time:{' '}
                      <strong>
                        {new Date(extSummary.pendingExtension.requested_due_at).toLocaleString(
                          'en-IN',
                          { dateStyle: 'medium', timeStyle: 'short' },
                        )}
                      </strong>
                    </p>
                    {extSummary.pendingExtension.reason && (
                      <p className="text-amber-900">
                        Reason: {extSummary.pendingExtension.reason}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handleRespondExtension(extSummary.pendingExtension!.id, true)
                        }
                        className="rounded-lg bg-green-700 px-3 py-1.5 font-bold text-white hover:bg-green-800 disabled:opacity-50"
                      >
                        Approve Extension
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handleRespondExtension(extSummary.pendingExtension!.id, false)
                        }
                        className="rounded-lg border border-red-300 bg-white px-3 py-1.5 font-bold text-red-700 hover:bg-red-50 disabled:opacity-50"
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                )}

                {/* Borrower Extension Request Controls */}
                {isBorrower && (
                  extSummary.pendingExtension ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 font-medium text-amber-900">
                      Pending extension request (+{extSummary.pendingExtension.requested_hours}h
                      until{' '}
                      {new Date(extSummary.pendingExtension.requested_due_at).toLocaleString(
                        'en-IN',
                        { dateStyle: 'short', timeStyle: 'short' },
                      )}
                      ) — awaiting lender approval.
                    </div>
                  ) : extSummary.eligible ? (
                    <form
                      onSubmit={handleRequestExtension}
                      className="space-y-2.5 rounded-xl bg-pu-surface p-3.5"
                    >
                      <p className="font-bold text-slate-900">
                        Need extra time? Request a one-tap extension
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {extensionHourOptions.map((h) => (
                          <button
                            key={h}
                            type="button"
                            onClick={() => setExtHours(h)}
                            className={`rounded-lg px-3 py-1.5 font-bold transition ${
                              extHours === h
                                ? 'bg-pu-navy text-white'
                                : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            +{h}h
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        maxLength={400}
                        value={extReason}
                        onChange={(e) => setExtReason(e.target.value)}
                        placeholder="Optional note for lender (e.g., exam lab runs late)"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-pu-navy focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        className="rounded-lg bg-pu-navy px-4 py-2 font-bold text-white hover:bg-pu-navy-light disabled:opacity-50"
                      >
                        Request +{extHours}h Extension
                      </button>
                    </form>
                  ) : (
                    <p className="rounded-xl bg-slate-100 px-3 py-2 text-[11px] font-medium text-slate-600">
                      {extSummary.reason}
                    </p>
                  )
                )}
              </section>
            )}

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

          {/* Shared Dispute & Appeal Evidence Card (Identical for Both Parties) */}
          {latestDispute && (isLender || isBorrower) && (
            <section className="space-y-4 rounded-2xl border border-red-200 bg-white p-5 text-xs shadow-card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                  <Scale className="h-4 w-4 text-red-700" />
                  Dispute &amp; Shared Evidence ({latestDispute.category.replace(/_/g, ' ')})
                </h2>
                <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-[10px] font-bold uppercase text-red-800">
                  {latestDispute.status.replace(/_/g, ' ')}
                </span>
              </div>

              <div className="rounded-xl bg-pu-surface p-3.5 text-xs">
                <p className="font-bold text-pu-navy">
                  Shared Handover Evidence Summary (Identical for Both Parties)
                </p>
                <div className="mt-1.5 grid gap-1.5 text-[11px] text-slate-700 sm:grid-cols-2">
                  <p>
                    <strong>Pickup Method:</strong> {pickupHandover?.method ?? 'Not recorded'}
                  </p>
                  <p>
                    <strong>Pickup Confirmed:</strong>{' '}
                    {pickupHandover?.confirmed_at
                      ? `${new Date(pickupHandover.confirmed_at).toLocaleString('en-IN')} (${pickupHandover.confirmed_by ?? 'qr'})`
                      : 'Unconfirmed'}
                  </p>
                  <p>
                    <strong>Return Confirmed:</strong>{' '}
                    {returnHandover?.confirmed_at
                      ? `${new Date(returnHandover.confirmed_at).toLocaleString('en-IN')} (${returnHandover.confirmed_by ?? 'qr'})`
                      : 'Not yet returned'}
                  </p>
                  <p>
                    <strong>Listed Value:</strong>{' '}
                    {loan.estimated_value_inr != null
                      ? `₹${loan.estimated_value_inr.toLocaleString('en-IN')} (Reference value only, not compensation)`
                      : 'Not specified (Reference only)'}
                  </p>
                </div>
                {loan.accessories_snapshot && loan.accessories_snapshot.length > 0 && (
                  <p className="mt-1.5 text-[11px] text-slate-600">
                    <strong>Accessories Checklist:</strong> Snapshot [
                    {loan.accessories_snapshot.join(', ')}] • Pickup Confirmed [
                    {pickupHandover?.borrower_checklist?.join(', ') || 'none'}] • Return Confirmed [
                    {returnHandover?.borrower_checklist?.join(', ') || 'none'}]
                  </p>
                )}
              </div>

              {/* Opener Submission */}
              <div className="rounded-xl border border-slate-200 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-slate-900">
                    Statement by{' '}
                    {latestDispute.opened_by === loan.lender_id
                      ? loan.lender?.display_name ?? 'Lender'
                      : loan.borrower?.display_name ?? 'Borrower'}
                  </p>
                  <span className="text-[11px] text-slate-400">
                    {new Date(latestDispute.created_at).toLocaleString('en-IN')}
                  </span>
                </div>
                <p className="mt-1 whitespace-pre-line text-slate-700">
                  {latestDispute.description}
                </p>
                {latestDispute.evidence_purged_at ? (
                  <p className="mt-2 text-[11px] italic text-slate-500">
                    Evidence photos and dispute chat purged after {retentionDays}-day retention
                    period (outcome retained).
                  </p>
                ) : (
                  latestDispute.openerPhotoUrls &&
                  latestDispute.openerPhotoUrls.length > 0 && (
                    <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {latestDispute.openerPhotoUrls.map((url, idx) => (
                        <img
                          key={url}
                          src={url}
                          alt={`Opener evidence ${idx + 1}`}
                          className="aspect-square w-full rounded-lg object-cover"
                        />
                      ))}
                    </div>
                  )
                )}
              </div>

              {/* Respondent Counter-Evidence */}
              {latestDispute.responded_at ? (
                <div className="rounded-xl border border-slate-200 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold text-slate-900">
                      Counter-Statement by{' '}
                      {latestDispute.against_user_id === loan.lender_id
                        ? loan.lender?.display_name ?? 'Lender'
                        : loan.borrower?.display_name ?? 'Borrower'}
                    </p>
                    <span className="text-[11px] text-slate-400">
                      {new Date(latestDispute.responded_at).toLocaleString('en-IN')}
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-line text-slate-700">
                    {latestDispute.response_text}
                  </p>
                  {!latestDispute.evidence_purged_at &&
                    latestDispute.respondentPhotoUrls &&
                    latestDispute.respondentPhotoUrls.length > 0 && (
                      <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {latestDispute.respondentPhotoUrls.map((url, idx) => (
                          <img
                            key={url}
                            src={url}
                            alt={`Respondent evidence ${idx + 1}`}
                            className="aspect-square w-full rounded-lg object-cover"
                          />
                        ))}
                      </div>
                    )}
                </div>
              ) : user?.id === latestDispute.against_user_id &&
                getDisputeResponseWindowStatus(latestDispute).open ? (
                <form
                  onSubmit={(e) => void handleRespondDispute(latestDispute, e)}
                  className="space-y-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold text-amber-950">Submit Counter-Evidence</p>
                    <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-950">
                      {getDisputeResponseWindowStatus(latestDispute).hoursRemaining}h left to
                      respond
                    </span>
                  </div>
                  <textarea
                    rows={3}
                    value={responseText}
                    onChange={(e) => setResponseText(e.target.value)}
                    placeholder="Share your explanation and photo proof..."
                    className="w-full rounded-lg border border-amber-200 bg-white p-2"
                    required
                  />
                  <input
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) =>
                      setResponseFiles(Array.from(e.target.files ?? []).slice(0, 4))
                    }
                    className="block text-[11px] text-amber-900"
                  />
                  <button
                    type="submit"
                    disabled={busy || responseText.trim().length < 5}
                    className="rounded-lg bg-pu-navy px-4 py-2 font-bold text-white disabled:opacity-50"
                  >
                    Submit Counter-Evidence
                  </button>
                </form>
              ) : (
                <p className="text-[11px] text-slate-500">
                  No counter-evidence submitted yet (deadline:{' '}
                  {new Date(latestDispute.response_deadline).toLocaleString('en-IN')}).
                </p>
              )}

              {/* Admin Ruling + Single Different-Admin Appeal */}
              {latestDispute.decided_at && (
                <div className="space-y-2 rounded-xl border border-pu-navy/20 bg-pu-navy-soft/40 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-extrabold text-pu-navy">
                      Admin Decision: {(latestDispute.outcome ?? 'no_fault').replace(/_/g, ' ')}
                      {latestDispute.fault_party && latestDispute.fault_party !== 'none'
                        ? ` (Fault: ${latestDispute.fault_party})`
                        : ''}
                    </p>
                    {latestDispute.is_frivolous && (
                      <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-800">
                        Marked Frivolous (-10 Karma)
                      </span>
                    )}
                  </div>
                  <p className="text-slate-700">
                    <strong>Written Reason:</strong> {latestDispute.decision_reason}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    PU Padosi provides Karma sanctions and evidence records only — never monetary
                    compensation or physical recovery.
                  </p>

                  {latestDispute.status === 'decided' &&
                    (latestDispute.appeal_count ?? 0) < maxAppeals && (
                      <form
                        onSubmit={(e) => void handleAppealDispute(latestDispute, e)}
                        className="mt-2 space-y-2 border-t border-slate-200 pt-2.5"
                      >
                        <label htmlFor="appeal-reason" className="block font-bold text-slate-900">
                          Disagree? File 1 Appeal (Reviewed by a Different Admin)
                        </label>
                        <textarea
                          id="appeal-reason"
                          rows={2}
                          value={appealText}
                          onChange={(e) => setAppealText(e.target.value)}
                          placeholder="Explain why the decision should be reviewed by another admin..."
                          className="w-full rounded-lg border border-slate-300 bg-white p-2"
                          required
                        />
                        <button
                          type="submit"
                          disabled={busy || appealText.trim().length < 5}
                          className="rounded-lg bg-pu-navy px-3.5 py-1.5 font-bold text-white disabled:opacity-50"
                        >
                          Appeal Decision
                        </button>
                      </form>
                    )}

                  {latestDispute.status === 'appealed' && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-amber-950">
                      Appeal submitted: &ldquo;{latestDispute.appeal_reason}&rdquo; — awaiting review
                      by a different campus admin.
                    </div>
                  )}

                  {latestDispute.status === 'appeal_decided' && (
                    <div className="rounded-lg border border-green-300 bg-green-50 p-2.5 text-green-950">
                      <p className="font-bold">
                        Final Appeal Decision (2nd Admin):{' '}
                        {(latestDispute.appeal_outcome ?? 'no_fault').replace(/_/g, ' ')}
                        {latestDispute.appeal_fault_party &&
                        latestDispute.appeal_fault_party !== 'none'
                          ? ` (Fault: ${latestDispute.appeal_fault_party})`
                          : ''}
                      </p>
                      <p className="mt-0.5">{latestDispute.appeal_decision_reason}</p>
                    </div>
                  )}
                </div>
              )}
            </section>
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
