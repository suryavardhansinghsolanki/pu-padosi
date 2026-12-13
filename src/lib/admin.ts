import {
  fetchAdminAuditLogs,
  fetchPolicyConfig,
} from './accountability';
import { requireSupabase, supabase } from './supabase';
import type {
  AdminAuditLogRecord,
  Department,
  HandoverRecord,
  Listing,
  Loan,
  MeetupPoint,
  PolicyConfigItem,
  Profile,
  ReportStatus,
  SafetyReport,
  Zone,
} from '../types/database';

export interface AdminSnapshot {
  users: Profile[];
  reports: SafetyReport[];
  disputedLoans: Loan[];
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
  const overdueFlaggedLoans = overdueFlaggedRes.error ? [] : ((overdueFlaggedRes.data ?? []) as Loan[]);
  const disputePickupHandovers: AdminSnapshot['disputePickupHandovers'] = {};
  if (disputedLoans.length > 0) {
    const loanIds = disputedLoans.map((l) => l.id);
    const { data: handoverRows } = await supabase
      .from('handovers')
      .select('loan_id, method, confirmed_by, confirmed_at, confirm_deadline')
      .eq('phase', 'pickup')
      .in('loan_id', loanIds);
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
