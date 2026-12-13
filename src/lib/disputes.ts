import { compressListingPhoto } from './imageCompression';
import { requireSupabase, supabase } from './supabase';
import type {
  DisputeCategory,
  DisputeOutcome,
  Loan,
  LoanDisputeRecord,
} from '../types/database';

export const DISPUTE_CATEGORIES: ReadonlyArray<{
  id: DisputeCategory;
  label: string;
}> = [
  { id: 'damage', label: 'Physical Damage / Broken Part' },
  { id: 'loss', label: 'Item Lost or Never Returned' },
  { id: 'missing_accessory', label: 'Missing Listed Accessory' },
  { id: 'not_received', label: 'Item Never Received' },
  { id: 'not_as_described', label: 'Condition Not as Described' },
  { id: 'asked_for_money', label: 'Asked for Money / Unauthorized Fee' },
  { id: 'other', label: 'Other Accountability Issue' },
];

export const DISPUTE_OUTCOME_OPTIONS: ReadonlyArray<{
  id: DisputeOutcome;
  label: string;
  hint: string;
}> = [
  { id: 'no_fault', label: 'No Fault / Dismiss', hint: 'No penalty or sanction on either side' },
  { id: 'warning', label: 'Formal Warning', hint: 'Written warning logged cleanly (no Karma loss)' },
  { id: 'karma_penalty', label: 'Karma Penalty (-15)', hint: 'Deducts configured dispute penalty & revokes Trusted Lender' },
  { id: 'temp_suspension', label: 'Temporary Suspension (N days)', hint: 'Suspends borrowing & account activity for N days + -15 Karma' },
  { id: 'ban', label: 'Permanent Campus Ban', hint: 'Permanent suspension + -15 Karma penalty' },
];

export function canOpenLoanDispute(
  loan: Pick<Loan, 'status' | 'returned_at'>,
  existingDisputes: Pick<LoanDisputeRecord, 'status'>[],
  windowHours: number,
  nowMs = Date.now(),
): { eligible: boolean; hoursRemaining: number; reason: string | null } {
  const hasActive = existingDisputes.some((d) =>
    d.status === 'open' || d.status === 'awaiting_admin' || d.status === 'appealed',
  );
  if (hasActive) {
    return {
      eligible: false,
      hoursRemaining: 0,
      reason: 'An active dispute is already under review for this loan.',
    };
  }

  if (loan.status === 'handed_over' || loan.status === 'overdue') {
    return { eligible: true, hoursRemaining: windowHours, reason: null };
  }

  if (loan.status === 'returned' && loan.returned_at) {
    const deadlineMs = new Date(loan.returned_at).getTime() + windowHours * 3_600_000;
    if (!Number.isNaN(deadlineMs) && nowMs <= deadlineMs) {
      return {
        eligible: true,
        hoursRemaining: Math.max(1, Math.ceil((deadlineMs - nowMs) / 3_600_000)),
        reason: null,
      };
    }
    return {
      eligible: false,
      hoursRemaining: 0,
      reason: `Post-return dispute window (${windowHours}h) has closed.`,
    };
  }

  return {
    eligible: false,
    hoursRemaining: 0,
    reason: 'Disputes can only be opened during an active handover or within the return window.',
  };
}

export function getDisputeSlaStatus(
  slaDeadlineIso: string,
  nowMs = Date.now(),
): { breached: boolean; hoursRemaining: number; label: string } {
  const deadlineMs = new Date(slaDeadlineIso).getTime();
  if (Number.isNaN(deadlineMs)) {
    return { breached: false, hoursRemaining: 0, label: 'SLA pending' };
  }
  const diffMs = deadlineMs - nowMs;
  if (diffMs < 0) {
    const overHours = Math.max(1, Math.ceil(Math.abs(diffMs) / 3_600_000));
    return { breached: true, hoursRemaining: 0, label: `SLA breached by ${overHours}h` };
  }
  const hoursLeft = Math.max(1, Math.ceil(diffMs / 3_600_000));
  return { breached: false, hoursRemaining: hoursLeft, label: `SLA: ${hoursLeft}h remaining` };
}

export function getDisputeResponseWindowStatus(
  dispute: Pick<LoanDisputeRecord, 'status' | 'response_deadline' | 'responded_at'>,
  nowMs = Date.now(),
): { open: boolean; hoursRemaining: number } {
  if (dispute.status !== 'open' || dispute.responded_at) {
    return { open: false, hoursRemaining: 0 };
  }
  const deadlineMs = new Date(dispute.response_deadline).getTime();
  if (Number.isNaN(deadlineMs) || nowMs > deadlineMs) {
    return { open: false, hoursRemaining: 0 };
  }
  return {
    open: true,
    hoursRemaining: Math.max(1, Math.ceil((deadlineMs - nowMs) / 3_600_000)),
  };
}

export async function uploadDisputeEvidencePhoto(
  loanId: string,
  rawFile: File,
): Promise<string> {
  const client = requireSupabase();
  const compressed = await compressListingPhoto(rawFile);
  const ext =
    compressed.type === 'image/png' ? 'png' : compressed.type === 'image/webp' ? 'webp' : 'jpg';
  const storagePath = `${loanId}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;

  const { error } = await client.storage
    .from('dispute-evidence')
    .upload(storagePath, compressed, { contentType: compressed.type, upsert: false });

  if (error) throw new Error(error.message);
  return storagePath;
}

export async function attachDisputeSignedUrls(
  disputes: LoanDisputeRecord[],
): Promise<LoanDisputeRecord[]> {
  if (!supabase || disputes.length === 0) return disputes;
  const allPaths = Array.from(
    new Set(
      disputes
        .filter((d) => !d.evidence_purged_at)
        .flatMap((d) => [...(d.opener_photo_paths ?? []), ...(d.respondent_photo_paths ?? [])]),
    ),
  );
  if (allPaths.length === 0) return disputes;

  const { data: signed } = await supabase.storage
    .from('dispute-evidence')
    .createSignedUrls(allPaths, 3600);
  const urlMap = new Map<string, string>();
  for (const item of signed ?? []) {
    if (item.path && item.signedUrl) urlMap.set(item.path, item.signedUrl);
  }

  return disputes.map((d) => ({
    ...d,
    openerPhotoUrls: (d.opener_photo_paths ?? [])
      .map((p) => urlMap.get(p))
      .filter((u): u is string => Boolean(u)),
    respondentPhotoUrls: (d.respondent_photo_paths ?? [])
      .map((p) => urlMap.get(p))
      .filter((u): u is string => Boolean(u)),
  }));
}

export async function fetchDisputesForLoan(loanId: string): Promise<LoanDisputeRecord[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('loan_disputes')
    .select('*')
    .eq('loan_id', loanId)
    .order('created_at', { ascending: false });

  if (error) {
    if (error.message.includes('loan_disputes')) return [];
    throw new Error(error.message);
  }
  return attachDisputeSignedUrls((data ?? []) as LoanDisputeRecord[]);
}

export async function openLoanDispute(
  loanId: string,
  category: DisputeCategory,
  description: string,
  photoFiles: File[] = [],
): Promise<LoanDisputeRecord> {
  const client = requireSupabase();
  if (photoFiles.length > 4) {
    throw new Error('Upload up to 4 evidence photos per dispute.');
  }
  const uploadedPaths: string[] = [];
  for (const file of photoFiles) {
    uploadedPaths.push(await uploadDisputeEvidencePhoto(loanId, file));
  }

  const { data, error } = await client.rpc('open_loan_dispute', {
    p_loan_id: loanId,
    p_category: category,
    p_description: description.trim(),
    p_photo_paths: uploadedPaths,
  });
  if (error) throw new Error(error.message);
  return data as LoanDisputeRecord;
}

export async function respondToLoanDispute(
  disputeId: string,
  loanId: string,
  responseText: string,
  photoFiles: File[] = [],
): Promise<LoanDisputeRecord> {
  const client = requireSupabase();
  if (photoFiles.length > 4) {
    throw new Error('Upload up to 4 counter-evidence photos.');
  }
  const uploadedPaths: string[] = [];
  for (const file of photoFiles) {
    uploadedPaths.push(await uploadDisputeEvidencePhoto(loanId, file));
  }

  const { data, error } = await client.rpc('respond_to_loan_dispute', {
    p_dispute_id: disputeId,
    p_response_text: responseText.trim(),
    p_photo_paths: uploadedPaths,
  });
  if (error) throw new Error(error.message);
  return data as LoanDisputeRecord;
}

export async function appealDisputeDecision(
  disputeId: string,
  appealReason: string,
): Promise<LoanDisputeRecord> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('appeal_dispute_decision', {
    p_dispute_id: disputeId,
    p_appeal_reason: appealReason.trim(),
  });
  if (error) throw new Error(error.message);
  return data as LoanDisputeRecord;
}
