import { z } from 'zod';
import { compressListingPhoto } from './imageCompression';
import { requireSupabase, supabase } from './supabase';
import type {
  HandoverPhase,
  HandoverQrPayload,
  HandoverRecord,
  Loan,
  LoanCheckinRecord,
  LoanExtensionRecord,
  LoanStatus,
  LoanWithParties,
  PublicProfile,
} from '../types/database';

export const ALLOWED_LOAN_TRANSITIONS: Record<LoanStatus, readonly LoanStatus[]> = {
  requested: ['accepted', 'rejected', 'cancelled'],
  accepted: ['handed_over', 'cancelled'],
  handed_over: ['returned', 'overdue', 'disputed'],
  overdue: ['returned', 'disputed'],
  disputed: ['returned'],
  returned: [],
  rejected: [],
  cancelled: [],
};

export function canTransitionLoan(from: LoanStatus, to: LoanStatus): boolean {
  return ALLOWED_LOAN_TRANSITIONS[from]?.includes(to) ?? false;
}

export const requestBorrowSchema = z.object({
  dueAt: z
    .string()
    .min(1, 'Select when you will return the item.')
    .refine((val) => {
      const ts = new Date(val).getTime();
      return !Number.isNaN(ts) && ts > Date.now() + 10 * 60 * 1000;
    }, 'Return time must be at least 15 minutes in the future.'),
  meetupPointId: z.string().uuid('Select a public meetup point.'),
  note: z
    .string()
    .trim()
    .max(400, 'Note must be 400 characters or less.')
    .default(''),
});

export const handoverQrPayloadSchema = z.object({
  v: z.literal(1),
  loan_id: z.string().uuid(),
  phase: z.enum(['pickup', 'return']),
  nonce: z.string().min(8),
  exp: z.number().int().positive(),
  sig: z.string().min(16),
});

export function parseHandoverQrText(rawText: string): HandoverQrPayload {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText.trim());
  } catch {
    throw new Error('Invalid QR code format.');
  }
  const result = handoverQrPayloadSchema.safeParse(parsedJson);
  if (!result.success) {
    throw new Error('QR code is not a valid PU Padosi handover token.');
  }
  return {
    ...result.data,
    expires_at: new Date(result.data.exp * 1000).toISOString(),
  };
}

async function attachParties(loans: Loan[]): Promise<LoanWithParties[]> {
  if (!supabase || loans.length === 0) return [];
  const ids = Array.from(new Set(loans.flatMap((l) => [l.lender_id, l.borrower_id])));
  const { data } = await supabase.from('public_profiles').select('*').in('id', ids);
  const map = new Map<string, PublicProfile>();
  for (const p of (data ?? []) as PublicProfile[]) {
    map.set(p.id, p);
  }
  return loans.map((l) => ({
    ...l,
    lender: map.get(l.lender_id) ?? null,
    borrower: map.get(l.borrower_id) ?? null,
  }));
}

export async function fetchMyLoans(userId: string): Promise<LoanWithParties[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('loans')
    .select('*')
    .or(`borrower_id.eq.${userId},lender_id.eq.${userId}`)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return attachParties((data ?? []) as Loan[]);
}

export async function fetchLoanById(loanId: string): Promise<LoanWithParties | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('loans')
    .select('*')
    .eq('id', loanId)
    .maybeSingle<Loan>();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const hydrated = await attachParties([data]);
  return hydrated[0] ?? null;
}

export async function requestListingLoan(
  listingId: string,
  dueAtIso: string,
  meetupPointId: string,
  note: string,
): Promise<Loan> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('request_listing_loan', {
    p_listing_id: listingId,
    p_due_at: dueAtIso,
    p_meetup_point_id: meetupPointId,
    p_note: note,
  });
  if (error) throw new Error(error.message);
  return data as Loan;
}

export async function transitionLoanStatus(
  loanId: string,
  nextStatus: LoanStatus,
  reason?: string,
): Promise<Loan> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('transition_loan_status', {
    p_loan_id: loanId,
    p_next_status: nextStatus,
    p_reason: reason ?? null,
  });
  if (error) throw new Error(error.message);
  return data as Loan;
}

export async function fetchHandoversForLoan(loanId: string): Promise<HandoverRecord[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('handovers')
    .select('*')
    .eq('loan_id', loanId);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as HandoverRecord[];
  const paths = rows
    .flatMap((r) => [r.lender_photo_path, r.borrower_photo_path])
    .filter((p): p is string => Boolean(p));

  const signedMap = new Map<string, string>();
  if (paths.length > 0) {
    const { data: signed } = await supabase.storage
      .from('handover-photos')
      .createSignedUrls(paths, 3600);
    for (const item of signed ?? []) {
      if (item.path && item.signedUrl) signedMap.set(item.path, item.signedUrl);
    }
  }

  return rows.map((r) => ({
    ...r,
    lenderPhotoUrl: r.lender_photo_path ? signedMap.get(r.lender_photo_path) ?? null : null,
    borrowerPhotoUrl: r.borrower_photo_path ? signedMap.get(r.borrower_photo_path) ?? null : null,
  }));
}

export async function uploadHandoverConditionPhoto(
  loanId: string,
  phase: HandoverPhase,
  role: 'lender' | 'borrower',
  rawFile: File,
): Promise<string> {
  const client = requireSupabase();
  const compressed = await compressListingPhoto(rawFile);
  const ext =
    compressed.type === 'image/png' ? 'png' : compressed.type === 'image/webp' ? 'webp' : 'jpg';
  const storagePath = `${loanId}/${phase}-${role}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}.${ext}`;

  const { error: uploadError } = await client.storage
    .from('handover-photos')
    .upload(storagePath, compressed, { contentType: compressed.type, upsert: false });

  if (uploadError) throw new Error(uploadError.message);
  return storagePath;
}

export const REQUIRED_PHOTO_ANGLES = [
  { id: 'overview', label: 'Full item overview photo' },
  { id: 'detail', label: 'Close-up of condition / serial / accessories' },
] as const;

export const ATTESTED_DISPUTE_CATEGORIES = [
  { id: 'not_received', label: 'I did not receive the item' },
  { id: 'not_as_described', label: 'Item not as described' },
  { id: 'missing_accessory', label: 'Listed accessory missing' },
  { id: 'damage', label: 'Item already damaged' },
] as const;

export function areAllAccessoriesChecked(
  snapshot: string[] | undefined,
  confirmed: string[],
): boolean {
  if (!snapshot || snapshot.length === 0) return true;
  const set = new Set(confirmed.map((s) => s.trim().toLowerCase()));
  return snapshot.every((item) => set.has(item.trim().toLowerCase()));
}

export function getNoShowWaitStatus(
  myCheckinAtIso: string | null | undefined,
  graceMinutes: number,
  nowMs = Date.now(),
): { eligible: boolean; minutesRemaining: number } {
  if (!myCheckinAtIso) return { eligible: false, minutesRemaining: graceMinutes };
  const targetMs = new Date(myCheckinAtIso).getTime() + graceMinutes * 60 * 1000;
  if (Number.isNaN(targetMs)) return { eligible: false, minutesRemaining: graceMinutes };
  if (nowMs >= targetMs) return { eligible: true, minutesRemaining: 0 };
  return {
    eligible: false,
    minutesRemaining: Math.max(1, Math.ceil((targetMs - nowMs) / 60_000)),
  };
}

export async function fetchLoanCheckins(loanId: string): Promise<LoanCheckinRecord[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('loan_checkins')
    .select('*')
    .eq('loan_id', loanId)
    .order('checked_in_at', { ascending: true });
  if (error) {
    if (error.message.includes('loan_checkins')) return [];
    throw new Error(error.message);
  }
  return (data ?? []) as LoanCheckinRecord[];
}

export async function checkInAtMeetup(
  loanId: string,
  phase: HandoverPhase,
): Promise<LoanCheckinRecord> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('check_in_at_meetup', {
    p_loan_id: loanId,
    p_phase: phase,
  });
  if (error) throw new Error(error.message);
  return data as LoanCheckinRecord;
}

export async function reportHandoverNoShow(
  loanId: string,
  phase: HandoverPhase,
): Promise<Loan> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('report_handover_no_show', {
    p_loan_id: loanId,
    p_phase: phase,
  });
  if (error) throw new Error(error.message);
  return data as Loan;
}

export async function saveLenderHandoverPhoto(
  loanId: string,
  phase: HandoverPhase,
  rawFile: File,
  checklist: string[] = [],
  photoAngles: string[] = REQUIRED_PHOTO_ANGLES.map((a) => a.id),
): Promise<HandoverRecord> {
  const client = requireSupabase();
  const path = await uploadHandoverConditionPhoto(loanId, phase, 'lender', rawFile);
  const { data, error } = await client.rpc('save_handover_photo', {
    p_loan_id: loanId,
    p_phase: phase,
    p_photo_path: path,
    p_checklist: checklist,
    p_photo_angles: photoAngles,
  });
  if (error) throw new Error(error.message);
  return data as HandoverRecord;
}

export async function issueHandoverQr(
  loanId: string,
  phase: HandoverPhase,
): Promise<HandoverQrPayload> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('issue_handover_qr', {
    p_loan_id: loanId,
    p_phase: phase,
  });
  if (error) throw new Error(error.message);
  return data as HandoverQrPayload;
}

export async function confirmHandoverWithQrAndPhoto(
  loanId: string,
  phase: HandoverPhase,
  qrRawText: string,
  borrowerPhotoFile: File,
  checklist: string[] = [],
  photoAngles: string[] = REQUIRED_PHOTO_ANGLES.map((a) => a.id),
): Promise<Loan> {
  const parsed = parseHandoverQrText(qrRawText);
  if (parsed.loan_id !== loanId) {
    throw new Error('This QR code belongs to a different loan.');
  }
  if (parsed.phase !== phase) {
    throw new Error(`This QR code is for "${parsed.phase}", expected "${phase}".`);
  }

  const client = requireSupabase();
  const borrowerPath = await uploadHandoverConditionPhoto(loanId, phase, 'borrower', borrowerPhotoFile);

  const { data, error } = await client.rpc('confirm_handover_qr', {
    p_loan_id: loanId,
    p_phase: phase,
    p_nonce: parsed.nonce,
    p_exp: parsed.exp,
    p_sig: parsed.sig,
    p_borrower_photo_path: borrowerPath,
    p_checklist: checklist,
    p_photo_angles: photoAngles,
  });
  if (error) throw new Error(error.message);
  return data as Loan;
}

export async function lenderAttestPickup(
  loanId: string,
  photoPathOrFile: string | File,
  checklist: string[] = [],
  photoAngles: string[] = REQUIRED_PHOTO_ANGLES.map((a) => a.id),
): Promise<Loan> {
  const client = requireSupabase();
  const photoPath =
    typeof photoPathOrFile === 'string'
      ? photoPathOrFile
      : await uploadHandoverConditionPhoto(loanId, 'pickup', 'lender', photoPathOrFile);

  const { data, error } = await client.rpc('lender_attest_pickup', {
    p_loan_id: loanId,
    p_photo_path: photoPath,
    p_checklist: checklist,
    p_photo_angles: photoAngles,
  });
  if (error) throw new Error(error.message);
  return data as Loan;
}

export async function respondAttestedPickup(
  loanId: string,
  decision: 'confirm' | 'dispute',
  options?: {
    disputeCategory?: string;
    reason?: string;
    borrowerPhotoFile?: File | null;
    checklist?: string[];
  },
): Promise<Loan> {
  const client = requireSupabase();
  const photoPath = options?.borrowerPhotoFile
    ? await uploadHandoverConditionPhoto(loanId, 'pickup', 'borrower', options.borrowerPhotoFile)
    : null;

  const { data, error } = await client.rpc('respond_attested_pickup', {
    p_loan_id: loanId,
    p_decision: decision,
    p_dispute_category: options?.disputeCategory ?? null,
    p_reason: options?.reason ?? null,
    p_photo_path: photoPath,
    p_checklist: options?.checklist ?? [],
  });
  if (error) throw new Error(error.message);
  return data as Loan;
}

export function getNudgeCooldownStatus(
  lastNudgedAtIso: string | null | undefined,
  cooldownHours: number,
  nowMs = Date.now(),
): { eligible: boolean; hoursRemaining: number; minutesRemaining: number } {
  if (!lastNudgedAtIso) {
    return { eligible: true, hoursRemaining: 0, minutesRemaining: 0 };
  }
  const targetMs = new Date(lastNudgedAtIso).getTime() + cooldownHours * 60 * 60 * 1000;
  if (Number.isNaN(targetMs) || nowMs >= targetMs) {
    return { eligible: true, hoursRemaining: 0, minutesRemaining: 0 };
  }
  const totalMinutes = Math.max(1, Math.ceil((targetMs - nowMs) / 60_000));
  return {
    eligible: false,
    hoursRemaining: Math.floor(totalMinutes / 60),
    minutesRemaining: totalMinutes,
  };
}

export function canRequestExtensionSummary(
  loan: Pick<Loan, 'status' | 'extension_count'>,
  extensions: LoanExtensionRecord[],
  maxExtensions: number,
): { eligible: boolean; pendingExtension: LoanExtensionRecord | null; reason: string | null } {
  const pendingExtension = extensions.find((e) => e.status === 'pending') ?? null;
  if (loan.status !== 'handed_over' && loan.status !== 'overdue') {
    return {
      eligible: false,
      pendingExtension,
      reason: 'Extensions are only available on active or overdue loans.',
    };
  }
  if (pendingExtension) {
    return {
      eligible: false,
      pendingExtension,
      reason: 'An extension request is already waiting for lender approval.',
    };
  }
  const used = loan.extension_count ?? 0;
  if (used >= maxExtensions) {
    return {
      eligible: false,
      pendingExtension: null,
      reason: `Extension limit reached (${used}/${maxExtensions} used for this loan).`,
    };
  }
  return { eligible: true, pendingExtension: null, reason: null };
}

export async function fetchLoanExtensions(loanId: string): Promise<LoanExtensionRecord[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('loan_extensions')
    .select('*')
    .eq('loan_id', loanId)
    .order('created_at', { ascending: false });
  if (error) {
    if (error.message.includes('loan_extensions')) return [];
    throw new Error(error.message);
  }
  return (data ?? []) as LoanExtensionRecord[];
}

export async function sendLoanNudge(loanId: string): Promise<Loan> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('send_loan_nudge', {
    p_loan_id: loanId,
  });
  if (error) throw new Error(error.message);
  return data as Loan;
}

export async function requestLoanExtension(
  loanId: string,
  extraHours: number,
  reason = '',
): Promise<LoanExtensionRecord> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('request_loan_extension', {
    p_loan_id: loanId,
    p_extra_hours: extraHours,
    p_reason: reason,
  });
  if (error) throw new Error(error.message);
  return data as LoanExtensionRecord;
}

export async function respondLoanExtension(
  extensionId: string,
  approve: boolean,
): Promise<{ extension: LoanExtensionRecord; loan: Loan }> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('respond_loan_extension', {
    p_extension_id: extensionId,
    p_approve: approve,
  });
  if (error) throw new Error(error.message);
  return data as { extension: LoanExtensionRecord; loan: Loan };
}
