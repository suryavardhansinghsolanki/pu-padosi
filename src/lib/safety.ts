import { z } from 'zod';
import { requireSupabase, supabase } from './supabase';
import type { ListingMode, ReportTargetType } from '../types/database';

export const REPORT_REASONS = [
  'Prohibited item',
  'Asked for money / payment',
  'No-show / ghosting',
  'Item damaged or missing',
  'Harassment or inappropriate behavior',
  'Spam or fake listing',
  'Other',
] as const;

const PAYMENT_PATTERN_REGEX =
  /(?:₹|\b(?:upi|gpay|google\s*pay|paytm|phonepe|send\s*money|advance\s*payment|security\s*deposit)\b|[a-z0-9._-]+@(?:upi|okaxis|okicici|oksbi|okhdfcbank|ybl|ibl|axl|paytm)\b)/i;

/**
 * Gentle non-blocking detector for payment terms in free listings and free/Ask-First loan chats.
 */
export function detectPaymentPattern(text: string): boolean {
  if (!text) return false;
  return PAYMENT_PATTERN_REGEX.test(text);
}

/**
 * Money safeguard banners apply strictly to free sharing modes and Ask-First loans (without paid rent/sell).
 */
export function isFreeSharingMode(mode?: ListingMode | null): boolean {
  return mode == null || mode === 'give_free' || mode === 'lend_free';
}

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
