import { z } from 'zod';
import { requireSupabase, supabase } from './supabase';
import type { ReportTargetType } from '../types/database';

export const REPORT_REASONS = [
  'Prohibited item',
  'No-show / ghosting',
  'Item damaged or missing',
  'Harassment or inappropriate behavior',
  'Spam or fake listing',
  'Other',
] as const;

export const submitReportSchema = z.object({
  reason: z.string().trim().min(3, 'Select or enter a reason.').max(120),
  details: z.string().trim().max(600, 'Details must be 600 characters or less.').default(''),
});

export async function submitReport(
  reporterId: string,
  targetType: ReportTargetType,
  targetId: string,
  reason: string,
  details: string,
): Promise<void> {
  const parsed = submitReportSchema.parse({ reason, details });
  const client = requireSupabase();
  const { error } = await client.from('reports').insert({
    reporter_id: reporterId,
    target_type: targetType,
    target_id: targetId,
    reason: parsed.reason,
    details: parsed.details,
  });
  if (error) throw new Error(error.message);
}

export async function fetchMyBlockedUserIds(userId: string): Promise<Set<string>> {
  if (!supabase) return new Set();
  const { data, error } = await supabase
    .from('blocks')
    .select('blocked_id')
    .eq('blocker_id', userId);
  if (error) return new Set();
  return new Set((data ?? []).map((row: { blocked_id: string }) => row.blocked_id));
}

export async function blockCampusUser(blockerId: string, blockedId: string): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('blocks')
    .upsert({ blocker_id: blockerId, blocked_id: blockedId });
  if (error) throw new Error(error.message);
}

export async function unblockCampusUser(blockerId: string, blockedId: string): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('blocks')
    .delete()
    .eq('blocker_id', blockerId)
    .eq('blocked_id', blockedId);
  if (error) throw new Error(error.message);
}
