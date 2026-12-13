import {
  fetchAdminAuditLogs,
  fetchPolicyConfig,
} from './accountability';
import { attachDisputeSignedUrls } from './disputes';
import { requireSupabase, supabase } from './supabase';
import type {
  AdminAuditLogRecord,
  Department,
  DisputeFaultParty,
  DisputeOutcome,
  HandoverRecord,
  Listing,
  Loan,
  LoanDisputeRecord,
  LoanMessage,
  MeetupPoint,
  PolicyConfigItem,
  Profile,
  ReportStatus,
  SafetyReport,
  UserDisputeStats,
  Zone,
} from '../types/database';

export interface AdminSnapshot {
  users: Profile[];
  reports: SafetyReport[];
  disputedLoans: Loan[];
  loanDisputes: LoanDisputeRecord[];
  disputeLoansById: Record<string, Loan>;
  disputeStatsByUser: Record<string, UserDisputeStats>;
  overdueFlaggedLoans: Loan[];
  disputePickupHandovers: Record<string, Pick<HandoverRecord, 'loan_id' | 'method' | 'confirmed_by' | 'confirmed_at' | 'confirm_deadline'>>;
  listings: Listing[];
  zones: Zone[];
  departments: Department[];
  meetupPoints: MeetupPoint[];
  policyConfig: PolicyConfigItem[];
  auditLogs: AdminAuditLogRecord[];
}

export async function fetchAdminSnapshot(): Promise<AdminSnapshot> {
  if (!supabase) {
    return {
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
    };
  }

  const [
    usersRes,
    reportsRes,
    disputesRes,
    loanDisputesRes,
    disputeStatsRes,
    overdueFlaggedRes,
    listingsRes,
    zonesRes,
    deptRes,
    mpRes,
    policyConfig,
    auditLogs,
  ] = await Promise.all([
    supabase.rpc('admin_list_profiles', { p_limit: 200 }),
    supabase.from('reports').select('*').order('created_at', { ascending: false }).limit(100),
    supabase
      .from('loans')
      .select('*')
      .eq('status', 'disputed')
      .order('updated_at', { ascending: false }),
    supabase
      .from('loan_disputes')
      .select('*')
      .order('sla_deadline', { ascending: true })
      .limit(100),
    supabase.rpc('admin_get_user_dispute_stats'),
    supabase
      .from('loans')
      .select('*')
      .eq('status', 'overdue')
      .not('admin_flagged_overdue_at', 'is', null)
      .order('due_at', { ascending: true })
      .limit(50),
    supabase
      .from('listings')
      .select('*')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(100),
    supabase.from('zones').select('*').order('sort_order'),
    supabase.from('departments').select('*').order('sort_order'),
    supabase.from('meetup_points').select('*').order('sort_order'),
    fetchPolicyConfig(),
    fetchAdminAuditLogs(40),
  ]);

  if (usersRes.error) throw new Error(usersRes.error.message);
  if (reportsRes.error) throw new Error(reportsRes.error.message);
  if (disputesRes.error) throw new Error(disputesRes.error.message);
  if (
    loanDisputesRes.error &&
    !loanDisputesRes.error.message.includes('loan_disputes')
  ) {
    throw new Error(loanDisputesRes.error.message);
  }
  if (
    disputeStatsRes.error &&
    !disputeStatsRes.error.message.includes('admin_get_user_dispute_stats')
  ) {
    throw new Error(disputeStatsRes.error.message);
  }
  if (
    overdueFlaggedRes.error &&
    !overdueFlaggedRes.error.message.includes('admin_flagged_overdue_at')
  ) {
    throw new Error(overdueFlaggedRes.error.message);
  }
  if (listingsRes.error) throw new Error(listingsRes.error.message);
  if (zonesRes.error) throw new Error(zonesRes.error.message);
  if (deptRes.error) throw new Error(deptRes.error.message);
  if (mpRes.error) throw new Error(mpRes.error.message);

  const disputedLoans = (disputesRes.data ?? []) as Loan[];
  const rawLoanDisputes = loanDisputesRes.error
    ? []
    : ((loanDisputesRes.data ?? []) as LoanDisputeRecord[]);
  const loanDisputes = await attachDisputeSignedUrls(rawLoanDisputes);
  const overdueFlaggedLoans = overdueFlaggedRes.error ? [] : ((overdueFlaggedRes.data ?? []) as Loan[]);

  const disputeStatsByUser: Record<string, UserDisputeStats> = {};
  if (!disputeStatsRes.error) {
    for (const row of (disputeStatsRes.data ?? []) as UserDisputeStats[]) {
      disputeStatsByUser[row.user_id] = row;
    }
  }

  const allDisputeLoanIds = Array.from(
    new Set([
      ...disputedLoans.map((l) => l.id),
      ...loanDisputes.map((d) => d.loan_id),
    ]),
  );

  const disputeLoansById: Record<string, Loan> = {};
  for (const l of disputedLoans) {
    disputeLoansById[l.id] = l;
  }
  const missingLoanIds = allDisputeLoanIds.filter((lid) => !disputeLoansById[lid]);
  if (missingLoanIds.length > 0) {
    const { data: extraLoans } = await supabase
      .from('loans')
      .select('*')
      .in('id', missingLoanIds);
    for (const l of (extraLoans ?? []) as Loan[]) {
      disputeLoansById[l.id] = l;
    }
  }

  const disputePickupHandovers: AdminSnapshot['disputePickupHandovers'] = {};
  if (allDisputeLoanIds.length > 0) {
    const { data: handoverRows } = await supabase
      .from('handovers')
      .select('loan_id, method, confirmed_by, confirmed_at, confirm_deadline')
      .eq('phase', 'pickup')
      .in('loan_id', allDisputeLoanIds);
    for (const h of (handoverRows ?? []) as Array<
      Pick<HandoverRecord, 'loan_id' | 'method' | 'confirmed_by' | 'confirmed_at' | 'confirm_deadline'>
    >) {
      disputePickupHandovers[h.loan_id] = h;
    }
  }

  return {
    users: (usersRes.data ?? []) as Profile[],
    reports: (reportsRes.data ?? []) as SafetyReport[],
    disputedLoans,
    loanDisputes,
    disputeLoansById,
    disputeStatsByUser,
    overdueFlaggedLoans,
    disputePickupHandovers,
    listings: (listingsRes.data ?? []) as Listing[],
    zones: (zonesRes.data ?? []) as Zone[],
    departments: (deptRes.data ?? []) as Department[],
    meetupPoints: (mpRes.data ?? []) as MeetupPoint[],
    policyConfig,
    auditLogs,
  };
}

export async function adminResolveReport(
  reportId: string,
  status: Extract<ReportStatus, 'resolved' | 'dismissed'>,
  adminNote: string,
): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc('admin_resolve_report', {
    p_report_id: reportId,
    p_status: status,
    p_admin_note: adminNote,
  });
  if (error) throw new Error(error.message);
}

export async function adminResolveDispute(
  loanId: string,
  faultParty: 'borrower' | 'lender' | 'none',
  resolutionNote: string,
): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc('resolve_loan_dispute', {
    p_loan_id: loanId,
    p_fault_party: faultParty,
    p_resolution_note: resolutionNote,
  });
  if (error) throw new Error(error.message);
}

export async function adminDecideDispute(params: {
  disputeId: string;
  outcome: DisputeOutcome;
  faultParty: DisputeFaultParty;
  suspensionDays?: number | null;
  decisionReason: string;
  isFrivolous?: boolean;
  markItemLost?: boolean;
}): Promise<LoanDisputeRecord> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_decide_dispute', {
    p_dispute_id: params.disputeId,
    p_outcome: params.outcome,
    p_fault_party: params.faultParty,
    p_suspension_days: params.outcome === 'temp_suspension' ? (params.suspensionDays ?? 7) : null,
    p_decision_reason: params.decisionReason.trim(),
    p_is_frivolous: Boolean(params.isFrivolous),
    p_mark_item_lost: Boolean(params.markItemLost),
  });
  if (error) throw new Error(error.message);
  return data as LoanDisputeRecord;
}

export async function adminDecideAppeal(params: {
  disputeId: string;
  outcome: DisputeOutcome;
  faultParty: DisputeFaultParty;
  suspensionDays?: number | null;
  appealDecisionReason: string;
  isFrivolous?: boolean;
  markItemLost?: boolean;
}): Promise<LoanDisputeRecord> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_decide_appeal', {
    p_dispute_id: params.disputeId,
    p_outcome: params.outcome,
    p_fault_party: params.faultParty,
    p_suspension_days: params.outcome === 'temp_suspension' ? (params.suspensionDays ?? 7) : null,
    p_appeal_decision_reason: params.appealDecisionReason.trim(),
    p_is_frivolous: Boolean(params.isFrivolous),
    p_mark_item_lost: Boolean(params.markItemLost),
  });
  if (error) throw new Error(error.message);
  return data as LoanDisputeRecord;
}

export async function adminGetDisputeChat(loanId: string): Promise<LoanMessage[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_get_dispute_chat', {
    p_loan_id: loanId,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as LoanMessage[];
}

export async function adminSetListingHidden(listingId: string, isHidden: boolean): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc('admin_set_listing_hidden', {
    p_listing_id: listingId,
    p_is_hidden: isHidden,
  });
  if (error) throw new Error(error.message);
}

export async function adminSetUserSuspended(userId: string, isSuspended: boolean): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc('admin_set_user_suspended', {
    p_user_id: userId,
    p_is_suspended: isSuspended,
  });
  if (error) throw new Error(error.message);
}

export async function adminAddZone(name: string, sortOrder: number): Promise<void> {
  const client = requireSupabase();
  const clean = name.trim();
  const slug = clean
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const { error } = await client.from('zones').insert({ name: clean, slug, sort_order: sortOrder });
  if (error) throw new Error(error.message);
}

export async function adminAddDepartment(
  faculty: string,
  program: string,
  sortOrder: number,
): Promise<void> {
  const client = requireSupabase();
  const f = faculty.trim();
  const p = program.trim();
  const { error } = await client.from('departments').insert({
    faculty: f,
    program: p,
    label: `${f} — ${p}`,
    sort_order: sortOrder,
  });
  if (error) throw new Error(error.message);
}

export async function adminAddMeetupPoint(
  name: string,
  description: string,
  sortOrder: number,
): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.from('meetup_points').insert({
    name: name.trim(),
    description: description.trim(),
    sort_order: sortOrder,
  });
  if (error) throw new Error(error.message);
}

export async function adminToggleConfigActive(
  table: 'zones' | 'departments' | 'meetup_points',
  id: string,
  isActive: boolean,
): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.from(table).update({ is_active: isActive }).eq('id', id);
  if (error) throw new Error(error.message);
}
