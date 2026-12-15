/**
 * Live RLS & Storage Isolation Verification Script.
 * Creates temporary User A & User B against Supabase, proves:
 *  1. Non-@poornima.edu.in emails are rejected at DB Auth trigger.
 *  2. User A cannot read User B's private `profiles` row or escalate roles.
 *  3. User A cannot write directly to `karma_ledger`.
 *  4. User A can read `public_profiles` without email/room_number leakage.
 *  5. User C cannot access handover-photos belonging to User A/B loans.
 * Cleans up temporary test users afterwards.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) {
    throw new Error('.env.local not found. Required for live RLS verification.');
  }
  for (const raw of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const k = line.slice(0, eq).trim();
    let v = line.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

async function main() {
  loadEnvLocal();
  const url = process.env.VITE_SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !anonKey || !serviceKey || serviceKey.includes('YOUR_SUPABASE_SERVICE_ROLE_KEY')) {
    throw new Error('Real Supabase URL, anon key, and service_role key required in .env.local.');
  }

  const adminClient = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const tag = Date.now();
  const emailA = `rls.usera.${tag}@poornima.edu.in`;
  const emailB = `rls.userb.${tag}@poornima.edu.in`;
  const emailC = `rls.userc.${tag}@poornima.edu.in`;
  const testPass = `RlsTest!${tag}`;
  const createdIds = [];
  let createdLoanId = null;
  let uploadedHandoverPath = null;

  try {
    // 1. Verify non-@poornima.edu.in and bypass variants are rejected at Auth DB trigger
    for (const badEmail of [
      `outsider.${tag}@gmail.com`,
      `evil.com?@poornima.edu.in`,
      `student+alias${tag}@poornima.edu.in`,
      `x${tag}@poornima.edu.in.evil.com`,
      `sub${tag}@sub.poornima.edu.in`,
    ]) {
      const badRes = await adminClient.auth.admin.createUser({
        email: badEmail,
        password: testPass,
        email_confirm: true,
      });
      if (!badRes.error && badRes.data?.user?.id) {
        await adminClient.auth.admin.deleteUser(badRes.data.user.id);
      }
      assert.ok(badRes.error, `Bypass email "${badEmail}" MUST be rejected by Auth trigger`);
    }

    // Verify anon client cannot read protected tables/views or invoke private RPCs
    const anonClient = createClient(url, anonKey);
    for (const tableName of [
      'profiles',
      'public_profiles',
      'public_trust_stats',
      'listings',
      'loans',
      'loan_messages',
      'notifications',
      'wishlists',
      'reports',
    ]) {
      const anonRes = await anonClient.from(tableName).select('*').limit(1);
      assert.ok(
        anonRes.error || (anonRes.data?.length ?? 0) === 0,
        `Anon must NOT read rows from ${tableName}`,
      );
    }

    for (const rpcCheck of [
      ['get_public_trust_stats', { p_user_ids: [] }],
      ['can_borrow', {}],
      ['admin_list_profiles', {}],
    ]) {
      const rpcRes = await anonClient.rpc(rpcCheck[0], rpcCheck[1]);
      assert.ok(rpcRes.error, `Anon must NOT execute RPC ${rpcCheck[0]}`);
    }

    // Create User A & User B
    const userA = await adminClient.auth.admin.createUser({
      email: emailA,
      password: testPass,
      email_confirm: true,
    });
    assert.ifError(userA.error);
    createdIds.push(userA.data.user.id);

    const userB = await adminClient.auth.admin.createUser({
      email: emailB,
      password: testPass,
      email_confirm: true,
    });
    assert.ifError(userB.error);
    createdIds.push(userB.data.user.id);

    const userC = await adminClient.auth.admin.createUser({
      email: emailC,
      password: testPass,
      email_confirm: true,
    });
    assert.ifError(userC.error);
    createdIds.push(userC.data.user.id);

    // Fetch first active zone & department
    const { data: zone } = await adminClient.from('zones').select('id').limit(1).single();
    const { data: dept } = await adminClient.from('departments').select('id').limit(1).single();

    const clientA = createClient(url, anonKey);
    const clientB = createClient(url, anonKey);
    const clientC = createClient(url, anonKey);

    await clientA.auth.signInWithPassword({ email: emailA, password: testPass });
    await clientB.auth.signInWithPassword({ email: emailB, password: testPass });
    await clientC.auth.signInWithPassword({ email: emailC, password: testPass });

    await clientA.rpc('complete_onboarding', {
      p_display_name: 'RLS User A',
      p_year_label: '2nd Year',
      p_admission_year: 2025,
      p_zone_id: zone.id,
      p_department_id: dept.id,
      p_room_number: null,
      p_is_adult_confirmed: true,
      p_terms_accepted: true,
    });

    await clientB.rpc('complete_onboarding', {
      p_display_name: 'RLS User B',
      p_year_label: '3rd Year',
      p_admission_year: 2024,
      p_zone_id: zone.id,
      p_department_id: dept.id,
      p_room_number: null,
      p_is_adult_confirmed: true,
      p_terms_accepted: true,
    });

    await clientC.rpc('complete_onboarding', {
      p_display_name: 'RLS User C',
      p_year_label: '1st Year',
      p_admission_year: 2026,
      p_zone_id: zone.id,
      p_department_id: dept.id,
      p_room_number: null,
      p_is_adult_confirmed: true,
      p_terms_accepted: true,
    });

    // 2. User A cannot read User B's private `profiles` row
    const { data: leakedProfile } = await clientA
      .from('profiles')
      .select('*')
      .eq('id', userB.data.user.id);
    assert.equal(leakedProfile?.length ?? 0, 0, 'User A must NOT read User B private profile');

    // 3. User A cannot escalate role to admin
    const roleEsc = await clientA
      .from('profiles')
      .update({ role: 'admin' })
      .eq('id', userA.data.user.id);
    assert.ok(roleEsc.error, 'Role escalation MUST fail');

    // 4. User A cannot insert Karma directly
    const karmaHack = await clientA.from('karma_ledger').insert({
      user_id: userA.data.user.id,
      delta: 9999,
      reason_code: 'hack',
      description: 'cheat',
    });
    assert.ok(karmaHack.error, 'Direct karma_ledger insert MUST fail');

    // 5. public_profiles exposes NO email or room_number
    const { data: pubB } = await clientA
      .from('public_profiles')
      .select('*')
      .eq('id', userB.data.user.id)
      .single();
    assert.equal(pubB.display_name, 'RLS User B');
    assert.equal('email' in pubB, false, 'public_profiles must NOT contain email');
    assert.equal('room_number' in pubB, false, 'public_profiles must NOT contain room_number');

    // 6. Storage Isolation: User C cannot access or upload to User A/B's handover-photos
    const { data: testLoan, error: loanErr } = await adminClient
      .from('loans')
      .insert({
        lender_id: userA.data.user.id,
        borrower_id: userB.data.user.id,
        item_title: 'RLS Storage Test Item',
        status: 'accepted',
        due_at: new Date(Date.now() + 86_400_000).toISOString(),
      })
      .select('id')
      .single();
    assert.ifError(loanErr);
    createdLoanId = testLoan.id;

    uploadedHandoverPath = `${createdLoanId}/pickup-lender-${tag}-rls.png`;
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    const { error: uploadErr } = await clientA.storage
      .from('handover-photos')
      .upload(uploadedHandoverPath, tinyPng, { contentType: 'image/png' });
    assert.ifError(uploadErr);

    const { data: dlB, error: dlBErr } = await clientB.storage
      .from('handover-photos')
      .download(uploadedHandoverPath);
    assert.ifError(dlBErr);
    assert.ok(dlB, 'Loan participant B must be able to read handover photo');

    const { data: dlC, error: dlCErr } = await clientC.storage
      .from('handover-photos')
      .download(uploadedHandoverPath);
    assert.ok(dlCErr && !dlC, 'Non-participant User C MUST NOT read handover photo');

    const { error: upCErr } = await clientC.storage
      .from('handover-photos')
      .upload(`${createdLoanId}/pickup-borrower-${tag}-evil.png`, tinyPng, {
        contentType: 'image/png',
      });
    assert.ok(upCErr, 'Non-participant User C MUST NOT upload into loan folder');

    // 7. Accountability Phase 1 RLS & Isolation Checks
    const { data: leakedEvents } = await clientC
      .from('loan_events')
      .select('*')
      .eq('loan_id', createdLoanId);
    assert.equal(leakedEvents?.length ?? 0, 0, 'User C must NOT read loan_events of User A/B');

    const { data: ownEvents } = await clientA
      .from('loan_events')
      .select('id, event_type')
      .eq('loan_id', createdLoanId);
    assert.ok((ownEvents?.length ?? 0) >= 1, 'Participant User A MUST see loan_events for their loan');

    const { data: beforePolicy } = await adminClient
      .from('policy_config')
      .select('value_json')
      .eq('key', 'max_active_borrows')
      .single();

    const policyHack = await clientA
      .from('policy_config')
      .update({ value_json: 99 })
      .eq('key', 'max_active_borrows')
      .select('key');
    assert.ok(
      policyHack.error || (policyHack.data?.length ?? 0) === 0,
      'Non-admin User A must NOT update policy_config directly',
    );

    const { data: afterPolicy } = await adminClient
      .from('policy_config')
      .select('value_json')
      .eq('key', 'max_active_borrows')
      .single();
    assert.deepEqual(
      afterPolicy?.value_json,
      beforePolicy?.value_json,
      'policy_config row must remain unchanged after direct non-admin update attempt',
    );

    const policyRpcHack = await clientA.rpc('admin_update_policy_config', {
      p_key: 'max_active_borrows',
      p_value_json: 99,
      p_reason: 'unauthorized',
    });
    assert.ok(policyRpcHack.error, 'Non-admin User A must NOT call admin_update_policy_config');

    const probeSanctions = await clientA.rpc('active_sanctions', {
      p_user_id: userB.data.user.id,
    });
    assert.ok(probeSanctions.error, 'User A must NOT read User B active_sanctions');

    const probeEligibility = await clientA.rpc('can_borrow', {
      p_user_id: userB.data.user.id,
    });
    assert.ok(probeEligibility.error, 'User A must NOT probe User B can_borrow');

    const ownEligibility = await clientA.rpc('can_borrow');
    assert.ifError(ownEligibility.error);
    assert.equal(ownEligibility.data?.allowed, true, 'Clean User A should be eligible to borrow');

    const ledgerDel = await clientA.from('karma_ledger').delete().eq('user_id', userA.data.user.id);
    assert.ok(ledgerDel.error || (ledgerDel.count ?? 0) === 0, 'User A must NOT delete karma_ledger');

    // 8. Accountability Phase 2 Check-Ins, Premature No-Show & Attested Fallback Guards
    const { error: chkAErr } = await clientA.rpc('check_in_at_meetup', {
      p_loan_id: createdLoanId,
      p_phase: 'pickup',
    });
    assert.ifError(chkAErr);

    const { data: leakedCheckins } = await clientC
      .from('loan_checkins')
      .select('*')
      .eq('loan_id', createdLoanId);
    assert.equal(leakedCheckins?.length ?? 0, 0, 'User C must NOT read loan_checkins of User A/B');

    const { error: directChkHack } = await clientC.from('loan_checkins').insert({
      loan_id: createdLoanId,
      phase: 'pickup',
      user_id: userC.data.user.id,
    });
    assert.ok(directChkHack, 'User C must NOT insert directly into loan_checkins');

    const { error: earlyNoShowErr } = await clientA.rpc('report_handover_no_show', {
      p_loan_id: createdLoanId,
      p_phase: 'pickup',
    });
    assert.ok(earlyNoShowErr, 'No-show report MUST fail before grace window elapses');

    // 9. Cross-user Loans, Chat, Notifications, Wishlists & Reports Isolation + Loan State Machine
    const { data: leakedLoan } = await clientC.from('loans').select('*').eq('id', createdLoanId);
    assert.equal(leakedLoan?.length ?? 0, 0, 'User C must NOT read User A/B loan');

    const { error: msgErrA } = await clientA.from('loan_messages').insert({
      loan_id: createdLoanId,
      sender_id: userA.data.user.id,
      body_masked: 'Call me 1234567890 or mail@example.invalid',
    });
    assert.ifError(msgErrA);

    const { data: leakedChat } = await clientC
      .from('loan_messages')
      .select('*')
      .eq('loan_id', createdLoanId);
    assert.equal(leakedChat?.length ?? 0, 0, 'User C must NOT read User A/B loan_messages');

    const { data: leakedNotifs } = await clientC
      .from('notifications')
      .select('*')
      .eq('user_id', userA.data.user.id);
    assert.equal(leakedNotifs?.length ?? 0, 0, 'User C must NOT read User A notifications');

    const { data: leakedWish } = await clientC
      .from('wishlists')
      .select('*')
      .eq('user_id', userA.data.user.id);
    assert.equal(leakedWish?.length ?? 0, 0, 'User C must NOT read User A wishlists');

    const { error: invalidTransition } = await clientA.rpc('transition_loan_status', {
      p_loan_id: createdLoanId,
      p_next_status: 'returned',
      p_reason: 'skip pickup',
    });
    assert.ok(invalidTransition, 'Invalid loan transition accepted -> returned MUST fail');

    // 10. Accountability Phases 3-6 Isolation: Sanctions, Disputes, Extensions & Non-Admin RPC Blocks
    const { data: leakedSanctions } = await clientC
      .from('sanctions')
      .select('*')
      .eq('user_id', userA.data.user.id);
    assert.equal(leakedSanctions?.length ?? 0, 0, 'User C must NOT read User A sanctions');

    const { data: leakedDisputes } = await clientC
      .from('loan_disputes')
      .select('*')
      .eq('loan_id', createdLoanId);
    assert.equal(leakedDisputes?.length ?? 0, 0, 'User C must NOT read User A/B loan_disputes');

    const { data: leakedExtensions } = await clientC
      .from('loan_extensions')
      .select('*')
      .eq('loan_id', createdLoanId);
    assert.equal(leakedExtensions?.length ?? 0, 0, 'User C must NOT read User A/B loan_extensions');

    const { data: leakedAudit } = await clientA.from('admin_audit_logs').select('*').limit(1);
    assert.equal(leakedAudit?.length ?? 0, 0, 'Non-admin User A must NOT read admin_audit_logs');

    const { error: nonAdminPolicyErr } = await clientA.rpc('admin_update_policy_config', {
      p_key: 'max_active_borrows',
      p_value_json: 99,
      p_reason: 'non-admin tamper attempt',
    });
    assert.ok(nonAdminPolicyErr, 'Non-admin MUST NOT update policy_config');

    const { error: nonAdminDisputeErr } = await clientA.rpc('admin_decide_dispute', {
      p_dispute_id: createdLoanId,
      p_outcome: 'no_fault',
      p_fault_party: 'none',
      p_decision_reason: 'non-admin tamper attempt',
    });
    assert.ok(nonAdminDisputeErr, 'Non-admin MUST NOT call admin_decide_dispute');

    const { data: trustStats, error: trustErr } = await clientA.rpc('get_public_trust_stats', {
      p_user_ids: [userB.data.user.id],
    });
    assert.ifError(trustErr);
    if (Array.isArray(trustStats) && trustStats[0]) {
      assert.ok(!('email' in trustStats[0]), 'get_public_trust_stats must NOT expose email');
      assert.ok(!('room_number' in trustStats[0]), 'get_public_trust_stats must NOT expose room_number');
    }

    console.log('ALL LIVE RLS, STORAGE & ACCOUNTABILITY PHASE 1-6 ISOLATION CHECKS PASSED!');
  } finally {
    if (uploadedHandoverPath) {
      await adminClient.storage.from('handover-photos').remove([uploadedHandoverPath]);
    }
    createdLoanId = null; // Cleaned via FK cascade when auth users are deleted cleanly below
    for (const uid of createdIds) {
      await adminClient.auth.admin.deleteUser(uid);
    }
  }
}

main().catch((err) => {
  console.error('RLS verification failed:', err);
  process.exit(1);
});
