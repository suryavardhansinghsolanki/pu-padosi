export type UserRole = 'student' | 'admin';

export const YEAR_LABELS = [
  '1st Year',
  '2nd Year',
  '3rd Year',
  '4th Year',
  'PG / PhD',
] as const;

export type YearLabel = (typeof YEAR_LABELS)[number];

export const LISTING_CATEGORIES = [
  'Books & Notes',
  'Electronics',
  'Stationery',
  'Lab Equipment',
  'Sports',
  'Hostel Essentials',
  'Other',
] as const;

export type ListingCategory = (typeof LISTING_CATEGORIES)[number];

export const LISTING_CONDITIONS = ['Like New', 'Good', 'Fair'] as const;

export type ListingCondition = (typeof LISTING_CONDITIONS)[number];

export const LISTING_MODES = ['give_free', 'lend_free', 'lend_paid', 'sell'] as const;

export type ListingMode = (typeof LISTING_MODES)[number];

export interface Zone {
  id: string;
  name: string;
  slug: string;
  sort_order: number;
  is_active: boolean;
}

export interface Department {
  id: string;
  faculty: string;
  program: string;
  label: string;
  sort_order: number;
  is_active: boolean;
}

export interface MeetupPoint {
  id: string;
  name: string;
  description: string;
  sort_order: number;
  is_active: boolean;
}

export interface Profile {
  id: string;
  email: string;
  display_name: string | null;
  role: UserRole;
  year_label: YearLabel | null;
  admission_year: number | null;
  zone_id: string | null;
  department_id: string | null;
  room_number: string | null;
  is_adult_confirmed: boolean;
  terms_accepted_at: string | null;
  onboarding_completed: boolean;
  avatar_path?: string | null;
  is_suspended: boolean;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PublicProfile {
  id: string;
  display_name: string | null;
  year_label: YearLabel | null;
  department_id: string | null;
  zone_id: string | null;
  onboarding_completed: boolean;
  avatar_path?: string | null;
  created_at: string;
  karma_balance: number;
}

export type TrustTier = 'New' | 'Regular' | 'Trusted';

export interface PublicTrustStats {
  user_id: string;
  completed_loans: number;
  on_time_returns: number;
  on_time_pct: number;
  current_streak: number;
  trust_tier: TrustTier;
}

export interface Listing {
  id: string;
  owner_id: string;
  title: string;
  category: ListingCategory;
  description: string;
  condition: ListingCondition;
  listing_mode: ListingMode;
  price_inr: number | null;
  estimated_value_inr: number | null;
  is_lifetime: boolean;
  available_until: string | null;
  photo_paths: string[];
  accessories?: string[];
  max_duration_hours: number | null;
  is_available: boolean;
  is_frozen_dispute?: boolean;
  min_borrower_tier?: TrustTier;
  is_hidden: boolean;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ListingWithOwner extends Listing {
  owner: PublicProfile | null;
  photoUrls: string[];
}

export type RequestStatus = 'open' | 'accepted' | 'fulfilled' | 'cancelled';
export type OfferStatus = 'pending' | 'accepted' | 'declined' | 'withdrawn';

export interface BorrowRequest {
  id: string;
  borrower_id: string;
  title: string;
  category: ListingCategory;
  notes: string;
  needed_from: string;
  needed_until: string;
  zone_id: string;
  meetup_point_id: string | null;
  status: RequestStatus;
  accepted_offer_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface BorrowRequestWithBorrower extends BorrowRequest {
  borrower: PublicProfile | null;
}

export interface RequestOffer {
  id: string;
  request_id: string;
  lender_id: string;
  listing_id: string | null;
  message: string;
  meetup_point_id: string | null;
  status: OfferStatus;
  created_at: string;
  updated_at: string;
}

export interface RequestOfferWithLender extends RequestOffer {
  lender: PublicProfile | null;
  listingTitle: string | null;
}

export const LOAN_STATUSES = [
  'requested',
  'accepted',
  'handed_over',
  'returned',
  'rejected',
  'cancelled',
  'overdue',
  'disputed',
] as const;

export type LoanStatus = (typeof LOAN_STATUSES)[number];
export type HandoverPhase = 'pickup' | 'return';

export type StakeStatus = 'none' | 'held' | 'released' | 'forfeited';

export interface Loan {
  id: string;
  listing_id: string | null;
  request_id: string | null;
  lender_id: string;
  borrower_id: string;
  item_title: string;
  estimated_value_inr: number | null;
  stake_karma?: number;
  stake_status?: StakeStatus;
  stake_settled_at?: string | null;
  accessories_snapshot?: string[];
  meetup_point_id: string | null;
  borrower_note: string;
  status: LoanStatus;
  due_at: string;
  accepted_at: string | null;
  handed_over_at: string | null;
  returned_at: string | null;
  cancelled_by?: string | null;
  cancelled_at?: string | null;
  cancellation_reason?: string | null;
  dispute_reason: string | null;
  dispute_fault_user_id?: string | null;
  is_item_permanently_lost?: boolean;
  last_nudged_at?: string | null;
  extension_count?: number;
  admin_flagged_overdue_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface LoanWithParties extends Loan {
  lender: PublicProfile | null;
  borrower: PublicProfile | null;
}

export type HandoverMethod = 'qr' | 'lender_attested';
export type HandoverConfirmedBy = 'qr' | 'borrower_tap' | 'auto_cron';

export interface HandoverRecord {
  id: string;
  loan_id: string;
  phase: HandoverPhase;
  method?: HandoverMethod;
  lender_photo_path: string | null;
  lender_photo_at: string | null;
  borrower_photo_path: string | null;
  borrower_photo_at: string | null;
  attested_at?: string | null;
  confirm_deadline?: string | null;
  confirmed_at: string | null;
  confirmed_by?: HandoverConfirmedBy | null;
  lender_checklist?: string[];
  borrower_checklist?: string[];
  lender_photo_angles?: string[];
  borrower_photo_angles?: string[];
  lenderPhotoUrl?: string | null;
  borrowerPhotoUrl?: string | null;
}

export interface LoanCheckinRecord {
  id: string;
  loan_id: string;
  phase: HandoverPhase;
  user_id: string;
  meetup_point_id: string | null;
  checked_in_at: string;
}

export type ExtensionStatus = 'pending' | 'approved' | 'declined';

export interface LoanExtensionRecord {
  id: string;
  loan_id: string;
  requested_by: string;
  requested_hours: number;
  previous_due_at: string;
  requested_due_at: string;
  reason: string;
  status: ExtensionStatus;
  responded_by: string | null;
  responded_at: string | null;
  created_at: string;
}

export type DisputeCategory =
  | 'damage'
  | 'loss'
  | 'missing_accessory'
  | 'not_received'
  | 'not_as_described'
  | 'asked_for_money'
  | 'other';

export type DisputeStatus =
  | 'open'
  | 'awaiting_admin'
  | 'decided'
  | 'appealed'
  | 'appeal_decided';

export type DisputeOutcome =
  | 'no_fault'
  | 'warning'
  | 'karma_penalty'
  | 'temp_suspension'
  | 'ban';

export type DisputeFaultParty = 'none' | 'borrower' | 'lender';

export interface LoanDisputeRecord {
  id: string;
  loan_id: string;
  opened_by: string;
  against_user_id: string;
  category: DisputeCategory;
  description: string;
  opener_photo_paths: string[];
  openerPhotoUrls?: string[];
  response_deadline: string;
  responded_by: string | null;
  response_text: string | null;
  respondent_photo_paths: string[];
  respondentPhotoUrls?: string[];
  responded_at: string | null;
  sla_deadline: string;
  status: DisputeStatus;
  outcome: DisputeOutcome | null;
  fault_party: DisputeFaultParty | null;
  suspension_days: number | null;
  is_frivolous: boolean;
  decision_reason: string | null;
  decided_by: string | null;
  decided_at: string | null;
  appeal_count: number;
  appealed_by: string | null;
  appeal_reason: string | null;
  appealed_at: string | null;
  appeal_outcome: DisputeOutcome | null;
  appeal_fault_party: DisputeFaultParty | null;
  appeal_suspension_days: number | null;
  appeal_is_frivolous: boolean;
  appeal_decision_reason: string | null;
  appeal_decided_by: string | null;
  appeal_decided_at: string | null;
  evidence_purge_after: string | null;
  evidence_purged_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface UserDisputeStats {
  user_id: string;
  total_loans: number;
  disputes_opened: number;
  disputes_against: number;
  frivolous_count: number;
  fault_count: number;
  dispute_rate_pct: number;
}

export interface HandoverQrPayload {
  v: 1;
  loan_id: string;
  phase: HandoverPhase;
  nonce: string;
  exp: number;
  sig: string;
  expires_at: string;
}

export interface AppNotification {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body: string;
  ref_type: string | null;
  ref_id: string | null;
  read_at: string | null;
  created_at: string;
}

export type BadgeCode = 'first_lend' | 'trusted_lender' | 'top_contributor';

export type KarmaEntryType = 'award_penalty' | 'hold' | 'release' | 'forfeit';

export interface KarmaLedgerEntry {
  id: string;
  user_id: string;
  delta: number;
  entry_type?: KarmaEntryType;
  hold_group_id?: string | null;
  reason_code: string;
  description: string;
  ref_type: string | null;
  ref_id: string | null;
  created_at: string;
}

export interface TrustSummary {
  karma_balance: number;
  available_karma?: number;
  held_karma?: number;
  total_karma?: number;
  karma_30d: number;
  loans_given: number;
  loans_taken: number;
  lend_borrow_balance: number;
  active_listings_count: number;
  on_time_streak: number;
  active_sanctions_count?: number;
  badges: BadgeCode[];
}

export type PolicyValueType = 'integer' | 'boolean' | 'json';

export interface PolicyConfigItem {
  key: string;
  value_json: number | boolean | Record<string, unknown>;
  value_type: PolicyValueType;
  description: string;
  min_int: number | null;
  max_int: number | null;
  updated_by: string | null;
  updated_at: string;
}

export type LoanEventActorRole = 'lender' | 'borrower' | 'admin' | 'system';

export interface LoanEventRecord {
  id: string;
  loan_id: string;
  actor_id: string | null;
  actor_role: LoanEventActorRole;
  event_type: string;
  from_status: string | null;
  to_status: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export type SanctionType =
  | 'warning'
  | 'karma_penalty'
  | 'borrow_lock'
  | 'temp_suspension'
  | 'ban';

export interface SanctionRecord {
  id: string;
  user_id: string;
  sanction_type: SanctionType;
  reason: string;
  source_type: 'system' | 'admin';
  issued_by: string | null;
  loan_id: string | null;
  dispute_id: string | null;
  starts_at: string;
  ends_at: string | null;
  lifted_at: string | null;
  lifted_by: string | null;
  lift_reason: string | null;
  is_appealable: boolean;
  created_at: string;
}

export interface BorrowEligibility {
  allowed: boolean;
  reasons: string[];
  blocking_sanction: SanctionRecord | null;
  overdue_count: number;
  active_borrows: number;
  max_active_borrows: number;
  completed_returns: number;
  new_user_loans_required: number;
  is_full_access: boolean;
  max_allowed_value_inr: number | null;
  available_karma: number;
  held_karma: number;
}

export interface AdminAuditLogRecord {
  id: string;
  admin_id: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export interface LeaderboardEntry {
  user_id: string;
  display_name: string | null;
  year_label: YearLabel | null;
  zone_id: string | null;
  department_id: string | null;
  karma_balance: number;
  karma_30d: number;
  loans_given: number;
  loans_taken: number;
  on_time_streak: number;
  badges: BadgeCode[];
  is_top_contributor: boolean;
}

export interface LoanMessage {
  id: string;
  loan_id: string;
  sender_id: string;
  body_masked: string;
  created_at: string;
}

export type ReportTargetType = 'user' | 'listing' | 'loan';
export type ReportStatus = 'open' | 'resolved' | 'dismissed';

export interface SafetyReport {
  id: string;
  reporter_id: string;
  target_type: ReportTargetType;
  target_id: string;
  reason: string;
  details: string;
  status: ReportStatus;
  admin_note: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
}
