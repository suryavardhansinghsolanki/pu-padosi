import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Clock,
  Eye,
  EyeOff,
  Flag,
  MapPin,
  Package,
  Plus,
  Search,
  ShieldCheck,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { useAuth } from '../contexts/useAuth';
import {
  adminUpdatePolicyConfig,
  formatPolicyValueDisplay,
  parsePolicyDraftValue,
} from '../lib/accountability';
import {
  adminAddDepartment,
  adminAddMeetupPoint,
  adminAddZone,
  adminDecideAppeal,
  adminDecideDispute,
  adminGetDisputeChat,
  adminResolveDispute,
  adminResolveReport,
  adminSetListingHidden,
  adminSetUserSuspended,
  adminToggleConfigActive,
  fetchAdminSnapshot,
  type AdminSnapshot,
} from '../lib/admin';
import { DISPUTE_OUTCOME_OPTIONS, getDisputeSlaStatus } from '../lib/disputes';
import type {
  DisputeFaultParty,
  DisputeOutcome,
  LoanDisputeRecord,
  LoanMessage,
} from '../types/database';

type AdminTab = 'users' | 'reports' | 'listings' | 'config';

export function AdminPage() {
  const { profile } = useAuth();
  const [tab, setTab] = useState<AdminTab>('users');
  const [snapshot, setSnapshot] = useState<AdminSnapshot>({
    users: [],
    reports: [],
    disputedLoans: [],
    loanDisputes: [],
    disputeLoansById: {},
    disputeStatsByUser: {},
    overdueFlaggedLoans: [],
    disputePickupHandovers: {},
    listings: [],
    zones: [],
    departments: [],
    meetupPoints: [],
    policyConfig: [],
    auditLogs: [],
  });
  const [outcomeDrafts, setOutcomeDrafts] = useState<Record<string, DisputeOutcome>>({});
  const [faultDrafts, setFaultDrafts] = useState<Record<string, DisputeFaultParty>>({});
  const [suspensionDaysDrafts, setSuspensionDaysDrafts] = useState<Record<string, string>>({});
  const [reasonDrafts, setReasonDrafts] = useState<Record<string, string>>({});
  const [frivolousDrafts, setFrivolousDrafts] = useState<Record<string, boolean>>({});
  const [lostDrafts, setLostDrafts] = useState<Record<string, boolean>>({});
  const [chatLogsByLoanId, setChatLogsByLoanId] = useState<Record<string, LoanMessage[]>>({});
  const [chatOpenLoanId, setChatOpenLoanId] = useState<string | null>(null);
  const [policyDrafts, setPolicyDrafts] = useState<Record<string, string>>({});
  const [policyReason, setPolicyReason] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [newZoneName, setNewZoneName] = useState('');
  const [newDeptFaculty, setNewDeptFaculty] = useState('');
  const [newDeptProgram, setNewDeptProgram] = useState('');
  const [newMeetupName, setNewMeetupName] = useState('');
  const [newMeetupDesc, setNewMeetupDesc] = useState('');

  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadSnapshot = useCallback(async () => {
    try {
      const data = await fetchAdminSnapshot();
      setSnapshot(data);
      setLoading(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin portal.');
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const zonesById = useMemo(
    () => new Map(snapshot.zones.map((z) => [z.id, z.name])),
    [snapshot.zones],
  );
  const deptsById = useMemo(
    () => new Map(snapshot.departments.map((d) => [d.id, d.label])),
    [snapshot.departments],
  );

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return snapshot.users;
    return snapshot.users.filter((u) =>
      `${u.display_name ?? ''} ${u.email} ${u.room_number ?? ''}`.toLowerCase().includes(q),
    );
  }, [snapshot.users, userSearch]);

  async function runAction(id: string, fn: () => Promise<void>) {
    setBusyId(id);
    setError(null);
    try {
      await fn();
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin action failed.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleAddZone(e: FormEvent) {
    e.preventDefault();
    if (!newZoneName.trim()) return;
    await runAction('add-zone', async () => {
      await adminAddZone(newZoneName, snapshot.zones.length + 1);
      setNewZoneName('');
    });
  }

  async function handleAddDepartment(e: FormEvent) {
    e.preventDefault();
    if (!newDeptFaculty.trim() || !newDeptProgram.trim()) return;
    await runAction('add-dept', async () => {
      await adminAddDepartment(newDeptFaculty, newDeptProgram, snapshot.departments.length + 1);
      setNewDeptFaculty('');
      setNewDeptProgram('');
    });
  }

  async function handleAddMeetupPoint(e: FormEvent) {
    e.preventDefault();
    if (!newMeetupName.trim()) return;
    await runAction('add-mp', async () => {
      await adminAddMeetupPoint(newMeetupName, newMeetupDesc, snapshot.meetupPoints.length + 1);
      setNewMeetupName('');
      setNewMeetupDesc('');
    });
  }

  const openReportsCount = snapshot.reports.filter((r) => r.status === 'open').length;
  const pendingLoanDisputes = snapshot.loanDisputes.filter((d) =>
    d.status === 'open' || d.status === 'awaiting_admin' || d.status === 'appealed',
  );
  const trackedDisputeLoanIds = new Set(snapshot.loanDisputes.map((d) => d.loan_id));
  const untrackedLegacyDisputes = snapshot.disputedLoans.filter(
    (l) => !trackedDisputeLoanIds.has(l.id),
  );
  const activeDisputesCount =
    snapshot.loanDisputes.length > 0
      ? pendingLoanDisputes.length + untrackedLegacyDisputes.length
      : snapshot.disputedLoans.length;

  async function handleInspectDisputeChat(loanId: string) {
    if (chatOpenLoanId === loanId) {
      setChatOpenLoanId(null);
      return;
    }
    setBusyId(`chat-${loanId}`);
    setError(null);
    try {
      const msgs = await adminGetDisputeChat(loanId);
      setChatLogsByLoanId((prev) => ({ ...prev, [loanId]: msgs }));
      setChatOpenLoanId(loanId);
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not inspect dispute chat.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSubmitStructuredDisputeDecision(d: LoanDisputeRecord) {
    const outcome = outcomeDrafts[d.id] ?? 'no_fault';
    const faultParty = outcome === 'no_fault' ? 'none' : (faultDrafts[d.id] ?? 'borrower');
    const daysNum = Number(suspensionDaysDrafts[d.id] ?? '7');
    const reason = (reasonDrafts[d.id] ?? '').trim();
    const isFrivolous = Boolean(frivolousDrafts[d.id]);
    const markItemLost = Boolean(lostDrafts[d.id]);

    if (reason.length < 5) {
      setError('Written decision reason (at least 5 characters) is required.');
      return;
    }

    await runAction(d.id, async () => {
      if (d.status === 'appealed') {
        await adminDecideAppeal({
          disputeId: d.id,
          outcome,
          faultParty,
          suspensionDays: outcome === 'temp_suspension' ? daysNum : null,
          appealDecisionReason: reason,
          isFrivolous,
          markItemLost,
        });
      } else {
        await adminDecideDispute({
          disputeId: d.id,
          outcome,
          faultParty,
          suspensionDays: outcome === 'temp_suspension' ? daysNum : null,
          decisionReason: reason,
          isFrivolous,
          markItemLost,
        });
      }
      setReasonDrafts((prev) => ({ ...prev, [d.id]: '' }));
    });
  }

  return (
    <AppShell title="Admin Portal">
      <section className="rounded-2xl border border-pu-navy/20 bg-white p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-pu-navy text-pu-gold-bright">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-lg font-extrabold text-slate-900">PU Padosi Admin Portal</h1>
              <p className="text-xs text-slate-500">
                Signed in as verified Admin: <strong>{profile?.email}</strong>
              </p>
            </div>
          </div>
          <span className="rounded-full bg-pu-navy-soft px-3 py-1 text-xs font-bold text-pu-navy">
            RBAC Role: admin
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div className="rounded-xl border border-slate-200 bg-pu-surface p-3 text-xs">
            <p className="text-slate-500">Users</p>
            <p className="mt-0.5 text-xl font-extrabold text-pu-navy">
              {loading ? '...' : snapshot.users.length}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-pu-surface p-3 text-xs">
            <p className="text-slate-500">Open Reports</p>
            <p className="mt-0.5 text-xl font-extrabold text-red-600">
              {loading ? '...' : openReportsCount}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-pu-surface p-3 text-xs">
            <p className="text-slate-500">Disputed Loans</p>
            <p className="mt-0.5 text-xl font-extrabold text-amber-700">
              {loading ? '...' : activeDisputesCount}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-pu-surface p-3 text-xs">
            <p className="text-slate-500">7d+ Overdue</p>
            <p className="mt-0.5 text-xl font-extrabold text-red-700">
              {loading ? '...' : snapshot.overdueFlaggedLoans.length}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-pu-surface p-3 text-xs">
            <p className="text-slate-500">Active Listings</p>
            <p className="mt-0.5 text-xl font-extrabold text-pu-navy">
              {loading ? '...' : snapshot.listings.length}
            </p>
          </div>
        </div>

        {/* Admin Tabs */}
        <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 text-xs font-bold sm:grid-cols-4">
          {(
            [
              { id: 'users', label: 'Users', icon: Users },
              {
                id: 'reports',
                label: `Reports (${openReportsCount + activeDisputesCount + snapshot.overdueFlaggedLoans.length})`,
                icon: Flag,
              },
              { id: 'listings', label: 'Listings', icon: Package },
              { id: 'config', label: 'Campus Config', icon: MapPin },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 transition ${
                  tab === item.id ? 'bg-pu-navy text-white shadow-sm' : 'text-slate-600'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>
      </section>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* TAB 1: FULL USER DIRECTORY & SUSPENSION */}
      {tab === 'users' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-bold text-slate-900">Campus Users Directory (Admin View)</h2>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search name, email, room..."
                className="w-full rounded-xl border border-slate-300 py-1.5 pl-8 pr-3 text-xs focus:border-pu-navy focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Name</th>
                  <th className="py-2 pr-3 font-semibold">Email</th>
                  <th className="py-2 pr-3 font-semibold">Zone / Dept</th>
                  <th className="py-2 pr-3 font-semibold">Room (Private)</th>
                  <th className="py-2 pr-3 font-semibold">Role</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredUsers.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 pr-3 font-semibold text-slate-900">
                      {u.display_name ?? 'Pending onboarding'}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-600">{u.email}</td>
                    <td className="py-2.5 pr-3 text-slate-600">
                      {u.zone_id ? zonesById.get(u.zone_id) : '—'}
                      {u.department_id ? ` • ${deptsById.get(u.department_id) ?? ''}` : ''}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-600">{u.room_number ?? '—'}</td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`rounded-full px-2 py-0.5 font-semibold ${
                          u.role === 'admin'
                            ? 'bg-pu-gold-soft text-amber-800'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {u.role}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">
                      {u.is_suspended ? (
                        <span className="font-semibold text-red-600">Suspended</span>
                      ) : u.onboarding_completed ? (
                        <span className="font-semibold text-green-700">Verified</span>
                      ) : (
                        <span className="font-semibold text-amber-600">Onboarding</span>
                      )}
                    </td>
                    <td className="py-2.5">
                      {u.id !== profile?.id && (
                        <button
                          type="button"
                          disabled={busyId === u.id}
                          onClick={() =>
                            void runAction(u.id, () => adminSetUserSuspended(u.id, !u.is_suspended))
                          }
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-bold ${
                            u.is_suspended
                              ? 'bg-green-100 text-green-800'
                              : 'bg-red-50 text-red-700 hover:bg-red-100'
                          }`}
                        >
                          {u.is_suspended ? (
                            <>
                              <UserCheck className="h-3 w-3" /> Unsuspend
                            </>
                          ) : (
                            <>
                              <UserX className="h-3 w-3" /> Suspend
                            </>
                          )}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 2: REPORTS & DISPUTED LOANS */}
      {tab === 'reports' && (
        <div className="space-y-4">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              Disputed Loans &amp; Appeals Queue ({activeDisputesCount} active)
            </h2>
            {snapshot.loanDisputes.length === 0 && untrackedLegacyDisputes.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">No loan disputes recorded yet.</p>
            ) : (
              <div className="mt-3 space-y-4">
                {snapshot.loanDisputes.map((d) => {
                  const loan = snapshot.disputeLoansById[d.loan_id];
                  const pickupMethod = snapshot.disputePickupHandovers[d.loan_id]?.method ?? 'qr';
                  const sla = getDisputeSlaStatus(d.sla_deadline);
                  const openerStats = snapshot.disputeStatsByUser[d.opened_by];
                  const peerStats = snapshot.disputeStatsByUser[d.against_user_id];
                  const selectedOutcome = outcomeDrafts[d.id] ?? 'no_fault';
                  const selectedFault =
                    selectedOutcome === 'no_fault' ? 'none' : (faultDrafts[d.id] ?? 'borrower');
                  const isOpenOrAppeal =
                    d.status === 'open' || d.status === 'awaiting_admin' || d.status === 'appealed';
                  const isSameAdminBlocked =
                    d.status === 'appealed' && d.decided_by === profile?.id;
                  const canJudge = isOpenOrAppeal && !isSameAdminBlocked;

                  return (
                    <div
                      key={d.id}
                      className={`space-y-3 rounded-xl border p-4 text-xs ${
                        d.status === 'appealed'
                          ? 'border-amber-300 bg-amber-50/70'
                          : isOpenOrAppeal
                            ? 'border-red-200 bg-red-50/60'
                            : 'border-slate-200 bg-pu-surface/50'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="font-extrabold text-slate-900">
                            {loan?.item_title ?? 'Loan Dispute'}
                          </p>
                          <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-800">
                            {d.category.replace(/_/g, ' ')}
                          </span>
                          <span className="rounded-full bg-pu-navy px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                            {d.status.replace(/_/g, ' ')}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {isOpenOrAppeal && (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                sla.breached
                                  ? 'bg-red-700 text-white'
                                  : 'bg-amber-200 text-amber-950'
                              }`}
                            >
                              {sla.label}
                            </span>
                          )}
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              pickupMethod === 'lender_attested'
                                ? 'bg-amber-200 text-amber-950'
                                : 'bg-green-100 text-green-800'
                            }`}
                          >
                            Method: {pickupMethod}
                          </span>
                        </div>
                      </div>

                      {loan?.estimated_value_inr != null && (
                        <p className="font-semibold text-red-800">
                          Reference Value (Not Compensation): ₹
                          {loan.estimated_value_inr.toLocaleString('en-IN')}
                        </p>
                      )}

                      {(openerStats || peerStats) && (
                        <div className="flex flex-wrap gap-3 rounded-lg bg-white/80 px-2.5 py-1.5 text-[11px] text-slate-600">
                          {openerStats && (
                            <span>
                              <strong>Opener stats:</strong> {openerStats.disputes_opened} opened •{' '}
                              {openerStats.frivolous_count} frivolous ({openerStats.dispute_rate_pct}%
                              rate)
                            </span>
                          )}
                          {peerStats && (
                            <span>
                              <strong>Peer stats:</strong> {peerStats.disputes_against} against •{' '}
                              {peerStats.fault_count} ruled at fault ({peerStats.dispute_rate_pct}%
                              rate)
                            </span>
                          )}
                        </div>
                      )}

                      <div className="space-y-1.5 rounded-lg bg-white p-3">
                        <p className="text-slate-800">
                          <strong>Opener Statement:</strong> {d.description}
                        </p>
                        {d.openerPhotoUrls && d.openerPhotoUrls.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {d.openerPhotoUrls.map((url, idx) => (
                              <img
                                key={url}
                                src={url}
                                alt={`Opener proof ${idx + 1}`}
                                className="h-14 w-14 rounded-md object-cover"
                              />
                            ))}
                          </div>
                        )}
                        {d.response_text && (
                          <p className="pt-1 text-slate-800">
                            <strong>Peer Counter-Statement:</strong> {d.response_text}
                          </p>
                        )}
                        {d.respondentPhotoUrls && d.respondentPhotoUrls.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {d.respondentPhotoUrls.map((url, idx) => (
                              <img
                                key={url}
                                src={url}
                                alt={`Peer proof ${idx + 1}`}
                                className="h-14 w-14 rounded-md object-cover"
                              />
                            ))}
                          </div>
                        )}
                        {d.appeal_reason && (
                          <p className="pt-1 font-medium text-amber-900">
                            <strong>Appeal Reason:</strong> {d.appeal_reason}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <Link
                          to={`/loans/${d.loan_id}`}
                          className="rounded-lg border border-pu-navy/30 bg-white px-3 py-1.5 font-bold text-pu-navy hover:bg-pu-navy-soft"
                        >
                          Open Full Timeline
                        </Link>
                        {!d.evidence_purged_at && (
                          <button
                            type="button"
                            disabled={busyId === `chat-${d.loan_id}`}
                            onClick={() => void handleInspectDisputeChat(d.loan_id)}
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-bold text-slate-700 hover:bg-slate-50"
                          >
                            {chatOpenLoanId === d.loan_id
                              ? 'Hide Chat Transcript'
                              : 'Inspect Audited Dispute Chat'}
                          </button>
                        )}
                      </div>

                      {chatOpenLoanId === d.loan_id && (
                        <div className="space-y-1 rounded-lg border border-slate-200 bg-white p-3 text-[11px]">
                          <p className="font-bold text-pu-navy">
                            Disputed Loan Chat Log (Access Audit-Logged)
                          </p>
                          {(chatLogsByLoanId[d.loan_id] ?? []).length === 0 ? (
                            <p className="text-slate-500">No chat messages on this loan.</p>
                          ) : (
                            (chatLogsByLoanId[d.loan_id] ?? []).map((m) => (
                              <p key={m.id} className="text-slate-700">
                                <span className="font-semibold text-slate-500">
                                  {new Date(m.created_at).toLocaleString('en-IN')}:
                                </span>{' '}
                                {m.body_masked}
                              </p>
                            ))
                          )}
                        </div>
                      )}

                      {isSameAdminBlocked && (
                        <div className="rounded-lg border border-amber-300 bg-amber-100 p-2.5 font-semibold text-amber-950">
                          You decided the initial ruling — a different admin must review this
                          appeal.
                        </div>
                      )}

                      {canJudge && (
                        <div className="space-y-2.5 border-t border-slate-200/80 pt-3">
                          <div className="grid gap-2 sm:grid-cols-3">
                            <div>
                              <label
                                htmlFor={`outcome-${d.id}`}
                                className="block text-[11px] font-bold text-slate-700"
                              >
                                Fixed Outcome
                              </label>
                              <select
                                id={`outcome-${d.id}`}
                                value={selectedOutcome}
                                onChange={(e) =>
                                  setOutcomeDrafts((prev) => ({
                                    ...prev,
                                    [d.id]: e.target.value as DisputeOutcome,
                                  }))
                                }
                                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                              >
                                {DISPUTE_OUTCOME_OPTIONS.map((opt) => (
                                  <option key={opt.id} value={opt.id}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </div>

                            {selectedOutcome !== 'no_fault' && (
                              <div>
                                <label
                                  htmlFor={`fault-${d.id}`}
                                  className="block text-[11px] font-bold text-slate-700"
                                >
                                  Fault Party
                                </label>
                                <select
                                  id={`fault-${d.id}`}
                                  value={selectedFault}
                                  onChange={(e) =>
                                    setFaultDrafts((prev) => ({
                                      ...prev,
                                      [d.id]: e.target.value as DisputeFaultParty,
                                    }))
                                  }
                                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                                >
                                  <option value="borrower">Borrower</option>
                                  <option value="lender">Lender</option>
                                </select>
                              </div>
                            )}

                            {selectedOutcome === 'temp_suspension' && (
                              <div>
                                <label
                                  htmlFor={`days-${d.id}`}
                                  className="block text-[11px] font-bold text-slate-700"
                                >
                                  Suspension Days
                                </label>
                                <input
                                  id={`days-${d.id}`}
                                  type="number"
                                  min={1}
                                  max={365}
                                  value={suspensionDaysDrafts[d.id] ?? '7'}
                                  onChange={(e) =>
                                    setSuspensionDaysDrafts((prev) => ({
                                      ...prev,
                                      [d.id]: e.target.value,
                                    }))
                                  }
                                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                                />
                              </div>
                            )}
                          </div>

                          <div className="flex flex-wrap gap-4">
                            <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-slate-700">
                              <input
                                type="checkbox"
                                checked={Boolean(frivolousDrafts[d.id])}
                                onChange={(e) =>
                                  setFrivolousDrafts((prev) => ({
                                    ...prev,
                                    [d.id]: e.target.checked,
                                  }))
                                }
                                className="h-4 w-4 rounded border-slate-300"
                              />
                              Mark dispute frivolous / false (-10 Karma on reporter)
                            </label>
                            <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-slate-700">
                              <input
                                type="checkbox"
                                checked={Boolean(lostDrafts[d.id])}
                                onChange={(e) =>
                                  setLostDrafts((prev) => ({
                                    ...prev,
                                    [d.id]: e.target.checked,
                                  }))
                                }
                                className="h-4 w-4 rounded border-slate-300"
                              />
                              Keep item permanently unavailable (Lost / Ruined)
                            </label>
                          </div>

                          <textarea
                            rows={2}
                            value={reasonDrafts[d.id] ?? ''}
                            onChange={(e) =>
                              setReasonDrafts((prev) => ({ ...prev, [d.id]: e.target.value }))
                            }
                            placeholder="Required written decision reason (notified to both sides and audit-logged)..."
                            className="w-full rounded-lg border border-slate-300 bg-white p-2 text-xs"
                          />

                          <button
                            type="button"
                            disabled={busyId === d.id}
                            onClick={() => void handleSubmitStructuredDisputeDecision(d)}
                            className="rounded-lg bg-pu-navy px-4 py-2 font-bold text-white hover:bg-pu-navy-light disabled:opacity-50"
                          >
                            {d.status === 'appealed'
                              ? 'Submit Appeal Ruling (2nd Admin)'
                              : 'Submit Dispute Decision'}
                          </button>
                        </div>
                      )}

                      {!isOpenOrAppeal && d.decision_reason && (
                        <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] text-slate-600">
                          <strong>Ruling ({d.outcome}):</strong> {d.decision_reason}
                          {d.appeal_decision_reason && (
                            <p className="mt-0.5 text-green-800">
                              <strong>Appeal ({d.appeal_outcome}):</strong>{' '}
                              {d.appeal_decision_reason}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {untrackedLegacyDisputes.map((loan) => {
                  const pickupMethod = snapshot.disputePickupHandovers[loan.id]?.method ?? 'qr';
                  return (
                    <div
                      key={loan.id}
                      className="rounded-xl border border-red-200 bg-red-50/60 p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-bold text-slate-900">{loan.item_title}</p>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            pickupMethod === 'lender_attested'
                              ? 'bg-amber-200 text-amber-950'
                              : 'bg-green-100 text-green-800'
                          }`}
                        >
                          Method: {pickupMethod}
                        </span>
                      </div>
                      <p className="mt-0.5 text-slate-700">
                        Reason: {loan.dispute_reason ?? 'No reason provided'}
                      </p>
                      {loan.estimated_value_inr != null && (
                        <p className="mt-0.5 font-semibold text-red-800">
                          Reference Value (Not Compensation): ₹
                          {loan.estimated_value_inr.toLocaleString('en-IN')}
                        </p>
                      )}
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busyId === loan.id}
                          onClick={() =>
                            void runAction(loan.id, () =>
                              adminResolveDispute(loan.id, 'borrower', 'Ruled against borrower'),
                            )
                          }
                          className="rounded-lg bg-red-700 px-3 py-1.5 font-bold text-white"
                        >
                          Fault: Borrower (-15 Karma)
                        </button>
                        <button
                          type="button"
                          disabled={busyId === loan.id}
                          onClick={() =>
                            void runAction(loan.id, () =>
                              adminResolveDispute(loan.id, 'lender', 'Ruled against lender'),
                            )
                          }
                          className="rounded-lg bg-amber-700 px-3 py-1.5 font-bold text-white"
                        >
                          Fault: Lender (-15 Karma)
                        </button>
                        <button
                          type="button"
                          disabled={busyId === loan.id}
                          onClick={() =>
                            void runAction(loan.id, () =>
                              adminResolveDispute(loan.id, 'none', 'Closed without penalty'),
                            )
                          }
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-bold text-slate-700"
                        >
                          Close (No Fault)
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Clock className="h-4 w-4 text-red-600" />
              Long-Overdue Loans — 7d+ Auto-Flagged ({snapshot.overdueFlaggedLoans.length})
            </h2>
            {snapshot.overdueFlaggedLoans.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">
                No loans are currently flagged as 7+ days overdue.
              </p>
            ) : (
              <div className="mt-3 space-y-3">
                {snapshot.overdueFlaggedLoans.map((loan) => {
                  const overdueDays = Math.max(
                    1,
                    Math.floor((Date.now() - new Date(loan.due_at).getTime()) / 86_400_000),
                  );
                  return (
                    <div
                      key={loan.id}
                      className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-bold text-slate-900">{loan.item_title}</p>
                        <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-[10px] font-bold text-red-800">
                          {overdueDays}d overdue
                        </span>
                      </div>
                      <p className="mt-0.5 text-slate-600">
                        Due: {new Date(loan.due_at).toLocaleString('en-IN')}
                        {loan.admin_flagged_overdue_at
                          ? ` • Flagged ${new Date(loan.admin_flagged_overdue_at).toLocaleDateString('en-IN')}`
                          : ''}
                      </p>
                      {loan.estimated_value_inr != null && (
                        <p className="mt-0.5 font-semibold text-amber-900">
                          Reference Value (Not Compensation): ₹
                          {loan.estimated_value_inr.toLocaleString('en-IN')}
                        </p>
                      )}
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Link
                          to={`/loans/${loan.id}`}
                          className="rounded-lg border border-pu-navy/30 bg-white px-3 py-1.5 font-bold text-pu-navy hover:bg-pu-navy-soft"
                        >
                          Open Loan
                        </Link>
                        <button
                          type="button"
                          disabled={busyId === loan.id}
                          onClick={() =>
                            void runAction(loan.id, () =>
                              adminSetUserSuspended(loan.borrower_id, true),
                            )
                          }
                          className="rounded-lg bg-red-700 px-3 py-1.5 font-bold text-white hover:bg-red-800 disabled:opacity-50"
                        >
                          Suspend Borrower
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
            <h2 className="text-sm font-bold text-slate-900">
              Safety Reports ({snapshot.reports.length})
            </h2>
            {snapshot.reports.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">No safety reports submitted yet.</p>
            ) : (
              <div className="mt-3 space-y-3">
                {snapshot.reports.map((rep) => (
                  <div
                    key={rep.id}
                    className="rounded-xl border border-slate-200 bg-pu-surface p-4 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        [{rep.target_type.toUpperCase()}] {rep.reason}
                      </span>
                      <span className="rounded-full bg-white px-2.5 py-0.5 font-bold capitalize text-pu-navy ring-1 ring-slate-200">
                        {rep.status}
                      </span>
                    </div>
                    {rep.details && <p className="mt-1 text-slate-700">{rep.details}</p>}
                    <p className="mt-1 text-[11px] text-slate-400">Target ID: {rep.target_id}</p>

                    {rep.status === 'open' && (
                      <div className="mt-3 flex gap-2">
                        <button
                          type="button"
                          disabled={busyId === rep.id}
                          onClick={() =>
                            void runAction(rep.id, () =>
                              adminResolveReport(rep.id, 'resolved', 'Reviewed by admin'),
                            )
                          }
                          className="rounded-lg bg-pu-navy px-3 py-1.5 font-bold text-white"
                        >
                          Mark Resolved
                        </button>
                        <button
                          type="button"
                          disabled={busyId === rep.id}
                          onClick={() =>
                            void runAction(rep.id, () =>
                              adminResolveReport(rep.id, 'dismissed', 'No policy violation'),
                            )
                          }
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-bold text-slate-700"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: LISTINGS MODERATION */}
      {tab === 'listings' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
          <h2 className="text-sm font-bold text-slate-900">
            Listings Moderation ({snapshot.listings.length})
          </h2>
          <div className="mt-3 divide-y divide-slate-100 text-xs">
            {snapshot.listings.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-bold text-slate-900">
                    {item.title}{' '}
                    {item.is_hidden && (
                      <span className="ml-1 rounded bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">
                        Hidden
                      </span>
                    )}
                  </p>
                  <p className="text-slate-500">
                    {item.category} • {item.condition}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyId === item.id}
                  onClick={() =>
                    void runAction(item.id, () => adminSetListingHidden(item.id, !item.is_hidden))
                  }
                  className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 font-bold ${
                    item.is_hidden
                      ? 'bg-green-100 text-green-800'
                      : 'bg-red-50 text-red-700 hover:bg-red-100'
                  }`}
                >
                  {item.is_hidden ? (
                    <>
                      <Eye className="h-3.5 w-3.5" /> Unhide
                    </>
                  ) : (
                    <>
                      <EyeOff className="h-3.5 w-3.5" /> Hide Listing
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* TAB 4: CONFIG MANAGEMENT (ZONES / DEPARTMENTS / MEETUP POINTS) */}
      {tab === 'config' && (
        <div className="grid gap-4 lg:grid-cols-3">
          {/* Zones */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card text-xs">
            <h2 className="font-bold text-slate-900">Living Zones ({snapshot.zones.length})</h2>
            <form onSubmit={handleAddZone} className="mt-2 flex gap-1.5">
              <input
                type="text"
                placeholder="New zone name..."
                value={newZoneName}
                onChange={(e) => setNewZoneName(e.target.value)}
                className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
              <button
                type="submit"
                disabled={busyId === 'add-zone'}
                className="inline-flex items-center gap-1 rounded-lg bg-pu-navy px-2.5 py-1.5 font-bold text-white"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </form>
            <ul className="mt-3 space-y-1.5">
              {snapshot.zones.map((z) => (
                <li key={z.id} className="flex items-center justify-between rounded-lg bg-pu-surface px-2.5 py-1.5">
                  <span className={z.is_active ? 'font-medium' : 'text-slate-400 line-through'}>
                    {z.name}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(z.id, () => adminToggleConfigActive('zones', z.id, !z.is_active))
                    }
                    className="font-bold text-pu-navy"
                  >
                    {z.is_active ? 'Disable' : 'Enable'}
                  </button>
                </li>
              ))}
            </ul>
          </section>

          {/* Meetup Points */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card text-xs">
            <h2 className="font-bold text-slate-900">
              Meetup Points ({snapshot.meetupPoints.length})
            </h2>
            <form onSubmit={handleAddMeetupPoint} className="mt-2 space-y-1.5">
              <input
                type="text"
                placeholder="Location name..."
                value={newMeetupName}
                onChange={(e) => setNewMeetupName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
              <div className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="Short description..."
                  value={newMeetupDesc}
                  onChange={(e) => setNewMeetupDesc(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
                <button
                  type="submit"
                  disabled={busyId === 'add-mp'}
                  className="inline-flex items-center gap-1 rounded-lg bg-pu-navy px-2.5 py-1.5 font-bold text-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </form>
            <ul className="mt-3 space-y-1.5">
              {snapshot.meetupPoints.map((mp) => (
                <li key={mp.id} className="flex items-center justify-between rounded-lg bg-pu-surface px-2.5 py-1.5">
                  <span className={mp.is_active ? 'font-medium' : 'text-slate-400 line-through'}>
                    {mp.name}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(mp.id, () =>
                        adminToggleConfigActive('meetup_points', mp.id, !mp.is_active),
                      )
                    }
                    className="font-bold text-pu-navy"
                  >
                    {mp.is_active ? 'Disable' : 'Enable'}
                  </button>
                </li>
              ))}
            </ul>
          </section>

          {/* Departments */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card text-xs">
            <h2 className="font-bold text-slate-900">
              Departments ({snapshot.departments.length})
            </h2>
            <form onSubmit={handleAddDepartment} className="mt-2 space-y-1.5">
              <input
                type="text"
                placeholder="Faculty name..."
                value={newDeptFaculty}
                onChange={(e) => setNewDeptFaculty(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
              <div className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="Program (e.g. B.Tech)..."
                  value={newDeptProgram}
                  onChange={(e) => setNewDeptProgram(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
                <button
                  type="submit"
                  disabled={busyId === 'add-dept'}
                  className="inline-flex items-center gap-1 rounded-lg bg-pu-navy px-2.5 py-1.5 font-bold text-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </form>
            <ul className="mt-3 max-h-72 space-y-1.5 overflow-y-auto">
              {snapshot.departments.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-2 rounded-lg bg-pu-surface px-2.5 py-1.5">
                  <span className={d.is_active ? 'truncate font-medium' : 'truncate text-slate-400 line-through'}>
                    {d.label}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(d.id, () =>
                        adminToggleConfigActive('departments', d.id, !d.is_active),
                      )
                    }
                    className="shrink-0 font-bold text-pu-navy"
                  >
                    {d.is_active ? 'Disable' : 'Enable'}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}

      {tab === 'config' && (
        <div className="mt-4 space-y-4">
          {/* Accountability Policy Thresholds (policy_config) */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 text-xs shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Accountability Policy Config ({snapshot.policyConfig.length})
                </h2>
                <p className="text-[11px] text-slate-500">
                  Every threshold, window, penalty, and cap is enforced on Postgres and logged to
                  the audit log when changed.
                </p>
              </div>
              <input
                type="text"
                value={policyReason}
                onChange={(e) => setPolicyReason(e.target.value)}
                placeholder="Reason for config change (audit logged)..."
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 sm:w-72"
              />
            </div>

            {snapshot.policyConfig.length === 0 ? (
              <p className="mt-3 text-slate-500">
                Apply migration <code>0012_accountability_phase1_foundation.sql</code> to manage
                policy thresholds here.
              </p>
            ) : (
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {snapshot.policyConfig.map((item) => {
                  const currentStr = formatPolicyValueDisplay(item);
                  const draft = policyDrafts[item.key] ?? currentStr;
                  return (
                    <div
                      key={item.key}
                      className="flex flex-col justify-between gap-2 rounded-xl border border-slate-200 bg-pu-surface p-3"
                    >
                      <div>
                        <p className="font-mono text-[11px] font-bold text-pu-navy">{item.key}</p>
                        <p className="mt-0.5 text-[11px] text-slate-600">{item.description}</p>
                        {item.value_type === 'integer' && item.min_int !== null && item.max_int !== null && (
                          <p className="mt-0.5 text-[10px] text-slate-400">
                            Allowed range: {item.min_int} to {item.max_int}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          aria-label={`Policy value for ${item.key}`}
                          value={draft}
                          onChange={(e) =>
                            setPolicyDrafts((prev) => ({ ...prev, [item.key]: e.target.value }))
                          }
                          className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                        />
                        <button
                          type="button"
                          disabled={busyId === `policy-${item.key}` || draft === currentStr}
                          onClick={() =>
                            void runAction(`policy-${item.key}`, async () => {
                              const parsed = parsePolicyDraftValue(item, draft);
                              await adminUpdatePolicyConfig(item.key, parsed, policyReason);
                              setPolicyDrafts((prev) => {
                                const next = { ...prev };
                                delete next[item.key];
                                return next;
                              });
                            })
                          }
                          className="rounded-lg bg-pu-navy px-2.5 py-1 font-bold text-white disabled:opacity-40"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Append-Only Admin Audit Log */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 text-xs shadow-card">
            <h2 className="text-sm font-bold text-slate-900">
              Append-Only Admin Audit Log ({snapshot.auditLogs.length})
            </h2>
            {snapshot.auditLogs.length === 0 ? (
              <p className="mt-2 text-slate-500">No audit entries recorded yet.</p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100">
                {snapshot.auditLogs.map((log) => (
                  <li key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div>
                      <span className="font-bold text-pu-navy">{log.action}</span>{' '}
                      <span className="text-slate-500">on {log.target_type}</span>
                      <p className="font-mono text-[10px] text-slate-500">
                        {JSON.stringify(log.details)}
                      </p>
                    </div>
                    <span className="text-[11px] text-slate-400">
                      {new Date(log.created_at).toLocaleString('en-IN', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </AppShell>
  );
}
