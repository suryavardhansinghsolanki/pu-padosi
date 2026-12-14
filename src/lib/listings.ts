import { z } from 'zod';
import { requireSupabase, supabase } from './supabase';
import { findProhibitedItemMatch } from './prohibitedItems';
import {
  LISTING_CATEGORIES,
  LISTING_CONDITIONS,
  LISTING_MODES,
  type Listing,
  type ListingWithOwner,
  type PublicProfile,
} from '../types/database';

export const DURATION_PRESETS = [
  { label: '2 Hours', hours: 2 },
  { label: '6 Hours', hours: 6 },
  { label: '1 Day', hours: 24 },
  { label: '3 Days', hours: 72 },
  { label: '7 Days', hours: 168 },
  { label: '14 Days', hours: 336 },
] as const;

export function formatDurationHours(hours: number): string {
  if (hours < 24) {
    return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  }
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

export function isListingEffectivelyAvailable(
  listing: Pick<Listing, 'is_available' | 'available_until' | 'is_frozen_dispute'>,
  nowMs: number = Date.now(),
): boolean {
  if (!listing.is_available || listing.is_frozen_dispute) return false;
  if (!listing.available_until) return true;
  const untilMs = new Date(listing.available_until).getTime();
  return !Number.isNaN(untilMs) && untilMs > nowMs;
}

export function formatListingModeLabel(
  listing: Pick<Listing, 'listing_mode' | 'price_inr'>,
): string {
  switch (listing.listing_mode) {
    case 'give_free':
      return 'Free Giveaway';
    case 'lend_free':
      return 'Free Lend';
    case 'lend_paid':
      return `Rent ₹${listing.price_inr ?? 0}`;
    case 'sell':
      return `Buy ₹${listing.price_inr ?? 0}`;
    default:
      return 'Free Lend';
  }
}

export function formatListingDurationSummary(
  listing: Pick<Listing, 'is_lifetime' | 'available_until' | 'max_duration_hours'>,
): string {
  if (listing.is_lifetime) return 'Lifetime';
  if (listing.available_until) {
    const dt = new Date(listing.available_until);
    if (!Number.isNaN(dt.getTime())) {
      return `Until ${dt.toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })}`;
    }
  }
  return `Max ${formatDurationHours(listing.max_duration_hours ?? 24)}`;
}

export const createListingSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, 'Item title must be at least 3 characters.')
      .max(80, 'Item title must be 80 characters or less.'),
    category: z.enum(LISTING_CATEGORIES),
    condition: z.enum(LISTING_CONDITIONS),
    listingMode: z.enum(LISTING_MODES).default('lend_free'),
    priceInr: z
      .number({ invalid_type_error: 'Enter a valid price in Rupees (₹).' })
      .int('Price must be a whole number in Rupees.')
      .min(1, 'Price must be at least ₹1.')
      .max(100000, 'Price must be ₹1,00,000 or less.')
      .nullable()
      .default(null),
    estimatedValueInr: z
      .number({ invalid_type_error: 'Enter a valid estimated original value in Rupees (₹).' })
      .int('Estimated value must be a whole number in Rupees.')
      .min(1, 'Estimated value must be at least ₹1.')
      .max(100000, 'Estimated value must be ₹1,00,000 or less.')
      .nullable()
      .default(null),
    durationType: z.enum(['preset', 'custom_date', 'lifetime']).default('preset'),
    maxDurationHours: z.number().int().min(1).nullable().default(72),
    availableUntil: z.string().nullable().default(null),
    description: z
      .string()
      .trim()
      .min(10, 'Add at least 10 characters describing condition or accessories.')
      .max(600, 'Description must be 600 characters or less.'),
    accessories: z
      .array(z.string().trim().min(2).max(50))
      .max(12, 'You can list up to 12 accessories.')
      .default([]),
    minBorrowerTier: z.enum(['New', 'Regular', 'Trusted']).default('New'),
  })
  .superRefine((val, ctx) => {
    const match = findProhibitedItemMatch(val.title, val.description);
    if (match.matched) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['title'],
        message: `Prohibited item (${match.category}: "${match.keyword}"). Not allowed on PU Padosi.`,
      });
    }

    if (
      (val.listingMode === 'lend_paid' || val.listingMode === 'sell') &&
      (val.priceInr === null || val.priceInr <= 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['priceInr'],
        message:
          val.listingMode === 'sell'
            ? 'Enter a selling price in Rupees (₹).'
            : 'Enter a rental price in Rupees (₹).',
      });
    }

    if (
      (val.listingMode === 'lend_free' || val.listingMode === 'lend_paid') &&
      val.durationType === 'custom_date'
    ) {
      const ts = val.availableUntil ? new Date(val.availableUntil).getTime() : NaN;
      if (Number.isNaN(ts) || ts <= Date.now()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['availableUntil'],
          message: 'Select a future Available-Until date and time.',
        });
      }
    }
  });

/**
 * Deduplicates and normalizes optional accessory checklist entries.
 */
export function normalizeAccessories(rawItems: string[]): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of rawItems) {
    const trimmed = raw.trim();
    if (trimmed.length < 2 || trimmed.length > 50) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(trimmed);
    if (cleaned.length >= 12) break;
  }
  return cleaned;
}

export type CreateListingInput = z.infer<typeof createListingSchema>;

export async function resolveListingPhotoUrls(paths: string[]): Promise<string[]> {
  if (!supabase || paths.length === 0) return [];
  const { data, error } = await supabase.storage
    .from('listing-photos')
    .createSignedUrls(paths, 3600);

  if (error || !data) return [];
  return data.map((item) => item.signedUrl).filter((url): url is string => Boolean(url));
}

async function attachOwnersAndPhotos(
  rows: Listing[],
  options: { coverOnly?: boolean } = {},
): Promise<ListingWithOwner[]> {
  if (!supabase || rows.length === 0) return [];

  const ownerIds = Array.from(new Set(rows.map((r) => r.owner_id)));
  const { data: ownerRows } = await supabase
    .from('public_profiles')
    .select('*')
    .in('id', ownerIds);

  const ownerMap = new Map<string, PublicProfile>();
  for (const owner of (ownerRows ?? []) as PublicProfile[]) {
    ownerMap.set(owner.id, owner);
  }

  const allPaths = rows.flatMap((r) => {
    const paths = r.photo_paths ?? [];
    return options.coverOnly ? paths.slice(0, 1) : paths;
  });
  const signedMap = new Map<string, string>();
  if (allPaths.length > 0) {
    const { data: signedData } = await supabase.storage
      .from('listing-photos')
      .createSignedUrls(allPaths, 3600);
    for (const entry of signedData ?? []) {
      if (entry.path && entry.signedUrl) {
        signedMap.set(entry.path, entry.signedUrl);
      }
    }
  }

  return rows.map((row) => ({
    ...row,
    owner: ownerMap.get(row.owner_id) ?? null,
    photoUrls: (row.photo_paths ?? [])
      .map((path) => signedMap.get(path))
      .filter((u): u is string => Boolean(u)),
  }));
}

async function syncExpiredListingsQuietly(): Promise<void> {
  if (!supabase) return;
  try {
    await supabase.rpc('sync_expired_listings');
  } catch {
    // Migration 0008 may not be applied yet; client still enforces available_until
  }
}

export async function fetchListings(): Promise<ListingWithOwner[]> {
  if (!supabase) return [];
  await syncExpiredListingsQuietly();
  const { data, error } = await supabase
    .from('listings')
    .select('*')
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) throw new Error(error.message);
  return attachOwnersAndPhotos((data ?? []) as Listing[], { coverOnly: true });
}

export async function fetchListingById(id: string): Promise<ListingWithOwner | null> {
  if (!supabase) return null;
  await syncExpiredListingsQuietly();
  const { data, error } = await supabase
    .from('listings')
    .select('*')
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle<Listing>();

  if (error) throw new Error(error.message);
  if (!data) return null;
  const hydrated = await attachOwnersAndPhotos([data]);
  return hydrated[0] ?? null;
}

export async function fetchMyListings(ownerId: string): Promise<ListingWithOwner[]> {
  if (!supabase) return [];
  await syncExpiredListingsQuietly();
  const { data, error } = await supabase
    .from('listings')
    .select('*')
    .eq('owner_id', ownerId)
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);
  return attachOwnersAndPhotos((data ?? []) as Listing[], { coverOnly: true });
}

export async function createListing(
  ownerId: string,
  input: CreateListingInput,
  photos: File[],
): Promise<Listing> {
  const client = requireSupabase();
  const uploadedPaths: string[] = [];

  const isLifetime = input.listingMode === 'give_free' || input.listingMode === 'sell';
  const isPaid = input.listingMode === 'lend_paid' || input.listingMode === 'sell';
  const availableUntilIso =
    !isLifetime && input.durationType === 'custom_date' && input.availableUntil
      ? new Date(input.availableUntil).toISOString()
      : null;

  const computedHours = isLifetime
    ? null
    : availableUntilIso
      ? Math.max(
          1,
          Math.ceil((new Date(availableUntilIso).getTime() - Date.now()) / (60 * 60 * 1000)),
        )
      : input.maxDurationHours ?? 72;

  try {
    for (let i = 0; i < photos.length; i++) {
      const file = photos[i];
      if (!file) continue;
      const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
      const storagePath = `${ownerId}/${Date.now()}-${i}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
      const { error: uploadError } = await client.storage
        .from('listing-photos')
        .upload(storagePath, file, {
          contentType: file.type,
          upsert: false,
        });
      if (uploadError) throw new Error(uploadError.message);
      uploadedPaths.push(storagePath);
    }

    const { data, error } = await client
      .from('listings')
      .insert({
        owner_id: ownerId,
        title: input.title,
        category: input.category,
        description: input.description,
        condition: input.condition,
        listing_mode: input.listingMode,
        price_inr: isPaid ? input.priceInr : null,
        estimated_value_inr: input.estimatedValueInr,
        is_lifetime: isLifetime,
        available_until: availableUntilIso,
        photo_paths: uploadedPaths,
        accessories: normalizeAccessories(input.accessories ?? []),
        min_borrower_tier: input.minBorrowerTier ?? 'New',
        max_duration_hours: computedHours,
      })
      .select('*')
      .single<Listing>();

    if (error) throw new Error(error.message);
    return data;
  } catch (err) {
    // Clean up orphaned uploaded photos if DB insert failed
    if (uploadedPaths.length > 0) {
      await client.storage.from('listing-photos').remove(uploadedPaths);
    }
    throw err;
  }
}

export async function toggleListingAvailability(
  listingId: string,
  nextAvailable: boolean,
): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('listings')
    .update({ is_available: nextAvailable })
    .eq('id', listingId);
  if (error) throw new Error(error.message);
}

export async function softDeleteListing(listingId: string): Promise<void> {
  const client = requireSupabase();
  const { data: existing } = await client
    .from('listings')
    .select('photo_paths')
    .eq('id', listingId)
    .maybeSingle<{ photo_paths: string[] | null }>();

  const { error } = await client
    .from('listings')
    .update({ deleted_at: new Date().toISOString(), is_available: false })
    .eq('id', listingId);
  if (error) throw new Error(error.message);

  const paths = existing?.photo_paths ?? [];
  if (paths.length > 0) {
    await client.storage.from('listing-photos').remove(paths);
  }
}

export async function fetchMyWishlistIds(userId: string): Promise<Set<string>> {
  if (!supabase) return new Set();
  const { data, error } = await supabase
    .from('wishlists')
    .select('listing_id')
    .eq('user_id', userId);
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map((row: { listing_id: string }) => row.listing_id));
}

export async function toggleWishlistItem(
  userId: string,
  listingId: string,
  currentlySaved: boolean,
): Promise<boolean> {
  const client = requireSupabase();
  if (currentlySaved) {
    const { error } = await client
      .from('wishlists')
      .delete()
      .eq('user_id', userId)
      .eq('listing_id', listingId);
    if (error) throw new Error(error.message);
    return false;
  }
  const { error } = await client
    .from('wishlists')
    .insert({ user_id: userId, listing_id: listingId });
  if (error) throw new Error(error.message);
  return true;
}
