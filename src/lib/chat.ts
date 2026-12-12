import { z } from 'zod';
import { requireSupabase, supabase } from './supabase';
import type { LoanMessage, LoanStatus } from '../types/database';

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gi;
const PHONE_PATTERN = /(\+?\d[\d\s\-()]{6,}\d)/g;

/**
 * Masks email addresses and phone numbers before sending or displaying loan chat messages.
 * Postgres also applies the same regex in a BEFORE INSERT trigger for server enforcement.
 */
export function maskSensitiveContactInfo(rawText: string): string {
  return rawText
    .trim()
    .replace(EMAIL_PATTERN, '[email hidden]')
    .replace(PHONE_PATTERN, '[phone hidden]');
}

export function isLoanChatUnlocked(status: LoanStatus): boolean {
  return (
    status === 'accepted' ||
    status === 'handed_over' ||
    status === 'overdue' ||
    status === 'disputed' ||
    status === 'returned'
  );
}

export function isLoanChatWritable(status: LoanStatus): boolean {
  return (
    status === 'accepted' ||
    status === 'handed_over' ||
    status === 'overdue' ||
    status === 'disputed'
  );
}

export const chatMessageSchema = z
  .string()
  .trim()
  .min(1, 'Type a message before sending.')
  .max(800, 'Message must be 800 characters or less.');

export async function fetchLoanMessages(loanId: string): Promise<LoanMessage[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('loan_messages')
    .select('*')
    .eq('loan_id', loanId)
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as LoanMessage[];
}

export async function sendLoanMessage(
  loanId: string,
  senderId: string,
  rawBody: string,
): Promise<LoanMessage> {
  const parsed = chatMessageSchema.parse(rawBody);
  const masked = maskSensitiveContactInfo(parsed);
  const client = requireSupabase();
  const { data, error } = await client
    .from('loan_messages')
    .insert({
      loan_id: loanId,
      sender_id: senderId,
      body_masked: masked,
    })
    .select('*')
    .single<LoanMessage>();
  if (error) throw new Error(error.message);
  return data;
}

export function subscribeToLoanMessages(
  loanId: string,
  onInsert: (msg: LoanMessage) => void,
): () => void {
  if (!supabase) return () => {};
  const channel = supabase
    .channel(`loan-chat-${loanId}-${crypto.randomUUID().slice(0, 8)}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'loan_messages',
        filter: `loan_id=eq.${loanId}`,
      },
      (payload) => {
        if (payload.new) {
          onInsert(payload.new as LoanMessage);
        }
      },
    )
    .subscribe();

  return () => {
    void supabase?.removeChannel(channel);
  };
}
