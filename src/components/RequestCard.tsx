import { Link } from 'react-router-dom';
import { CalendarClock, HandHelping, MapPin, Sparkles } from 'lucide-react';
import { formatRequestTimeWindow } from '../lib/requests';
import type { BorrowRequestWithBorrower, MeetupPoint, Zone } from '../types/database';

interface RequestCardProps {
  request: BorrowRequestWithBorrower;
  zonesById: Map<string, Zone>;
  meetupPointsById: Map<string, MeetupPoint>;
  currentUserId?: string;
}

const STATUS_BADGE: Record<string, string> = {
  open: 'bg-green-100 text-green-800',
  accepted: 'bg-pu-navy-soft text-pu-navy',
  fulfilled: 'bg-blue-100 text-blue-800',
  cancelled: 'bg-slate-200 text-slate-600',
};

export function RequestCard({
  request,
  zonesById,
  meetupPointsById,
  currentUserId,
}: RequestCardProps) {
  const zoneName = zonesById.get(request.zone_id)?.name ?? 'Campus Zone';
  const meetupName = request.meetup_point_id
    ? meetupPointsById.get(request.meetup_point_id)?.name
    : null;
  const isMine = currentUserId === request.borrower_id;

  return (
    <Link
      to={`/requests/${request.id}`}
      className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-card transition hover:border-pu-navy/40"
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <span className="rounded-full bg-pu-navy-soft px-2.5 py-0.5 text-[11px] font-semibold text-pu-navy">
            {request.category}
          </span>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize ${
              STATUS_BADGE[request.status] ?? 'bg-slate-100 text-slate-700'
            }`}
          >
            {request.status}
          </span>
        </div>

        <h3 className="mt-2.5 line-clamp-2 text-sm font-bold text-slate-900">{request.title}</h3>

        {request.notes && (
          <p className="mt-1 line-clamp-2 text-xs text-slate-600">{request.notes}</p>
        )}

        <div className="mt-3 space-y-1 text-[11px] text-slate-600">
          <p className="flex items-center gap-1.5">
            <CalendarClock className="h-3.5 w-3.5 shrink-0 text-pu-navy" />
            <span>{formatRequestTimeWindow(request.needed_from, request.needed_until)}</span>
          </p>
          <p className="flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-pu-navy" />
            <span>
              {zoneName}
              {meetupName ? ` • Meetup: ${meetupName}` : ''}
            </span>
          </p>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px]">
        <div className="flex items-center gap-1.5 text-slate-600">
          <span className="font-semibold text-slate-800">
            {isMine ? 'You' : request.borrower?.display_name ?? 'Campus Padosi'}
          </span>
          <span>•</span>
          <span className="inline-flex items-center gap-0.5 font-semibold text-amber-700">
            <Sparkles className="h-3 w-3" />
            {request.borrower?.karma_balance ?? 50}
          </span>
        </div>

        <span className="inline-flex items-center gap-1 font-bold text-pu-navy">
          <HandHelping className="h-3.5 w-3.5" />
          {isMine ? 'Manage' : request.status === 'open' ? 'Offer Help' : 'View'}
        </span>
      </div>
    </Link>
  );
}
