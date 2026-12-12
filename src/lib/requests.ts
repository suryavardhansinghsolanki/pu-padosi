import { z } from 'zod';
import { findProhibitedItemMatch } from './prohibitedItems';
import { requireSupabase, supabase } from './supabase';
import {
  LISTING_CATEGORIES,
  type BorrowRequest,
  type BorrowRequestWithBorrower,
  type PublicProfile,
  type RequestOffer,
  type RequestOfferWithLender,
} from '../types/database';

export const createRequestSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, 'Describe what you need (at least 3 characters).')
      .max(100, 'Title must be 100 characters or less.'),
    category: z.enum(LISTING_CATEGORIES),
    notes: z
      .string()
      .trim()
      .max(500, 'Notes must be 500 characters or less.')
      .default(''),
    neededFrom: z.string().min(1, 'Select when you need the item.'),
    neededUntil: z.string().min(1, 'Select when you will return the item.'),
    zoneId: z.string().uuid('Select your campus zone.'),
    meetupPointId: z
      .string()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
  })
  .superRefine((val, ctx) => {
    const start = new Date(val.neededFrom).getTime();
    const end = new Date(val.neededUntil).getTime();
    if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['neededUntil'],
        message: 'Return time must be after pickup time.',
      });
    }

    const prohibited = findProhibitedItemMatch(val.title, val.notes);
    if (prohibited.matched) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['title'],
        message: `Prohibited item (${prohibited.category}: "${prohibited.keyword}"). Not allowed on PU Padosi.`,
      });
    }
  });

export type CreateRequestInput = z.infer<typeof createRequestSchema>;

export const createOfferSchema = z.object({
  message: z
    .string()
    .trim()
    .min(3, 'Add a short note (e.g., when/where you can hand over).')
    .max(400, 'Offer message must be 400 characters or less.'),
  listingId: z
    .string()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : null)),
  meetupPointId: z
    .string()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : null)),
});

export type CreateOfferInput = z.infer<typeof createOfferSchema>;

/**
 * Formats a datetime-local string (`YYYY-MM-DDTHH:mm`) for `<input type="datetime-local">`.
 */
export function toDateTimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export function buildPresetWindow(
  preset: 'next_4h' | 'tomorrow_morning' | 'next_3_days',
  now: Date = new Date(),
): { from: string; until: string } {
  const start = new Date(now);
  const end = new Date(now);

  if (preset === 'next_4h') {
    start.setMinutes(start.getMinutes() + 30, 0, 0);
    end.setTime(start.getTime() + 4 * 60 * 60 * 1000);
  } else if (preset === 'tomorrow_morning') {
    start.setDate(start.getDate() + 1);
    start.setHours(10, 0, 0, 0);
    end.setDate(end.getDate() + 1);
    end.setHours(14, 0, 0, 0);
  } else {
    start.setMinutes(start.getMinutes() + 60, 0, 0);
    end.setTime(start.getTime() + 72 * 60 * 60 * 1000);
  }

  return {
    from: toDateTimeLocalValue(start),
    until: toDateTimeLocalValue(end),
  };
}

export function formatRequestTimeWindow(fromIso: string, untilIso: string): string {
  const start = new Date(fromIso);
  const end = new Date(untilIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 'Flexible';

  const dateFmt = new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
  });
  const timeFmt = new Intl.DateTimeFormat('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  const sameDay =
    start.getFullYear() === end.getFullYear() &&
    start.getMonth() === end.getMonth() &&
    start.getDate() === end.getDate();

  if (sameDay) {
    return `${dateFmt.format(start)}, ${timeFmt.format(start)} – ${timeFmt.format(end)}`;
  }
  return `${dateFmt.format(start)} ${timeFmt.format(start)} → ${dateFmt.format(end)} ${timeFmt.format(end)}`;
}

async function attachBorrowers(rows: BorrowRequest[]): Promise<BorrowRequestWithBorrower[]> {
  if (!supabase || rows.length === 0) return [];
  const borrowerIds = Array.from(new Set(rows.map((r) => r.borrower_id)));
  const { data: profiles } = await supabase
    .from('public_profiles')
    .select('*')
    .in('id', borrowerIds);

  const map = new Map<string, PublicProfile>();
  for (const p of (profiles ?? []) as PublicProfile[]) {
    map.set(p.id, p);
  }

  return rows.map((r) => ({
    ...r,
    borrower: map.get(r.borrower_id) ?? null,
  }));
}

export async function fetchBorrowRequests(): Promise<BorrowRequestWithBorrower[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('borrow_requests')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) throw new Error(error.message);
  return attachBorrowers((data ?? []) as BorrowRequest[]);
}

export async function fetchBorrowRequestById(
  id: string,
): Promise<BorrowRequestWithBorrower | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('borrow_requests')
    .select('*')
    .eq('id', id)
    .maybeSingle<BorrowRequest>();

  if (error) throw new Error(error.message);
  if (!data) return null;
  const hydrated = await attachBorrowers([data]);
  return hydrated[0] ?? null;
}

export async function createBorrowRequest(
  borrowerId: string,
  input: CreateRequestInput,
): Promise<BorrowRequest> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('borrow_requests')
    .insert({
      borrower_id: borrowerId,
      title: input.title,
      category: input.category,
      notes: input.notes,
      needed_from: new Date(input.neededFrom).toISOString(),
      needed_until: new Date(input.neededUntil).toISOString(),
      zone_id: input.zoneId,
      meetup_point_id: input.meetupPointId,
    })
    .select('*')
    .single<BorrowRequest>();

  if (error) throw new Error(error.message);
  return data;
}

export async function cancelBorrowRequest(requestId: string): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('borrow_requests')
    .update({ status: 'cancelled' })
    .eq('id', requestId);
  if (error) throw new Error(error.message);
}

export async function fetchOffersForRequest(
  requestId: string,
): Promise<RequestOfferWithLender[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('request_offers')
    .select('*')
    .eq('request_id', requestId)
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);
  const offers = (data ?? []) as RequestOffer[];
  if (offers.length === 0) return [];

  const lenderIds = Array.from(new Set(offers.map((o) => o.lender_id)));
  const listingIds = Array.from(
    new Set(offers.map((o) => o.listing_id).filter((id): id is string => Boolean(id))),
  );

  const [profilesRes, listingsRes] = await Promise.all([
    supabase.from('public_profiles').select('*').in('id', lenderIds),
    listingIds.length > 0
      ? supabase.from('listings').select('id, title').in('id', listingIds)
      : Promise.resolve({ data: [] }),
  ]);

  const lenderMap = new Map<string, PublicProfile>();
  for (const p of (profilesRes.data ?? []) as PublicProfile[]) {
    lenderMap.set(p.id, p);
  }

  const listingMap = new Map<string, string>();
  for (const l of (listingsRes.data ?? []) as Array<{ id: string; title: string }>) {
    listingMap.set(l.id, l.title);
  }

  return offers.map((offer) => ({
    ...offer,
    lender: lenderMap.get(offer.lender_id) ?? null,
    listingTitle: offer.listing_id ? listingMap.get(offer.listing_id) ?? null : null,
  }));
}

export async function createRequestOffer(
  requestId: string,
  lenderId: string,
  input: CreateOfferInput,
): Promise<RequestOffer> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('request_offers')
    .insert({
      request_id: requestId,
      lender_id: lenderId,
      listing_id: input.listingId,
      meetup_point_id: input.meetupPointId,
      message: input.message,
    })
    .select('*')
    .single<RequestOffer>();

  if (error) throw new Error(error.message);
  return data;
}

export async function withdrawRequestOffer(offerId: string): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('request_offers')
    .update({ status: 'withdrawn' })
    .eq('id', offerId);
  if (error) throw new Error(error.message);
}

export async function acceptRequestOffer(
  requestId: string,
  offerId: string,
): Promise<{ loanId: string | null }> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('accept_request_offer', {
    p_request_id: requestId,
    p_offer_id: offerId,
  });
  if (error) throw new Error(error.message);
  const payload = data as { loan_id?: string } | null;
  return { loanId: payload?.loan_id ?? null };
}

export function subscribeToRequestsRealtime(onChange: () => void): () => void {
  if (!supabase) return () => {};
  const channel = supabase
    .channel(`campus-requests-${crypto.randomUUID().slice(0, 8)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'borrow_requests' },
      () => onChange(),
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'request_offers' },
      () => onChange(),
    )
    .subscribe();

  return () => {
    void supabase?.removeChannel(channel);
  };
}
