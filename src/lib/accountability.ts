import { requireSupabase, supabase } from './supabase';
import type {
  AdminAuditLogRecord,
  BorrowEligibility,
  LoanEventRecord,
  PolicyConfigItem,
  PublicTrustStats,
  SanctionRecord,
  TrustTier,
} from '../types/database';

/**
 * Loads server policy thresholds from `policy_config`. Returns empty array cleanly
 * if migration 0012 has not yet been applied in the active environment.
 */
export async function fetchPolicyConfig(): Promise<PolicyConfigItem[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('policy_config')
    .select('*')
    .order('key', { ascending: true });
  if (error) {
    if (error.message.includes('policy_config')) return [];
    throw new Error(error.message);
  }
  return (data ?? []) as PolicyConfigItem[];
}

export async function adminUpdatePolicyConfig(
  key: string,
  valueJson: number | boolean | Record<string, unknown>,
  reason: string,
): Promise<PolicyConfigItem> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_update_policy_config', {
    p_key: key,
    p_value_json: valueJson,
    p_reason: reason.trim(),
  });
  if (error) throw new Error(error.message);
  return data as PolicyConfigItem;
}

export async function fetchLoanEvents(loanId: string): Promise<LoanEventRecord[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('loan_events')
    .select('*')
    .eq('loan_id', loanId)
    .order('created_at', { ascending: true });
  if (error) {
    if (error.message.includes('loan_events')) return [];
    throw new Error(error.message);
  }
  return (data ?? []) as LoanEventRecord[];
}

export async function fetchMyActiveSanctions(): Promise<SanctionRecord[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('active_sanctions');
  if (error) {
    if (error.message.includes('active_sanctions')) return [];
    throw new Error(error.message);
  }
  return (data ?? []) as SanctionRecord[];
}

export async function fetchMyBorrowEligibility(): Promise<BorrowEligibility | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('can_borrow');
  if (error) {
    if (error.message.includes('can_borrow')) return null;
    throw new Error(error.message);
  }
  return (data ?? null) as BorrowEligibility | null;
}

const TRUST_TIER_ORDER: Record<TrustTier, number> = {
  New: 1,
  Regular: 2,
  Trusted: 3,
};

export function meetsBorrowerTier(
  userTier: TrustTier | null | undefined,
  requiredTier?: TrustTier | null,
): boolean {
  if (!requiredTier || requiredTier === 'New') return true;
  const currentRank = TRUST_TIER_ORDER[userTier ?? 'New'] ?? 1;
  return currentRank >= TRUST_TIER_ORDER[requiredTier];
}

export async function fetchPublicTrustStats(
  userIds: string[],
): Promise<Record<string, PublicTrustStats>> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  if (!supabase || uniqueIds.length === 0) return {};

  const { data, error } = await supabase.rpc('get_public_trust_stats', {
    p_user_ids: uniqueIds,
  });
  if (error) {
    if (error.message.includes('get_public_trust_stats')) return {};
    throw new Error(error.message);
  }

  const out: Record<string, PublicTrustStats> = {};
  for (const row of (data ?? []) as PublicTrustStats[]) {
    out[row.user_id] = row;
  }
  return out;
}

export async function fetchAdminAuditLogs(limit = 50): Promise<AdminAuditLogRecord[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('admin_audit_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) {
    if (error.message.includes('admin_audit_logs')) return [];
    throw new Error(error.message);
  }
  return (data ?? []) as AdminAuditLogRecord[];
}

export function formatPolicyValueDisplay(item: PolicyConfigItem): string {
  if (typeof item.value_json === 'number' || typeof item.value_json === 'boolean') {
    return String(item.value_json);
  }
  return JSON.stringify(item.value_json);
}

/**
 * Parses and validates an edited policy_config value before calling admin_update_policy_config.
 */
export function parsePolicyDraftValue(
  item: Pick<PolicyConfigItem, 'key' | 'value_type' | 'min_int' | 'max_int'>,
  rawDraft: string,
): number | boolean | Record<string, unknown> {
  const trimmed = rawDraft.trim();
  if (item.value_type === 'integer') {
    if (!trimmed) {
      throw new Error(`"${item.key}" requires a whole integer.`);
    }
    const num = Number(trimmed);
    if (!Number.isInteger(num)) {
      throw new Error(`"${item.key}" requires a whole integer.`);
    }
    if (item.min_int !== null && num < item.min_int) {
      throw new Error(`"${item.key}" must be at least ${item.min_int}.`);
    }
    if (item.max_int !== null && num > item.max_int) {
      throw new Error(`"${item.key}" must be at most ${item.max_int}.`);
    }
    return num;
  }

  if (item.value_type === 'boolean') {
    if (trimmed !== 'true' && trimmed !== 'false') {
      throw new Error(`"${item.key}" requires true or false.`);
    }
    return trimmed === 'true';
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error(`"${item.key}" requires valid JSON object syntax.`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`"${item.key}" requires a JSON object.`);
  }
  return parsed as Record<string, unknown>;
}
