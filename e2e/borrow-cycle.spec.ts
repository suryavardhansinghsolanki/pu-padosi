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

  const getOrCreateUser = (email: string): MockUser => {
    const clean = email.trim().toLowerCase();
    for (const u of users.values()) {
      if (u.email === clean) return u;
    }
    const id =
      clean.includes('lender')
        ? 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
        : 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const created: MockUser = {
      id,
      email: clean,
      display_name: null,
      role: 'student',
      year_label: null,
      admission_year: null,
      zone_id: null,
      department_id: null,
      room_number: null,
      onboarding_completed: false,
      is_suspended: false,
      karma: 0,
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
            id: '44444444-4444-4444-8444-444444444444',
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
        const rows = idFilter ? loans.filter((l) => l.id === idFilter) : loans;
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

      if (path === '/rest/v1/policy_config') {
        return json([
          {
            key: 'pickup_checkin_grace_minutes',
            value_json: 30,
            value_type: 'integer',
            description: 'Grace minutes',
            min_int: 5,
            max_int: 240,
            updated_by: null,
            updated_at: new Date().toISOString(),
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
        return json(0);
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
        const loan = {
          id: '55555555-5555-4555-8555-555555555555',
          listing_id: listing?.id ?? null,
          request_id: null,
          lender_id: listing?.owner_id,
          borrower_id: activeUser.id,
          item_title: listing?.title ?? 'Item',
          estimated_value_inr: listing?.estimated_value_inr ?? null,
          accessories_snapshot: listing?.accessories ?? [],
          meetup_point_id: body.p_meetup_point_id,
          borrower_note: body.p_note ?? '',
          status: 'requested',
          due_at: body.p_due_at,
          accepted_at: null,
          handed_over_at: null,
          returned_at: null,
          dispute_reason: null,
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

      return json([]);
    });
  };

  return { attachMockRoutes, setCheckinsElapsedMinutes };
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

  test('supports lender_attested pickup fallback with accessories checklist & borrower confirmation', async ({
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
    await lenderPage.getByLabel(/Included Accessories Checklist/i).fill('Test Probes');
    await lenderPage.getByRole('button', { name: /\+ Add/i }).click();
    await lenderPage.getByLabel(/Description/i).fill('Digital multimeter with probes in clean working condition.');
    await lenderPage.getByRole('button', { name: /Post Resource/i }).click();
    await expect(lenderPage.getByText('✓ Test Probes')).toBeVisible();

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
    await lenderPage.getByLabel('Test Probes').check();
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
    await borrowerPage.locator('section', { hasText: 'Awaiting Confirmation' }).getByLabel('Test Probes').check();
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
});
