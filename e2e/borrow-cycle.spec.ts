import { expect, test, type BrowserContext, type Route } from '@playwright/test';

// 1x1 transparent PNG for condition photo upload tests
const TINY_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

interface MockUser {
  id: string;
  email: string;
  display_name: string | null;
  role: 'student' | 'admin';
  year_label: string | null;
  admission_year: number | null;
  zone_id: string | null;
  department_id: string | null;
  room_number: string | null;
  onboarding_completed: boolean;
  is_suspended: boolean;
  karma: number;
}

function createMockSupabaseWorld() {
  const zones = [
    { id: '11111111-1111-4111-8111-111111111111', name: 'Boys Hostel H-1', slug: 'boys-hostel-h1', sort_order: 1, is_active: true },
  ];
  const departments = [
    { id: '22222222-2222-4222-8222-222222222222', faculty: 'Faculty of CSE', program: 'B.Tech', label: 'Faculty of CSE — B.Tech', sort_order: 1, is_active: true },
  ];
  const meetupPoints = [
    { id: '33333333-3333-4333-8333-333333333333', name: 'Central Library', description: 'Main library entrance', sort_order: 1, is_active: true },
  ];

  const users = new Map<string, MockUser>();
  const listings: Array<Record<string, unknown>> = [];
  const borrowRequests: Array<Record<string, unknown>> = [];
  const loans: Array<Record<string, unknown>> = [];
  const handovers: Array<Record<string, unknown>> = [];
  const checkins: Array<Record<string, unknown>> = [];
  const loanExtensions: Array<Record<string, unknown>> = [];
  const loanDisputes: Array<Record<string, unknown>> = [];
  const adminAuditLogs: Array<Record<string, unknown>> = [];
  const sanctions: Array<Record<string, unknown>> = [];
  const events: Array<Record<string, unknown>> = [];
  const tokens = new Map<string, { loanId: string; phase: string; exp: number; used: boolean }>();
  const messages: Array<Record<string, unknown>> = [];
  const notifications: Array<Record<string, unknown>> = [];

  const setCheckinsElapsedMinutes = (mins: number) => {
    const pastIso = new Date(Date.now() - mins * 60_000).toISOString();
    for (const c of checkins) {
      c.checked_in_at = pastIso;
    }
  };

  const setLoanPastDueHours = (hoursPastDue: number) => {
    const pastIso = new Date(Date.now() - hoursPastDue * 3_600_000).toISOString();
    for (const l of loans) {
      if (l.status === 'handed_over' || l.status === 'overdue') {
        l.due_at = pastIso;
      }
    }
  };

  const computeCanBorrow = (uid: string) => {
    const overdueCount = loans.filter((l) => l.borrower_id === uid && l.status === 'overdue').length;
    const activeBorrows = loans.filter(
      (l) =>
        l.borrower_id === uid &&
        ['accepted', 'handed_over', 'overdue', 'disputed'].includes(String(l.status)),
    ).length;
    const completedReturns = loans.filter(
      (l) => l.borrower_id === uid && l.status === 'returned',
    ).length;
    const activeSanction =
      sanctions.find((s) => s.user_id === uid && s.lifted_at == null) ?? null;

    const reasons: string[] = [];
    if (overdueCount > 0) {
      reasons.push(
        `Borrowing is locked while you have ${overdueCount} overdue loan(s). Return the overdue item first to unlock borrowing.`,
      );
    } else if (activeSanction) {
      reasons.push(String(activeSanction.reason));
    } else if (activeBorrows >= 2) {
      reasons.push(
        `Active borrow cap reached (${activeBorrows}/2 active loans). Complete a return before borrowing another item.`,
      );
    }

    const u = users.get(uid);
    return {
      allowed: overdueCount === 0 && !activeSanction && activeBorrows < 2,
      reasons,
      blocking_sanction: activeSanction,
      overdue_count: overdueCount,
      active_borrows: activeBorrows,
      max_active_borrows: 2,
      completed_returns: completedReturns,
      new_user_loans_required: 2,
      is_full_access: completedReturns >= 2,
      max_allowed_value_inr: completedReturns >= 2 ? null : 500,
      available_karma: u?.karma ?? 50,
      held_karma: 0,
    };
  };

  const getOrCreateUser = (email: string): MockUser => {
    const clean = email.trim().toLowerCase();
    for (const u of users.values()) {
      if (u.email === clean) return u;
    }
    const isAdmin1 = clean.includes('admin1');
    const isAdmin2 = clean.includes('admin2');
    const id = isAdmin1
      ? 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
      : isAdmin2
        ? 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
        : clean.includes('lender')
          ? 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
          : 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const created: MockUser = {
      id,
      email: clean,
      display_name: isAdmin1 ? 'Admin One' : isAdmin2 ? 'Admin Two' : null,
      role: isAdmin1 || isAdmin2 ? 'admin' : 'student',
      year_label: isAdmin1 || isAdmin2 ? '4th Year' : null,
      admission_year: isAdmin1 || isAdmin2 ? 2023 : null,
      zone_id: isAdmin1 || isAdmin2 ? zones[0]!.id : null,
      department_id: isAdmin1 || isAdmin2 ? departments[0]!.id : null,
      room_number: null,
      onboarding_completed: isAdmin1 || isAdmin2,
      is_suspended: false,
      karma: isAdmin1 || isAdmin2 ? 50 : 0,
    };
    users.set(id, created);
    return created;
  };

  const makeJwtForUser = (user: MockUser) => {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({ sub: user.id, email: user.email, role: 'authenticated', exp: 2000000000 }),
    ).toString('base64url');
    return `${header}.${payload}.mock_sig`;
  };

  const attachMockRoutes = async (context: BrowserContext) => {
    await context.route('https://*.supabase.co/**', async (route: Route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      const method = req.method();
      const authHeader = req.headers()['authorization'] ?? '';
      let activeUser: MockUser | null = null;
      if (authHeader.startsWith('Bearer ')) {
        const token = authHeader.slice(7);
        const parts = token.split('.');
        if (parts[1]) {
          try {
            const decoded = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
            activeUser = users.get(decoded.sub) ?? null;
          } catch {
            // ignore
          }
        }
      }

      const json = (body: unknown, status = 200) =>
        route.fulfill({
          status,
          contentType: 'application/json',
          body: JSON.stringify(body),
        });

      // Auth endpoints
      if (path === '/auth/v1/otp' && method === 'POST') {
        const body = JSON.parse(req.postData() ?? '{}');
        getOrCreateUser(body.email);
        return json({});
      }
      if (path === '/auth/v1/verify' && method === 'POST') {
        const body = JSON.parse(req.postData() ?? '{}');
        const user = getOrCreateUser(body.email);
        const accessToken = makeJwtForUser(user);
        return json({
          access_token: accessToken,
          token_type: 'bearer',
          expires_in: 3600,
          refresh_token: `refresh-${user.id}`,
          user: { id: user.id, email: user.email, aud: 'authenticated', role: 'authenticated' },
        });
      }
      if (path === '/auth/v1/logout') {
        return json({});
      }

      // Storage endpoints
      if (path.startsWith('/storage/v1/object/sign/')) {
        const body = JSON.parse(req.postData() ?? '{}');
        const paths: string[] = body.paths ?? [];
        return json(
          paths.map((p) => ({
            path: p,
            signedURL: `/assets/pu-logo.jpg`,
            signedUrl: `https://e2e-mock.supabase.co/storage/v1/object/public/${p}`,
          })),
        );
      }
      if (path.startsWith('/storage/v1/object/')) {
        return json({ Key: path });
      }

      // REST Tables
      if (path === '/rest/v1/zones') return json(zones);
      if (path === '/rest/v1/departments') return json(departments);
      if (path === '/rest/v1/meetup_points') return json(meetupPoints);

      if (path === '/rest/v1/profiles') {
        const accept = req.headers()['accept'] ?? '';
        const row = activeUser
          ? {
              ...activeUser,
              terms_accepted_at: activeUser.onboarding_completed ? '2026-12-11T10:00:00Z' : null,
              is_adult_confirmed: activeUser.onboarding_completed,
              deleted_at: null,
              created_at: '2026-12-11T10:00:00Z',
              updated_at: '2026-12-11T10:00:00Z',
            }
          : null;
        if (accept.includes('vnd.pgrst.object+json')) {
          return json(row);
        }
        return json(row ? [row] : []);
      }

      if (path === '/rest/v1/public_profiles') {
        return json(
          Array.from(users.values()).map((u) => ({
            id: u.id,
            display_name: u.display_name,
            year_label: u.year_label,
            department_id: u.department_id,
            zone_id: u.zone_id,
            onboarding_completed: u.onboarding_completed,
            avatar_path: null,
            created_at: '2026-12-11T10:00:00Z',
            karma_balance: u.karma,
          })),
        );
      }

      if (path === '/rest/v1/listings') {
        if (method === 'POST') {
          const body = JSON.parse(req.postData() ?? '{}');
          const created = {
            id: `44444444-4444-4444-8444-${String(listings.length + 1).padStart(12, '0')}`,
            owner_id: body.owner_id,
            title: body.title,
            category: body.category,
            description: body.description,
            condition: body.condition,
            listing_mode: body.listing_mode ?? 'lend_free',
            price_inr: body.price_inr ?? null,
            estimated_value_inr: body.estimated_value_inr ?? null,
            is_lifetime: Boolean(body.is_lifetime),
            available_until: body.available_until ?? null,
            photo_paths: body.photo_paths ?? [],
            accessories: body.accessories ?? [],
            max_duration_hours: body.max_duration_hours ?? null,
            is_available: true,
            is_frozen_dispute: false,
            is_hidden: false,
            deleted_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          listings.push(created);
          const owner = users.get(body.owner_id);
          if (owner) owner.karma += 25;
          return json(created, 201);
        }
        const idFilter = url.searchParams.get('id')?.replace('eq.', '');
        const rows = idFilter ? listings.filter((l) => l.id === idFilter) : listings;
        const accept = req.headers()['accept'] ?? '';
        if (accept.includes('vnd.pgrst.object+json')) return json(rows[0] ?? null);
        return json(rows);
      }

      if (path === '/rest/v1/wishlists') return json([]);
      if (path === '/rest/v1/blocks') return json([]);
      if (path === '/rest/v1/borrow_requests') return json(borrowRequests);
      if (path === '/rest/v1/notifications') return json(notifications);

      if (path === '/rest/v1/loans') {
        const idFilter = url.searchParams.get('id')?.replace('eq.', '');
        const statusFilter = url.searchParams.get('status')?.replace('eq.', '');
        const flaggedFilter = url.searchParams.get('admin_flagged_overdue_at');
        let rows = idFilter ? loans.filter((l) => l.id === idFilter) : [...loans];
        if (statusFilter) {
          rows = rows.filter((l) => l.status === statusFilter);
        }
        if (flaggedFilter === 'not.is.null') {
          rows = rows.filter((l) => l.admin_flagged_overdue_at != null);
        }
        const accept = req.headers()['accept'] ?? '';
        if (accept.includes('vnd.pgrst.object+json')) return json(rows[0] ?? null);
        return json(rows);
      }

      if (path === '/rest/v1/handovers') {
        const loanFilter = url.searchParams.get('loan_id')?.replace('eq.', '');
        return json(loanFilter ? handovers.filter((h) => h.loan_id === loanFilter) : handovers);
      }

      if (path === '/rest/v1/loan_checkins') {
        const loanFilter = url.searchParams.get('loan_id')?.replace('eq.', '');
        return json(loanFilter ? checkins.filter((c) => c.loan_id === loanFilter) : checkins);
      }

      if (path === '/rest/v1/loan_events') {
        const loanFilter = url.searchParams.get('loan_id')?.replace('eq.', '');
        return json(loanFilter ? events.filter((e) => e.loan_id === loanFilter) : events);
      }

      if (path === '/rest/v1/loan_extensions') {
        const loanFilter = url.searchParams.get('loan_id')?.replace('eq.', '');
        return json(
          loanFilter ? loanExtensions.filter((e) => e.loan_id === loanFilter) : loanExtensions,
        );
      }

      if (path === '/rest/v1/loan_disputes') {
        const loanFilter = url.searchParams.get('loan_id')?.replace('eq.', '');
        return json(
          loanFilter ? loanDisputes.filter((d) => d.loan_id === loanFilter) : loanDisputes,
        );
      }

      if (path === '/rest/v1/reports') return json([]);
      if (path === '/rest/v1/admin_audit_logs') return json(adminAuditLogs);

      if (path === '/rest/v1/policy_config') {
        const nowIso = new Date().toISOString();
        return json([
          {
            key: 'pickup_checkin_grace_minutes',
            value_json: 30,
            value_type: 'integer',
            description: 'Grace minutes',
            min_int: 5,
            max_int: 240,
            updated_by: null,
            updated_at: nowIso,
          },
          {
            key: 'nudge_cooldown_hours',
            value_json: 24,
            value_type: 'integer',
            description: 'Hours before lender can re-nudge',
            min_int: 1,
            max_int: 72,
            updated_by: null,
            updated_at: nowIso,
          },
          {
            key: 'max_extensions',
            value_json: 1,
            value_type: 'integer',
            description: 'Max extensions per loan',
            min_int: 0,
            max_int: 5,
            updated_by: null,
            updated_at: nowIso,
          },
          {
            key: 'max_extension_hours',
            value_json: 48,
            value_type: 'integer',
            description: 'Max extension hours',
            min_int: 1,
            max_int: 168,
            updated_by: null,
            updated_at: nowIso,
          },
          {
            key: 'max_active_borrows',
            value_json: 2,
            value_type: 'integer',
            description: 'Max concurrent borrows',
            min_int: 1,
            max_int: 20,
            updated_by: null,
            updated_at: nowIso,
          },
          {
            key: 'new_user_loans_before_full_access',
            value_json: 2,
            value_type: 'integer',
            description: 'Returns needed before high-value access',
            min_int: 0,
            max_int: 10,
            updated_by: null,
            updated_at: nowIso,
          },
          {
            key: 'low_tier_max_value_inr',
            value_json: 500,
            value_type: 'integer',
            description: 'Low tier item max reference value INR',
            min_int: 100,
            max_int: 10000,
            updated_by: null,
            updated_at: nowIso,
          },
          {
            key: 'dispute_window_after_return_hours',
            value_json: 48,
            value_type: 'integer',
            description: 'Post-return dispute window hours',
            min_int: 1,
            max_int: 336,
            updated_by: null,
            updated_at: nowIso,
          },
          {
            key: 'max_appeals_per_decision',
            value_json: 1,
            value_type: 'integer',
            description: 'Max appeals per decided dispute',
            min_int: 0,
            max_int: 3,
            updated_by: null,
            updated_at: nowIso,
          },
          {
            key: 'closed_dispute_retention_days',
            value_json: 30,
            value_type: 'integer',
            description: 'Closed dispute evidence retention days',
            min_int: 7,
            max_int: 365,
            updated_by: null,
            updated_at: nowIso,
          },
        ]);
      }

      if (path === '/rest/v1/loan_messages') {
        if (method === 'POST') {
          const body = JSON.parse(req.postData() ?? '{}');
          const masked = String(body.body_masked ?? '')
            .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gi, '[email hidden]')
            .replace(/(\+?\d[\d\s\-()]{6,}\d)/g, '[phone hidden]');
          const msg = {
            id: `msg-${messages.length + 1}`,
            loan_id: body.loan_id,
            sender_id: body.sender_id,
            body_masked: masked,
            created_at: new Date().toISOString(),
          };
          messages.push(msg);
          return json(msg, 201);
        }
        const loanFilter = url.searchParams.get('loan_id')?.replace('eq.', '');
        return json(loanFilter ? messages.filter((m) => m.loan_id === loanFilter) : messages);
      }

      // RPC Endpoints
      if (path === '/rest/v1/rpc/get_my_karma_balance') {
        return json(activeUser?.karma ?? 0);
      }
      if (path === '/rest/v1/rpc/sync_my_loan_reminders') {
        const nowMs = Date.now();
        for (const l of loans) {
          if (l.status === 'handed_over' && new Date(String(l.due_at)).getTime() <= nowMs) {
            l.status = 'overdue';
            l.updated_at = new Date(nowMs).toISOString();
            const alreadyLocked = sanctions.some(
              (s) =>
                s.user_id === l.borrower_id &&
                s.loan_id === l.id &&
                s.sanction_type === 'borrow_lock' &&
                s.lifted_at == null,
            );
            if (!alreadyLocked) {
              sanctions.push({
                id: `san-${sanctions.length + 1}`,
                user_id: l.borrower_id,
                sanction_type: 'borrow_lock',
                reason: `Automatic borrow lock: "${String(l.item_title)}" is overdue. Return the item to unlock borrowing.`,
                source_type: 'system',
                issued_by: null,
                loan_id: l.id,
                dispute_id: null,
                starts_at: new Date(nowMs).toISOString(),
                ends_at: null,
                lifted_at: null,
                lifted_by: null,
                lift_reason: null,
                is_appealable: false,
                created_at: new Date(nowMs).toISOString(),
              });
              events.push({
                id: `ev-${events.length + 1}`,
                loan_id: l.id,
                actor_id: null,
                actor_role: 'system',
                event_type: 'overdue_borrow_lock_applied',
                from_status: 'handed_over',
                to_status: 'overdue',
                metadata: {},
                created_at: new Date(nowMs).toISOString(),
              });
            }
          }
        }
        return json(0);
      }
      if (path === '/rest/v1/rpc/can_borrow' && activeUser) {
        return json(computeCanBorrow(activeUser.id));
      }
      if (path === '/rest/v1/rpc/active_sanctions' && activeUser) {
        return json(sanctions.filter((s) => s.user_id === activeUser.id && s.lifted_at == null));
      }
      if (path === '/rest/v1/rpc/get_my_trust_summary') {
        const given = loans.filter(
          (l) => l.lender_id === activeUser?.id && l.status === 'returned',
        ).length;
        const taken = loans.filter(
          (l) => l.borrower_id === activeUser?.id && l.status === 'returned',
        ).length;
        return json({
          karma_balance: activeUser?.karma ?? 0,
          karma_30d: activeUser?.karma ?? 0,
          loans_given: given,
          loans_taken: taken,
          lend_borrow_balance: given - taken,
          active_listings_count: listings.filter((l) => l.owner_id === activeUser?.id).length,
          on_time_streak: taken,
          badges: given >= 1 ? ['first_lend'] : [],
        });
      }

      if (path === '/rest/v1/rpc/complete_onboarding' && activeUser) {
        const body = JSON.parse(req.postData() ?? '{}');
        activeUser.display_name = body.p_display_name;
        activeUser.year_label = body.p_year_label;
        activeUser.admission_year = body.p_admission_year;
        activeUser.zone_id = body.p_zone_id;
        activeUser.department_id = body.p_department_id;
        activeUser.room_number = body.p_room_number;
        activeUser.onboarding_completed = true;
        activeUser.karma = 50;
        return json({ profile: activeUser, karma_balance: 50 });
      }

      if (path === '/rest/v1/rpc/request_listing_loan' && activeUser) {
        const body = JSON.parse(req.postData() ?? '{}');
        const listing = listings.find((l) => l.id === body.p_listing_id);
        if (listing?.is_frozen_dispute) {
          return json(
            { message: 'This item is temporarily frozen while an active dispute is being resolved.' },
            400,
          );
        }
        const elig = computeCanBorrow(activeUser.id);
        if (!elig.allowed) {
          return json({ message: elig.reasons[0] ?? 'Borrowing locked.' }, 400);
        }
        const estVal =
          typeof listing?.estimated_value_inr === 'number' ? listing.estimated_value_inr : null;
        if (
          !elig.is_full_access &&
          estVal != null &&
          elig.max_allowed_value_inr != null &&
          estVal > elig.max_allowed_value_inr
        ) {
          return json(
            {
              message: `New members with fewer than ${elig.new_user_loans_required} completed returns can only borrow items valued up to ₹${elig.max_allowed_value_inr}.`,
            },
            400,
          );
        }
        const stakeKarma = estVal == null || estVal <= 500 ? 5 : estVal <= 3000 ? 15 : 30;
        const loan = {
          id: `55555555-5555-4555-8555-${String(loans.length + 1).padStart(12, '0')}`,
          listing_id: listing?.id ?? null,
          request_id: null,
          lender_id: listing?.owner_id,
          borrower_id: activeUser.id,
          item_title: listing?.title ?? 'Item',
          estimated_value_inr: listing?.estimated_value_inr ?? null,
          stake_karma: stakeKarma,
          stake_status: 'none',
          stake_settled_at: null,
          accessories_snapshot: listing?.accessories ?? [],
          meetup_point_id: body.p_meetup_point_id,
          borrower_note: body.p_note ?? '',
          status: 'requested',
          due_at: body.p_due_at,
          accepted_at: null,
          handed_over_at: null,
          returned_at: null,
          dispute_reason: null,
          last_nudged_at: null,
          extension_count: 0,
          admin_flagged_overdue_at: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        loans.push(loan);
        return json(loan);
      }

      if (path === '/rest/v1/rpc/transition_loan_status') {
        const body = JSON.parse(req.postData() ?? '{}');
        const loan = loans.find((l) => l.id === body.p_loan_id);
        if (loan) {
          loan.status = body.p_next_status;
          if (body.p_next_status === 'accepted') loan.accepted_at = new Date().toISOString();
        }
        return json(loan);
      }

      if (path === '/rest/v1/rpc/save_handover_photo') {
        const body = JSON.parse(req.postData() ?? '{}');
        let rec = handovers.find((h) => h.loan_id === body.p_loan_id && h.phase === body.p_phase);
        if (!rec) {
          rec = {
            id: `ho-${handovers.length + 1}`,
            loan_id: body.p_loan_id,
            phase: body.p_phase,
            method: 'qr',
            lender_photo_path: body.p_photo_path,
            lender_photo_at: new Date().toISOString(),
            lender_checklist: body.p_checklist ?? [],
            lender_photo_angles: body.p_photo_angles ?? ['overview', 'detail'],
            borrower_photo_path: null,
            borrower_photo_at: null,
            borrower_checklist: [],
            borrower_photo_angles: [],
            confirmed_at: null,
            confirmed_by: null,
          };
          handovers.push(rec);
        } else {
          rec.lender_photo_path = body.p_photo_path;
          rec.lender_photo_at = new Date().toISOString();
          rec.lender_checklist = body.p_checklist ?? [];
          rec.lender_photo_angles = body.p_photo_angles ?? ['overview', 'detail'];
        }
        return json(rec);
      }

      if (path === '/rest/v1/rpc/issue_handover_qr') {
        const body = JSON.parse(req.postData() ?? '{}');
        const nonce = `nonce_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
        const exp = Math.floor(Date.now() / 1000) + 120;
        tokens.set(nonce, { loanId: body.p_loan_id, phase: body.p_phase, exp, used: false });
        return json({
          v: 1,
          loan_id: body.p_loan_id,
          phase: body.p_phase,
          nonce,
          exp,
          sig: 'e2e_mock_hmac_signature_hex_value',
          expires_at: new Date(exp * 1000).toISOString(),
        });
      }

      if (path === '/rest/v1/rpc/confirm_handover_qr') {
        const body = JSON.parse(req.postData() ?? '{}');
        const tok = tokens.get(body.p_nonce);
        if (!tok || tok.used || tok.phase !== body.p_phase) {
          return json({ message: 'QR code already used or invalid.' }, 400);
        }
        tok.used = true;
        const loan = loans.find((l) => l.id === body.p_loan_id);
        const rec = handovers.find((h) => h.loan_id === body.p_loan_id && h.phase === body.p_phase);
        if (rec) {
          rec.method = 'qr';
          rec.confirmed_by = 'qr';
          rec.borrower_photo_path = body.p_borrower_photo_path;
          rec.borrower_photo_at = new Date().toISOString();
          rec.borrower_checklist = body.p_checklist ?? [];
          rec.borrower_photo_angles = body.p_photo_angles ?? ['overview', 'detail'];
          rec.confirmed_at = new Date().toISOString();
        }
        if (loan) {
          if (body.p_phase === 'pickup') {
            loan.status = 'handed_over';
            loan.handed_over_at = new Date().toISOString();
            if ((loan.stake_karma ?? 0) > 0) {
              loan.stake_status = 'held';
            }
          } else {
            loan.status = 'returned';
            loan.returned_at = new Date().toISOString();
            const lender = users.get(String(loan.lender_id));
            const borrower = users.get(String(loan.borrower_id));
            if (lender) lender.karma += 10;
            if (borrower) borrower.karma += 5;
          }
        }
        return json(loan);
      }

      if (path === '/rest/v1/rpc/check_in_at_meetup' && activeUser) {
        const body = JSON.parse(req.postData() ?? '{}');
        let rec = checkins.find(
          (c) => c.loan_id === body.p_loan_id && c.phase === body.p_phase && c.user_id === activeUser?.id,
        );
        if (!rec) {
          rec = {
            id: `chk-${checkins.length + 1}`,
            loan_id: body.p_loan_id,
            phase: body.p_phase,
            user_id: activeUser.id,
            meetup_point_id: '33333333-3333-4333-8333-333333333333',
            checked_in_at: new Date().toISOString(),
          };
          checkins.push(rec);
          events.push({
            id: `ev-${events.length + 1}`,
            loan_id: body.p_loan_id,
            actor_id: activeUser.id,
            actor_role: 'lender',
            event_type: `${body.p_phase}_checkin`,
            from_status: 'accepted',
            to_status: 'accepted',
            metadata: {},
            created_at: new Date().toISOString(),
          });
        }
        return json(rec);
      }

      if (path === '/rest/v1/rpc/report_handover_no_show' && activeUser) {
        const body = JSON.parse(req.postData() ?? '{}');
        const loan = loans.find((l) => l.id === body.p_loan_id);
        if (loan && body.p_phase === 'pickup') {
          loan.status = 'cancelled';
          const absentId =
            activeUser.id === loan.lender_id ? String(loan.borrower_id) : String(loan.lender_id);
          const absentUser = users.get(absentId);
          if (absentUser) absentUser.karma -= 5;
          events.push({
            id: `ev-${events.length + 1}`,
            loan_id: body.p_loan_id,
            actor_id: activeUser.id,
            actor_role: 'lender',
            event_type: 'pickup_no_show',
            from_status: 'accepted',
            to_status: 'cancelled',
            metadata: {},
            created_at: new Date().toISOString(),
          });
        }
        return json(loan);
      }

      if (path === '/rest/v1/rpc/lender_attest_pickup' && activeUser) {
        const body = JSON.parse(req.postData() ?? '{}');
        const loan = loans.find((l) => l.id === body.p_loan_id);
        if (loan) {
          loan.status = 'handed_over';
          loan.handed_over_at = new Date().toISOString();
          let rec = handovers.find((h) => h.loan_id === body.p_loan_id && h.phase === 'pickup');
          if (!rec) {
            rec = { id: `ho-${handovers.length + 1}`, loan_id: body.p_loan_id, phase: 'pickup' };
            handovers.push(rec);
          }
          rec.method = 'lender_attested';
          rec.lender_photo_path = body.p_photo_path;
          rec.attested_at = new Date().toISOString();
          rec.confirm_deadline = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
          rec.confirmed_at = null;
          rec.confirmed_by = null;
          events.push({
            id: `ev-${events.length + 1}`,
            loan_id: body.p_loan_id,
            actor_id: activeUser.id,
            actor_role: 'lender',
            event_type: 'pickup_lender_attested',
            from_status: 'accepted',
            to_status: 'handed_over',
            metadata: {},
            created_at: new Date().toISOString(),
          });
        }
        return json(loan);
      }

      if (path === '/rest/v1/rpc/respond_attested_pickup' && activeUser) {
        const body = JSON.parse(req.postData() ?? '{}');
        const loan = loans.find((l) => l.id === body.p_loan_id);
        const rec = handovers.find((h) => h.loan_id === body.p_loan_id && h.phase === 'pickup');
        if (body.p_decision === 'confirm' && rec) {
          rec.confirmed_at = new Date().toISOString();
          rec.confirmed_by = 'borrower_tap';
        } else if (body.p_decision === 'dispute' && loan) {
          loan.status = 'disputed';
          loan.dispute_reason = `[${body.p_dispute_category}] ${body.p_reason}`;
        }
        return json(loan);
      }

      if (path === '/rest/v1/rpc/send_loan_nudge' && activeUser) {
        const body = JSON.parse(req.postData() ?? '{}');
        const loan = loans.find((l) => l.id === body.p_loan_id);
        if (!loan) return json({ message: 'Loan not found.' }, 404);
        loan.last_nudged_at = new Date().toISOString();
        loan.updated_at = loan.last_nudged_at;
        events.push({
          id: `ev-${events.length + 1}`,
          loan_id: loan.id,
          actor_id: activeUser.id,
          actor_role: 'lender',
          event_type: 'lender_nudged_borrower',
          from_status: loan.status,
          to_status: loan.status,
          metadata: {},
          created_at: loan.last_nudged_at,
        });
        return json(loan);
      }

      if (path === '/rest/v1/rpc/request_loan_extension' && activeUser) {
        const body = JSON.parse(req.postData() ?? '{}');
        const loan = loans.find((l) => l.id === body.p_loan_id);
        if (!loan) return json({ message: 'Loan not found.' }, 404);
        const nowMs = Date.now();
        const baseMs = Math.max(new Date(String(loan.due_at)).getTime(), nowMs);
        const ext = {
          id: `ext-${loanExtensions.length + 1}`,
          loan_id: loan.id,
          requested_by: activeUser.id,
          requested_hours: Number(body.p_extra_hours ?? 24),
          previous_due_at: loan.due_at,
          requested_due_at: new Date(baseMs + Number(body.p_extra_hours ?? 24) * 3_600_000).toISOString(),
          reason: body.p_reason ?? '',
          status: 'pending',
          responded_by: null,
          responded_at: null,
          created_at: new Date(nowMs).toISOString(),
        };
        loanExtensions.push(ext);
        events.push({
          id: `ev-${events.length + 1}`,
          loan_id: loan.id,
          actor_id: activeUser.id,
          actor_role: 'borrower',
          event_type: 'extension_requested',
          from_status: loan.status,
          to_status: loan.status,
          metadata: { requested_hours: ext.requested_hours },
          created_at: ext.created_at,
        });
        return json(ext);
      }

      if (path === '/rest/v1/rpc/respond_loan_extension' && activeUser) {
        const body = JSON.parse(req.postData() ?? '{}');
        const ext = loanExtensions.find((e) => e.id === body.p_extension_id);
        const loan = loans.find((l) => l.id === ext?.loan_id);
        if (!ext || !loan) return json({ message: 'Extension not found.' }, 404);
        const nowIso = new Date().toISOString();
        ext.responded_by = activeUser.id;
        ext.responded_at = nowIso;
        if (body.p_approve) {
          const prevStatus = loan.status;
          ext.status = 'approved';
          loan.extension_count = Number(loan.extension_count ?? 0) + 1;
          loan.due_at = ext.requested_due_at;
          if (loan.status === 'overdue') {
            loan.status = 'handed_over';
          }
          for (const s of sanctions) {
            if (s.user_id === loan.borrower_id && s.loan_id === loan.id && s.lifted_at == null) {
              s.lifted_at = nowIso;
              s.lift_reason = 'Due date extended by lender.';
            }
          }
          events.push({
            id: `ev-${events.length + 1}`,
            loan_id: loan.id,
            actor_id: activeUser.id,
            actor_role: 'lender',
            event_type: 'extension_approved',
            from_status: prevStatus,
            to_status: loan.status,
            metadata: {},
            created_at: nowIso,
          });
        } else {
          ext.status = 'declined';
          events.push({
            id: `ev-${events.length + 1}`,
            loan_id: loan.id,
            actor_id: activeUser.id,
            actor_role: 'lender',
            event_type: 'extension_declined',
            from_status: loan.status,
            to_status: loan.status,
            metadata: {},
            created_at: nowIso,
          });
        }
        return json({ extension: ext, loan });
      }

      if (path === '/rest/v1/rpc/open_loan_dispute' && activeUser) {
        const body = JSON.parse(req.postData() ?? '{}');
        const loan = loans.find((l) => l.id === body.p_loan_id);
        if (!loan) return json({ message: 'Loan not found.' }, 404);
        const nowIso = new Date().toISOString();
        const listing = listings.find((l) => l.id === loan.listing_id);
        if (listing) {
          listing.is_available = false;
          listing.is_frozen_dispute = true;
        }
        const prevStatus = loan.status;
        loan.status = 'disputed';
        loan.dispute_reason = `[${body.p_category}] ${body.p_description}`;
        loan.updated_at = nowIso;

        const dispute = {
          id: `66666666-6666-4666-8666-${String(loanDisputes.length + 1).padStart(12, '0')}`,
          loan_id: loan.id,
          opened_by: activeUser.id,
          against_user_id: activeUser.id === loan.lender_id ? loan.borrower_id : loan.lender_id,
          category: body.p_category,
          description: body.p_description,
          opener_photo_paths: body.p_photo_paths ?? [],
          response_deadline: new Date(Date.now() + 48 * 3_600_000).toISOString(),
          responded_by: null,
          response_text: null,
          respondent_photo_paths: [],
          responded_at: null,
          sla_deadline: new Date(Date.now() + 48 * 3_600_000).toISOString(),
          status: 'open',
          outcome: null,
          fault_party: null,
          suspension_days: null,
          is_frivolous: false,
          decision_reason: null,
          decided_by: null,
          decided_at: null,
          appeal_count: 0,
          appealed_by: null,
          appeal_reason: null,
          appealed_at: null,
          appeal_outcome: null,
          appeal_fault_party: null,
          appeal_suspension_days: null,
          appeal_is_frivolous: false,
          appeal_decision_reason: null,
          appeal_decided_by: null,
          appeal_decided_at: null,
          evidence_purge_after: null,
          evidence_purged_at: null,
          created_at: nowIso,
          updated_at: nowIso,
        };
        loanDisputes.unshift(dispute);
        events.push({
          id: `ev-${events.length + 1}`,
          loan_id: loan.id,
          actor_id: activeUser.id,
          actor_role: activeUser.id === loan.lender_id ? 'lender' : 'borrower',
          event_type: 'dispute_opened',
          from_status: prevStatus,
          to_status: 'disputed',
          metadata: { category: body.p_category },
          created_at: nowIso,
        });
        return json(dispute);
      }

      if (path === '/rest/v1/rpc/respond_to_loan_dispute' && activeUser) {
        const body = JSON.parse(req.postData() ?? '{}');
        const dispute = loanDisputes.find((d) => d.id === body.p_dispute_id);
        if (!dispute) return json({ message: 'Dispute not found.' }, 404);
        const nowIso = new Date().toISOString();
        dispute.responded_by = activeUser.id;
        dispute.response_text = body.p_response_text;
        dispute.respondent_photo_paths = body.p_photo_paths ?? [];
        dispute.responded_at = nowIso;
        dispute.status = 'awaiting_admin';
        dispute.updated_at = nowIso;
        events.push({
          id: `ev-${events.length + 1}`,
          loan_id: dispute.loan_id,
          actor_id: activeUser.id,
          actor_role: 'borrower',
          event_type: 'dispute_responded',
          from_status: 'disputed',
          to_status: 'disputed',
          metadata: {},
          created_at: nowIso,
        });
        return json(dispute);
      }

      if (path === '/rest/v1/rpc/admin_decide_dispute' && activeUser) {
        const body = JSON.parse(req.postData() ?? '{}');
        const dispute = loanDisputes.find((d) => d.id === body.p_dispute_id);
        if (!dispute) return json({ message: 'Dispute not found.' }, 404);
        const nowIso = new Date().toISOString();
        dispute.outcome = body.p_outcome;
        dispute.fault_party = body.p_fault_party;
        dispute.suspension_days = body.p_suspension_days ?? null;
        dispute.is_frivolous = Boolean(body.p_is_frivolous);
        dispute.decision_reason = body.p_decision_reason;
        dispute.decided_by = activeUser.id;
        dispute.decided_at = nowIso;
        dispute.status = 'decided';
        dispute.updated_at = nowIso;

        const loan = loans.find((l) => l.id === dispute.loan_id);
        if (loan) {
          loan.status = 'returned';
          loan.returned_at = loan.returned_at ?? nowIso;
          loan.is_item_permanently_lost = Boolean(body.p_mark_item_lost);
          const damageLossFault =
            body.p_fault_party === 'borrower' &&
            ['karma_penalty', 'temp_suspension', 'ban'].includes(String(body.p_outcome));
          if ((loan.stake_karma ?? 0) > 0) {
            loan.stake_status = damageLossFault ? 'forfeited' : 'released';
            loan.stake_settled_at = nowIso;
          }
          const listing = listings.find((l) => l.id === loan.listing_id);
          if (listing) {
            listing.is_frozen_dispute = false;
            listing.is_available = !body.p_mark_item_lost;
          }
        }
        adminAuditLogs.unshift({
          id: `audit-${adminAuditLogs.length + 1}`,
          admin_id: activeUser.id,
          action: 'admin_decide_dispute',
          target_type: 'dispute',
          target_id: dispute.id,
          details: { outcome: body.p_outcome, reason: body.p_decision_reason },
          created_at: nowIso,
        });
        return json(dispute);
      }

      if (path === '/rest/v1/rpc/appeal_dispute_decision' && activeUser) {
        const body = JSON.parse(req.postData() ?? '{}');
        const dispute = loanDisputes.find((d) => d.id === body.p_dispute_id);
        if (!dispute) return json({ message: 'Dispute not found.' }, 404);
        const nowIso = new Date().toISOString();
        dispute.status = 'appealed';
        dispute.appeal_count = Number(dispute.appeal_count ?? 0) + 1;
        dispute.appealed_by = activeUser.id;
        dispute.appeal_reason = body.p_appeal_reason;
        dispute.appealed_at = nowIso;
        dispute.updated_at = nowIso;
        return json(dispute);
      }

      if (path === '/rest/v1/rpc/admin_decide_appeal' && activeUser) {
        const body = JSON.parse(req.postData() ?? '{}');
        const dispute = loanDisputes.find((d) => d.id === body.p_dispute_id);
        if (!dispute) return json({ message: 'Dispute not found.' }, 404);
        if (dispute.decided_by === activeUser.id) {
          return json(
            { message: 'Appeal must be reviewed by a different admin than the original decider.' },
            403,
          );
        }
        const nowIso = new Date().toISOString();
        dispute.appeal_outcome = body.p_outcome;
        dispute.appeal_fault_party = body.p_fault_party;
        dispute.appeal_suspension_days = body.p_suspension_days ?? null;
        dispute.appeal_is_frivolous = Boolean(body.p_is_frivolous);
        dispute.appeal_decision_reason = body.p_appeal_decision_reason;
        dispute.appeal_decided_by = activeUser.id;
        dispute.appeal_decided_at = nowIso;
        dispute.status = 'appeal_decided';
        dispute.updated_at = nowIso;
        const loan = loans.find((l) => l.id === dispute.loan_id);
        if (loan && (loan.stake_karma ?? 0) > 0) {
          const stillFault =
            body.p_fault_party === 'borrower' &&
            ['karma_penalty', 'temp_suspension', 'ban'].includes(String(body.p_outcome));
          loan.stake_status = stillFault ? 'forfeited' : 'released';
          loan.stake_settled_at = nowIso;
        }
        return json(dispute);
      }

      if (path === '/rest/v1/rpc/admin_get_dispute_chat' && activeUser) {
        const body = JSON.parse(req.postData() ?? '{}');
        adminAuditLogs.unshift({
          id: `audit-${adminAuditLogs.length + 1}`,
          admin_id: activeUser.id,
          action: 'view_dispute_chat',
          target_type: 'loan',
          target_id: body.p_loan_id,
          details: {},
          created_at: new Date().toISOString(),
        });
        return json(messages.filter((m) => m.loan_id === body.p_loan_id));
      }

      if (path === '/rest/v1/rpc/admin_list_profiles') {
        return json(Array.from(users.values()));
      }

      if (path === '/rest/v1/rpc/admin_get_user_dispute_stats') {
        const stats = Array.from(users.values())
          .filter((u) => u.role === 'student')
          .map((u) => {
            const openedCnt = loanDisputes.filter((d) => d.opened_by === u.id).length;
            const againstCnt = loanDisputes.filter((d) => d.against_user_id === u.id).length;
            return {
              user_id: u.id,
              total_loans: 1,
              disputes_opened: openedCnt,
              disputes_against: againstCnt,
              frivolous_count: 0,
              fault_count: 0,
              dispute_rate_pct: (openedCnt + againstCnt) * 100,
            };
          });
        return json(stats);
      }

      return json([]);
    });
  };

  return { attachMockRoutes, setCheckinsElapsedMinutes, setLoanPastDueHours };
}

async function loginAndOnboardUser(
  page: import('@playwright/test').Page,
  email: string,
  otp: string,
  displayName: string,
) {
  await page.goto('/login');
  await page.getByLabel(/Poornima University Email ID/i).fill(email);
  await page.getByRole('button', { name: /Send 6-Digit Email OTP/i }).click();
  await page.getByLabel(/6-Digit Verification Code/i).fill(otp);
  await page.getByRole('button', { name: /Verify & Continue/i }).click();
  await expect(page).toHaveURL(/\/onboarding/);
  await page.getByLabel(/Display Name/i).fill(displayName);
  await page.getByLabel(/Living Zone/i).selectOption('11111111-1111-4111-8111-111111111111');
  await page.getByLabel(/Faculty & Program/i).selectOption('22222222-2222-4222-8222-222222222222');
  await page.getByLabel(/I confirm that I am 18 years/i).check();
  await page.getByLabel(/I accept PU Padosi/i).check();
  await page.getByRole('button', { name: /Complete Verification/i }).click();
  await expect(page).toHaveURL(/\/home/);
}

test.describe('PU Padosi Hardening & End-to-End Borrow Cycle', () => {
  test('enforces @poornima.edu.in domain lock and renders DPDP Privacy & Terms', async ({
    page,
  }) => {
    await page.goto('/login');
    await expect(page.getByAltText(/Poornima University Official Logo/i)).toBeVisible();

    const emailInput = page.getByLabel(/Poornima University Email ID/i);
    await expect(emailInput).toHaveAttribute('placeholder', '@poornima.edu.in');
    await emailInput.fill('outside@example.invalid');
    await page.getByRole('button', { name: /Send 6-Digit Email OTP/i }).click();
    await expect(page.getByText(/Only @poornima\.edu\.in/i)).toBeVisible();

    await page.getByRole('link', { name: /Privacy Policy/i }).click();
    await expect(page.getByText(/PU Padosi Privacy Notice/i)).toBeVisible();
    await page.getByRole('link', { name: /Read Community Terms/i }).click();
    await expect(page.getByText(/PU Padosi Campus Community Terms/i)).toBeVisible();
  });

  test('completes full 2-user borrow cycle: OTP -> Onboarding -> Listing -> QR Pickup -> Masked Chat -> QR Return -> Karma', async ({
    browser,
  }) => {
    const world = createMockSupabaseWorld();
    const lenderCtx = await browser.newContext();
    const borrowerCtx = await browser.newContext();
    await lenderCtx.grantPermissions(['clipboard-read', 'clipboard-write']);
    await world.attachMockRoutes(lenderCtx);
    await world.attachMockRoutes(borrowerCtx);

    const lenderPage = await lenderCtx.newPage();
    const borrowerPage = await borrowerCtx.newPage();

    // 1. Lender Login + Onboarding
    await lenderPage.goto('/login');
    await lenderPage.getByLabel(/Poornima University Email ID/i).fill('lender.test@poornima.edu.in');
    await lenderPage.getByRole('button', { name: /Send 6-Digit Email OTP/i }).click();
    await lenderPage.getByLabel(/6-Digit Verification Code/i).fill('123456');
    await lenderPage.getByRole('button', { name: /Verify & Continue/i }).click();

    await expect(lenderPage).toHaveURL(/\/onboarding/);
    await lenderPage.getByLabel(/Display Name/i).fill('Test Lender');
    await lenderPage.getByLabel(/Living Zone/i).selectOption('11111111-1111-4111-8111-111111111111');
    await lenderPage.getByLabel(/Faculty & Program/i).selectOption('22222222-2222-4222-8222-222222222222');
    await lenderPage.getByLabel(/I confirm that I am 18 years/i).check();
    await lenderPage.getByLabel(/I accept PU Padosi/i).check();
    await lenderPage.getByRole('button', { name: /Complete Verification/i }).click();
    await expect(lenderPage).toHaveURL(/\/home/);

    // Verify header brand, nav, and Karma pill never overlap or overflow horizontally
    const layoutMetrics = await lenderPage.evaluate(() => {
      const header = document.querySelector('header');
      const brand = header?.querySelector('a[href="/home"]')?.getBoundingClientRect();
      const nav = header?.querySelector('nav[aria-label="Primary navigation"]')?.getBoundingClientRect();
      const karma = header?.querySelector('a[href="/leaderboard"]')?.getBoundingClientRect();
      return {
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        brandRight: brand?.right ?? 0,
        navLeft: nav?.left ?? 0,
        navRight: nav?.right ?? 0,
        karmaLeft: karma?.left ?? 0,
        karmaHeight: karma?.height ?? 0,
      };
    });
    expect(layoutMetrics.scrollWidth).toBeLessThanOrEqual(layoutMetrics.clientWidth);
    if (layoutMetrics.navLeft > 0) {
      expect(layoutMetrics.brandRight).toBeLessThanOrEqual(layoutMetrics.navLeft);
      expect(layoutMetrics.navRight).toBeLessThanOrEqual(layoutMetrics.karmaLeft);
    }
    expect(layoutMetrics.karmaHeight).toBeLessThan(40);

    // 2. Lender Creates Listing (+25 Karma)
    await lenderPage.goto('/add');
    await lenderPage.getByLabel(/Item Title/i).fill('Casio Scientific Calculator');
    await lenderPage.getByLabel(/Description/i).fill('Clean fx-991ES calculator ready for exam use.');
    await lenderPage.getByRole('button', { name: /Post Resource/i }).click();
    await expect(lenderPage).toHaveURL(/\/item\//);
    await expect(lenderPage.getByRole('heading', { name: /Casio Scientific Calculator/i })).toBeVisible();

    // 3. Borrower Login + Onboarding + Requests Item
    await borrowerPage.goto('/login');
    await borrowerPage.getByLabel(/Poornima University Email ID/i).fill('borrower.test@poornima.edu.in');
    await borrowerPage.getByRole('button', { name: /Send 6-Digit Email OTP/i }).click();
    await borrowerPage.getByLabel(/6-Digit Verification Code/i).fill('654321');
    await borrowerPage.getByRole('button', { name: /Verify & Continue/i }).click();

    await expect(borrowerPage).toHaveURL(/\/onboarding/);
    await borrowerPage.getByLabel(/Display Name/i).fill('Test Borrower');
    await borrowerPage.getByLabel(/Living Zone/i).selectOption('11111111-1111-4111-8111-111111111111');
    await borrowerPage.getByLabel(/Faculty & Program/i).selectOption('22222222-2222-4222-8222-222222222222');
    await borrowerPage.getByLabel(/I confirm that I am 18 years/i).check();
    await borrowerPage.getByLabel(/I accept PU Padosi/i).check();
    await borrowerPage.getByRole('button', { name: /Complete Verification/i }).click();

    await borrowerPage.goto('/explore');
    await borrowerPage.getByRole('link', { name: /Casio Scientific Calculator/i }).first().click();
    await borrowerPage.getByRole('button', { name: /Request Item/i }).click();
    await expect(borrowerPage).toHaveURL(/\/loans\//);
    const loanUrl = borrowerPage.url();

    // 4. Lender Accepts Loan & Generates Pickup QR
    await lenderPage.goto(loanUrl.replace('http://127.0.0.1:4199', ''));
    await lenderPage.getByRole('button', { name: /Accept Request/i }).click();
    await expect(lenderPage.getByText(/Pickup Handover/i)).toBeVisible();

    await lenderPage.getByLabel(/Full item overview photo/i).check();
    await lenderPage.getByLabel(/Close-up of condition/i).check();
    await lenderPage.locator('input[type="file"]').setInputFiles({
      name: 'pickup-lender.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
    await lenderPage.getByRole('button', { name: /Generate 2-Min Handover QR/i }).click();
    await expect(lenderPage.getByAltText(/Handover QR code/i)).toBeVisible();
    await lenderPage.getByRole('button', { name: /Copy QR Token/i }).click();
    const pickupToken = await lenderPage.evaluate(() => navigator.clipboard.readText());

    // 5. Borrower Uploads Photo & Confirms Pickup QR
    await borrowerPage.reload();
    await borrowerPage.getByLabel(/Full item overview photo/i).check();
    await borrowerPage.getByLabel(/Close-up of condition/i).check();
    await borrowerPage.locator('input[type="file"]').setInputFiles({
      name: 'pickup-borrower.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
    await borrowerPage.getByLabel(/Or paste QR token/i).fill(pickupToken);
    await borrowerPage.getByRole('button', { name: 'Confirm' }).click();
    await expect(borrowerPage.getByText(/HANDED OVER/i)).toBeVisible();

    // 6. Per-Loan Chat Masks Phone Numbers
    await borrowerPage.getByRole('link', { name: /Open Loan Chat/i }).click();
    await borrowerPage
      .getByPlaceholder(/Coordinate meetup time/i)
      .fill('Meet at Library, call 1234567890');
    await borrowerPage.getByRole('button', { name: /Send message/i }).click();
    await expect(borrowerPage.getByText(/Meet at Library, call \[phone hidden\]/i)).toBeVisible();

    // 7. Return Handover QR + Read-Only Chat Lock
    await lenderPage.reload();
    await lenderPage.getByLabel(/Full item overview photo/i).check();
    await lenderPage.getByLabel(/Close-up of condition/i).check();
    await lenderPage.locator('input[type="file"]').setInputFiles({
      name: 'return-lender.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
    await lenderPage.getByRole('button', { name: /Generate 2-Min Handover QR/i }).click();
    await lenderPage.getByRole('button', { name: /Copy QR Token/i }).click();
    const returnToken = await lenderPage.evaluate(() => navigator.clipboard.readText());

    await borrowerPage.goto(loanUrl.replace('http://127.0.0.1:4199', ''));
    await borrowerPage.getByLabel(/Full item overview photo/i).check();
    await borrowerPage.getByLabel(/Close-up of condition/i).check();
    await borrowerPage.locator('input[type="file"]').setInputFiles({
      name: 'return-borrower.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
    await borrowerPage.getByLabel(/Or paste QR token/i).fill(returnToken);
    await borrowerPage.getByRole('button', { name: 'Confirm' }).click();
    await expect(borrowerPage.getByText(/RETURNED/i)).toBeVisible();

    await borrowerPage.getByRole('link', { name: /Open Loan Chat/i }).click();
    await expect(borrowerPage.getByText(/Chat is now read-only/i)).toBeVisible();

    await lenderCtx.close();
    await borrowerCtx.close();
  });

  test('supports lender_attested pickup fallback & borrower confirmation', async ({
    browser,
  }) => {
    const world = createMockSupabaseWorld();
    const lenderCtx = await browser.newContext();
    const borrowerCtx = await browser.newContext();
    await world.attachMockRoutes(lenderCtx);
    await world.attachMockRoutes(borrowerCtx);

    const lenderPage = await lenderCtx.newPage();
    const borrowerPage = await borrowerCtx.newPage();

    await loginAndOnboardUser(lenderPage, 'lender.test@poornima.edu.in', '123456', 'Test Lender');
    await lenderPage.goto('/add');
    await lenderPage.getByLabel(/Item Title/i).fill('Multimeter Kit');
    await lenderPage.getByLabel(/Description/i).fill('Digital multimeter with probes in clean working condition.');
    await lenderPage.getByRole('button', { name: /Post Resource/i }).click();
    await expect(lenderPage).toHaveURL(/\/item\//);

    await loginAndOnboardUser(borrowerPage, 'borrower.test@poornima.edu.in', '654321', 'Test Borrower');
    await borrowerPage.goto('/explore');
    await borrowerPage.getByRole('link', { name: /Multimeter Kit/i }).first().click();
    await borrowerPage.getByRole('button', { name: /Request Item/i }).click();
    await expect(borrowerPage).toHaveURL(/\/loans\//);
    const loanUrl = borrowerPage.url();

    await lenderPage.goto(loanUrl.replace('http://127.0.0.1:4199', ''));
    await lenderPage.getByRole('button', { name: /Accept Request/i }).click();

    await lenderPage.getByLabel(/Full item overview photo/i).check();
    await lenderPage.getByLabel(/Close-up of condition/i).check();
    await lenderPage.locator('input[type="file"]').setInputFiles({
      name: 'fallback-lender.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
    await lenderPage.getByRole('button', { name: /Borrower won't scan QR\? Confirm Handed Over/i }).click();
    await lenderPage.getByRole('button', { name: /^Confirm Handed Over$/i }).click();
    await expect(lenderPage.getByText(/Lender-Attested Pickup — Awaiting Confirmation/i)).toBeVisible();

    await borrowerPage.reload();
    await expect(borrowerPage.getByText(/Method: lender_attested/i).first()).toBeVisible();
    await borrowerPage.getByRole('button', { name: /Confirm I Received Item/i }).click();
    await expect(borrowerPage.getByText(/borrower_tap/i)).toBeVisible();

    await lenderCtx.close();
    await borrowerCtx.close();
  });

  test('supports meetup "I\'m Here" check-in and no-show reporting after grace window', async ({
    browser,
  }) => {
    const world = createMockSupabaseWorld();
    const lenderCtx = await browser.newContext();
    const borrowerCtx = await browser.newContext();
    await world.attachMockRoutes(lenderCtx);
    await world.attachMockRoutes(borrowerCtx);

    const lenderPage = await lenderCtx.newPage();
    const borrowerPage = await borrowerCtx.newPage();

    await loginAndOnboardUser(lenderPage, 'lender.test@poornima.edu.in', '123456', 'Test Lender');
    await lenderPage.goto('/add');
    await lenderPage.getByLabel(/Item Title/i).fill('Physics Lab Coat');
    await lenderPage.getByLabel(/Description/i).fill('White cotton lab coat size L freshly washed.');
    await lenderPage.getByRole('button', { name: /Post Resource/i }).click();
    await expect(lenderPage).toHaveURL(/\/item\//);

    await loginAndOnboardUser(borrowerPage, 'borrower.test@poornima.edu.in', '654321', 'Test Borrower');
    await borrowerPage.goto('/explore');
    await borrowerPage.getByRole('link', { name: /Physics Lab Coat/i }).first().click();
    await borrowerPage.getByRole('button', { name: /Request Item/i }).click();
    await expect(borrowerPage).toHaveURL(/\/loans\//);
    const loanUrl = borrowerPage.url();

    await lenderPage.goto(loanUrl.replace('http://127.0.0.1:4199', ''));
    await lenderPage.getByRole('button', { name: /Accept Request/i }).click();
    await lenderPage.getByRole('button', { name: /I'm Here/i }).click();
    await expect(lenderPage.getByText(/No-show report unlocks in/i)).toBeVisible();

    world.setCheckinsElapsedMinutes(35);
    await lenderPage.reload();
    await lenderPage.getByRole('button', { name: /Report Peer No-Show/i }).click();
    await expect(lenderPage.getByText('cancelled', { exact: true })).toBeVisible();
    await expect(lenderPage.getByText(/pickup no show/i)).toBeVisible();

    await lenderCtx.close();
    await borrowerCtx.close();
  });

  test('enforces overdue borrow lock, lender nudge cooldown, and extension approval lifting lock', async ({
    browser,
  }) => {
    const world = createMockSupabaseWorld();
    const lenderCtx = await browser.newContext();
    const borrowerCtx = await browser.newContext();
    await world.attachMockRoutes(lenderCtx);
    await world.attachMockRoutes(borrowerCtx);

    const lenderPage = await lenderCtx.newPage();
    const borrowerPage = await borrowerCtx.newPage();

    await loginAndOnboardUser(lenderPage, 'lender.p3@poornima.edu.in', '123456', 'Lender P3');
    await lenderPage.goto('/add');
    await lenderPage.getByLabel(/Item Title/i).fill('Arduino Uno Board');
    await lenderPage.getByLabel(/Description/i).fill('With USB cable for embedded systems lab.');
    await lenderPage.getByRole('button', { name: /Post Resource/i }).click();
    await expect(lenderPage).toHaveURL(/\/item\//);

    // Lender also lists a second low-tier item to test borrow lock blocking
    await lenderPage.goto('/add');
    await lenderPage.getByLabel(/Item Title/i).fill('Spare USB Cable');
    await lenderPage.getByLabel(/Description/i).fill('Short USB-B data cable for lab work.');
    await lenderPage.getByRole('button', { name: /Post Resource/i }).click();
    await expect(lenderPage).toHaveURL(/\/item\//);
    const secondItemPath = new URL(lenderPage.url()).pathname;

    await loginAndOnboardUser(borrowerPage, 'borrower.p3@poornima.edu.in', '654321', 'Borrower P3');
    await borrowerPage.goto('/explore');
    await borrowerPage.getByRole('link', { name: /Arduino Uno Board/i }).first().click();
    await borrowerPage.getByRole('button', { name: /Request Item/i }).click();
    await expect(borrowerPage).toHaveURL(/\/loans\//);
    const loanUrl = borrowerPage.url();

    // Lender accepts and records attested pickup so loan enters active handed_over state
    await lenderPage.goto(loanUrl.replace('http://127.0.0.1:4199', ''));
    await lenderPage.getByRole('button', { name: /Accept Request/i }).click();
    await lenderPage.getByLabel(/Full item overview photo/i).check();
    await lenderPage.getByLabel(/Close-up of condition/i).check();
    await lenderPage.locator('input[type="file"]').setInputFiles({
      name: 'pickup-p3.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
    await lenderPage.getByRole('button', { name: /Borrower won't scan QR\? Confirm Handed Over/i }).click();
    await lenderPage.getByRole('button', { name: /^Confirm Handed Over$/i }).click();
    await expect(lenderPage.getByText('handed over', { exact: true })).toBeVisible();

    // Borrower confirms receipt so pickup handover is settled before due deadline
    await borrowerPage.reload();
    await borrowerPage.getByRole('button', { name: /Confirm I Received Item/i }).click();
    await expect(borrowerPage.getByText(/borrower_tap/i)).toBeVisible();

    // Advance loan past due deadline so app-open catch-up marks overdue and applies borrow lock
    world.setLoanPastDueHours(26);
    await borrowerPage.reload();
    await expect(borrowerPage.getByText(/Overdue Borrow Lock Active/i)).toBeVisible();

    // While locked, second item request button is disabled with clear reason
    await borrowerPage.goto(secondItemPath);
    await expect(borrowerPage.getByText(/Borrowing Currently Paused/i)).toBeVisible();
    await expect(borrowerPage.getByRole('button', { name: /Request Item/i })).toBeDisabled();

    // Lender sends one-tap return nudge and sees cooldown activate immediately
    await lenderPage.reload();
    await lenderPage.getByRole('button', { name: /Send Return Nudge/i }).click();
    await expect(lenderPage.getByRole('button', { name: /Send Return Nudge/i })).toBeDisabled();
    await expect(lenderPage.getByText(/Next nudge available in/i)).toBeVisible();

    // Borrower requests +24h extension, lender approves, and borrow lock lifts automatically
    await borrowerPage.goto(loanUrl.replace('http://127.0.0.1:4199', ''));
    await borrowerPage
      .getByPlaceholder(/Optional note for lender/i)
      .fill('Sensor calibration lab postponed');
    await borrowerPage.getByRole('button', { name: /Request \+24h Extension/i }).click();
    await expect(borrowerPage.getByText(/awaiting lender approval/i)).toBeVisible();

    await lenderPage.reload();
    await lenderPage.getByRole('button', { name: /Approve Extension/i }).click();
    await expect(lenderPage.getByText('handed over', { exact: true })).toBeVisible();

    await borrowerPage.goto(secondItemPath);
    await expect(borrowerPage.getByRole('button', { name: /Request Item/i })).toBeEnabled();

    await lenderCtx.close();
    await borrowerCtx.close();
  });

  test('blocks new members from borrowing items above the ₹500 value tier limit', async ({
    browser,
  }) => {
    const world = createMockSupabaseWorld();
    const lenderCtx = await browser.newContext();
    const borrowerCtx = await browser.newContext();
    await world.attachMockRoutes(lenderCtx);
    await world.attachMockRoutes(borrowerCtx);

    const lenderPage = await lenderCtx.newPage();
    const borrowerPage = await borrowerCtx.newPage();

    await loginAndOnboardUser(lenderPage, 'lender.tier@poornima.edu.in', '123456', 'Lender Tier');
    await lenderPage.goto('/add');
    await lenderPage.getByLabel(/Item Title/i).fill('Sony Mirrorless Camera');
    await lenderPage.getByLabel(/Estimated Original Value/i).fill('15000');
    await lenderPage.getByLabel(/Description/i).fill('Camera body for college media club event.');
    await lenderPage.getByRole('button', { name: /Post Resource/i }).click();
    await expect(lenderPage).toHaveURL(/\/item\//);
    const highTierItemPath = new URL(lenderPage.url()).pathname;

    await loginAndOnboardUser(borrowerPage, 'borrower.tier@poornima.edu.in', '654321', 'New Student');
    await borrowerPage.goto(highTierItemPath);
    await expect(borrowerPage.getByText(/New-Member Tier Limit \(Up to ₹500\)/i)).toBeVisible();
    await expect(borrowerPage.getByText(/0\/2/i)).toBeVisible();
    await expect(borrowerPage.getByRole('button', { name: /Request Item/i })).toBeDisabled();

    await lenderCtx.close();
    await borrowerCtx.close();
  });

  test('supports post-return dispute inside 48h window, listing freeze, counter-evidence, admin ruling, and different-admin appeal', async ({
    browser,
  }) => {
    const world = createMockSupabaseWorld();
    const lenderCtx = await browser.newContext();
    const borrowerCtx = await browser.newContext();
    const admin1Ctx = await browser.newContext();
    const admin2Ctx = await browser.newContext();
    await lenderCtx.grantPermissions(['clipboard-read', 'clipboard-write']);

    await world.attachMockRoutes(lenderCtx);
    await world.attachMockRoutes(borrowerCtx);
    await world.attachMockRoutes(admin1Ctx);
    await world.attachMockRoutes(admin2Ctx);

    const lenderPage = await lenderCtx.newPage();
    const borrowerPage = await borrowerCtx.newPage();
    const admin1Page = await admin1Ctx.newPage();
    const admin2Page = await admin2Ctx.newPage();

    // 1. Setup item & complete pickup + QR return
    await loginAndOnboardUser(lenderPage, 'lender.disp@poornima.edu.in', '123456', 'Lender Disp');
    await lenderPage.goto('/add');
    await lenderPage.getByLabel(/Item Title/i).fill('Digital Vernier Caliper');
    await lenderPage.getByLabel(/Estimated Original Value/i).fill('450');
    await lenderPage.getByLabel(/Description/i).fill('Precision caliper in protective case.');
    await lenderPage.getByRole('button', { name: /Post Resource/i }).click();
    await expect(lenderPage).toHaveURL(/\/item\//);
    const itemPath = new URL(lenderPage.url()).pathname;

    await loginAndOnboardUser(
      borrowerPage,
      'borrower.disp@poornima.edu.in',
      '654321',
      'Borrower Disp',
    );
    await borrowerPage.goto(itemPath);
    await borrowerPage.getByRole('button', { name: /Request Item/i }).click();
    await expect(borrowerPage).toHaveURL(/\/loans\//);
    const loanUrl = borrowerPage.url();

    await lenderPage.goto(loanUrl.replace('http://127.0.0.1:4199', ''));
    await lenderPage.getByRole('button', { name: /Accept Request/i }).click();

    await lenderPage.getByLabel(/Full item overview photo/i).check();
    await lenderPage.getByLabel(/Close-up of condition/i).check();
    await lenderPage.locator('input[type="file"]').setInputFiles({
      name: 'pickup.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
    await lenderPage
      .getByRole('button', { name: /Borrower won't scan QR\? Confirm Handed Over/i })
      .click();
    await lenderPage.getByRole('button', { name: /^Confirm Handed Over$/i }).click();

    await borrowerPage.reload();
    await borrowerPage.getByRole('button', { name: /Confirm I Received Item/i }).click();
    await borrowerPage.getByRole('link', { name: /Open Loan Chat/i }).click();
    await borrowerPage
      .getByPlaceholder(/Coordinate meetup time/i)
      .fill('Returning caliper at Central Library.');
    await borrowerPage.getByRole('button', { name: /Send message/i }).click();
    await expect(borrowerPage.getByText(/Returning caliper at Central Library/i)).toBeVisible();

    // Complete QR Return
    await lenderPage.goto(loanUrl.replace('http://127.0.0.1:4199', ''));
    await lenderPage.getByLabel(/Full item overview photo/i).check();
    await lenderPage.getByLabel(/Close-up of condition/i).check();
    await lenderPage.locator('input[type="file"]').setInputFiles({
      name: 'ret-lender.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
    await lenderPage.getByRole('button', { name: /Generate 2-Min Handover QR/i }).click();
    await expect(lenderPage.getByAltText(/Handover QR code/i)).toBeVisible();
    await lenderPage.getByRole('button', { name: /Copy QR Token/i }).click();
    const retPayload = await lenderPage.evaluate(() => navigator.clipboard.readText());

    await borrowerPage.goto(loanUrl.replace('http://127.0.0.1:4199', ''));
    await borrowerPage.getByLabel(/Full item overview photo/i).check();
    await borrowerPage.getByLabel(/Close-up of condition/i).check();
    await borrowerPage.locator('input[type="file"]').setInputFiles({
      name: 'ret-borrower.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
    await borrowerPage.getByLabel(/Or paste QR token/i).fill(retPayload);
    await borrowerPage.getByRole('button', { name: 'Confirm' }).click();
    await expect(borrowerPage.getByText('returned', { exact: true })).toBeVisible();

    // 2. Lender opens post-return damage dispute inside 48h window -> freezes listing
    await lenderPage.reload();
    await lenderPage.getByRole('button', { name: /Report \/ Open Dispute/i }).click();
    await lenderPage.getByLabel(/Issue Category/i).selectOption('damage');
    await lenderPage
      .getByLabel(/Describe what happened/i)
      .fill('LCD readout flickers after drop.');
    await lenderPage.locator('#dispute-photos').setInputFiles({
      name: 'disp-proof.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
    await lenderPage.getByRole('button', { name: /Submit Dispute/i }).click();
    await expect(lenderPage.getByText('disputed', { exact: true })).toBeVisible();

    // ItemDetailPage shows item is frozen from new borrows while disputed
    await borrowerPage.goto(itemPath);
    await expect(
      borrowerPage.getByText(/temporarily frozen while a dispute is under admin review/i),
    ).toBeVisible();

    // 3. Borrower views Shared Evidence Summary and submits 48h counter-evidence
    await borrowerPage.goto(loanUrl.replace('http://127.0.0.1:4199', ''));
    await expect(
      borrowerPage.getByText(/Shared Handover Evidence Summary \(Identical for Both Parties\)/i),
    ).toBeVisible();
    await borrowerPage
      .getByPlaceholder(/Share your explanation and photo proof/i)
      .fill('Display was working in return QR photo.');
    await borrowerPage.getByRole('button', { name: /Submit Counter-Evidence/i }).click();
    await expect(borrowerPage.getByText(/Counter-Statement by Borrower Disp/i)).toBeVisible();

    // 4. Admin 1 opens Admin Portal -> inspects audited chat & enters fixed decision
    await admin1Page.goto('/login');
    await admin1Page.getByLabel(/Poornima University Email ID/i).fill('admin1@poornima.edu.in');
    await admin1Page.getByRole('button', { name: /Send 6-Digit Email OTP/i }).click();
    await admin1Page.getByLabel(/6-Digit Verification Code/i).fill('123456');
    await admin1Page.getByRole('button', { name: /Verify & Continue/i }).click();
    await expect(admin1Page).toHaveURL(/\/home/);
    await admin1Page.goto('/admin');

    await admin1Page.getByRole('button', { name: /^Reports \(/i }).click();
    await expect(admin1Page.getByText(/SLA:/i)).toBeVisible();
    await admin1Page.getByRole('button', { name: /Inspect Audited Dispute Chat/i }).click();
    await expect(
      admin1Page.getByText(/Returning caliper at Central Library/i),
    ).toBeVisible();

    await admin1Page.getByLabel(/Fixed Outcome/i).selectOption('karma_penalty');
    await admin1Page
      .getByPlaceholder(/Required written decision reason/i)
      .fill('Sensor intermittent after handover return.');
    await admin1Page.getByRole('button', { name: /Submit Dispute Decision/i }).click();
    await expect(admin1Page.getByText(/Ruling \(karma_penalty\)/i)).toBeVisible();

    // 5. Borrower sees held stake forfeited, appeals once -> Admin 1 blocked; Admin 2 overturns & restores stake
    await borrowerPage.reload();
    await expect(borrowerPage.getByText(/5 Karma forfeited to lender/i)).toBeVisible();
    await borrowerPage
      .getByLabel(/Disagree\? File 1 Appeal/i)
      .fill('Pickup photo showed existing scratch near battery bay.');
    await borrowerPage.getByRole('button', { name: /Appeal Decision/i }).click();
    await expect(borrowerPage.getByText(/awaiting review by a different campus admin/i)).toBeVisible();

    await admin1Page.reload();
    await admin1Page.getByRole('button', { name: /^Reports \(/i }).click();
    await expect(
      admin1Page.getByText(/You decided the initial ruling — a different admin must review/i),
    ).toBeVisible();

    await admin2Page.goto('/login');
    await admin2Page.getByLabel(/Poornima University Email ID/i).fill('admin2@poornima.edu.in');
    await admin2Page.getByRole('button', { name: /Send 6-Digit Email OTP/i }).click();
    await admin2Page.getByLabel(/6-Digit Verification Code/i).fill('123456');
    await admin2Page.getByRole('button', { name: /Verify & Continue/i }).click();
    await expect(admin2Page).toHaveURL(/\/home/);
    await admin2Page.goto('/admin');
    await admin2Page.getByRole('button', { name: /^Reports \(/i }).click();
    await admin2Page.getByLabel(/Fixed Outcome/i).selectOption('no_fault');
    await admin2Page
      .getByPlaceholder(/Required written decision reason/i)
      .fill('Overturned: pickup evidence shows pre-existing wear.');
    await admin2Page.getByRole('button', { name: /Submit Appeal Ruling \(2nd Admin\)/i }).click();
    await expect(admin2Page.getByText(/Appeal \(no_fault\)/i)).toBeVisible();
    await borrowerPage.reload();
    await expect(borrowerPage.getByText(/5 Karma released back to borrower/i)).toBeVisible();

    await lenderCtx.close();
    await borrowerCtx.close();
    await admin1Ctx.close();
    await admin2Ctx.close();
  });
});
