import { Link } from 'react-router-dom';
import { Bookmark, Clock, MapPin, Package } from 'lucide-react';
import {
  formatListingDurationSummary,
  formatListingModeLabel,
  isListingEffectivelyAvailable,
} from '../lib/listings';
import type { Department, ListingWithOwner, Zone } from '../types/database';

interface ListingCardProps {
  listing: ListingWithOwner;
  zonesById: Map<string, Zone>;
  departmentsById: Map<string, Department>;
  isWishlisted: boolean;
  onToggleWishlist?: (listingId: string, currentlySaved: boolean) => void;
}

export function ListingCard({
  listing,
  zonesById,
  departmentsById,
  isWishlisted,
  onToggleWishlist,
}: ListingCardProps) {
  const ownerZone = listing.owner?.zone_id ? zonesById.get(listing.owner.zone_id)?.name : null;
  const ownerDept = listing.owner?.department_id
    ? departmentsById.get(listing.owner.department_id)?.program
    : null;
  const coverUrl = listing.photoUrls[0];
  const effectivelyAvailable = isListingEffectivelyAvailable(listing);
  const modeLabel = formatListingModeLabel(listing);
  const durationLabel = formatListingDurationSummary(listing);

  return (
    <article className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card transition hover:border-pu-navy/35">
      <Link to={`/item/${listing.id}`} className="relative block aspect-[16/10] bg-pu-navy-soft">
        {coverUrl ? (
          <img
            src={coverUrl}
            alt={listing.title}
            width={640}
            height={400}
            decoding="async"
            className="h-full w-full object-cover"
            loading="lazy"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-pu-navy/50">
            <Package className="h-8 w-8" />
            <span className="text-[11px] font-medium">{listing.category}</span>
          </div>
        )}

        <span
          className={`absolute left-3 top-3 rounded-full px-2.5 py-0.5 text-[11px] font-bold shadow-sm ${
            effectivelyAvailable
              ? 'bg-green-100 text-green-800'
              : 'bg-slate-200 text-slate-700'
          }`}
        >
          {effectivelyAvailable ? 'Available' : 'Unavailable'}
        </span>

        <span className="absolute right-3 top-3 rounded-full bg-pu-navy/90 px-2.5 py-0.5 text-[11px] font-bold text-pu-gold-bright shadow-sm">
          {modeLabel}
        </span>
      </Link>

      <div className="flex flex-1 flex-col justify-between p-4">
        <div>
          <div className="flex items-start justify-between gap-2">
            <Link
              to={`/item/${listing.id}`}
              className="line-clamp-1 text-sm font-bold text-slate-900 hover:text-pu-navy"
            >
              {listing.title}
            </Link>

            {onToggleWishlist && (
              <button
                type="button"
                onClick={() => onToggleWishlist(listing.id, isWishlisted)}
                aria-label={isWishlisted ? 'Remove from wishlist' : 'Save to wishlist'}
                className={`shrink-0 rounded-lg p-1.5 transition ${
                  isWishlisted
                    ? 'bg-pu-gold-soft text-amber-700'
                    : 'text-slate-400 hover:bg-slate-100 hover:text-pu-navy'
                }`}
              >
                <Bookmark className={`h-4 w-4 ${isWishlisted ? 'fill-current' : ''}`} />
              </button>
            )}
          </div>

          <p className="mt-1 text-xs font-medium text-pu-navy">
            {listing.category} • {listing.condition}
          </p>

          <p className="mt-1.5 line-clamp-2 text-xs text-slate-600">{listing.description}</p>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1 truncate">
            <MapPin className="h-3 w-3 shrink-0 text-pu-navy" />
            {ownerZone ?? 'PU Campus'}
            {ownerDept ? ` • ${ownerDept}` : ''}
          </span>
          <span className="inline-flex items-center gap-1 font-medium text-slate-600">
            <Clock className="h-3 w-3 text-pu-navy" />
            {durationLabel}
          </span>
        </div>
      </div>
    </article>
  );
}
