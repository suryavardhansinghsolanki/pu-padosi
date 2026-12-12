<!-- Codex signature: OpenAI Codex static review, 2026-12-12. This is the only file added for this review; no application code was changed. -->

# PU Padosi — Static Code Review

**Review date:** 2026-12-12  
**Scope:** Application source, Supabase migrations, helper scripts, and the documented security requirements.  
**Method:** Read-only static inspection. No source, configuration, or existing documentation was edited. No tests, build, or live Supabase requests were run, as requested.

The numbered items below are actionable findings, ordered roughly by impact. “High” means it can block login, bypass an important authorization rule, or expose/alter user data. “Medium” means a meaningful integrity, privacy, or verification gap.

## Numbered findings

1. **High — Student OTP length conflicts with the Supabase setting shown in your screenshot.**  
   The app validates exactly six digits in `src/lib/validation.ts:20-23`, limits the input to six in `src/pages/LoginPage.tsx:273-282`, and submits that value in `src/contexts/AuthContext.tsx:145-161`. Your Supabase Email settings screenshot shows an OTP length of **8**. If the deployed project still uses 8, students cannot enter the full code and verification will fail. Align the Supabase OTP length and app to the same value before testing login.

2. **High — An offer can attach a listing owned by someone else.**  
   `supabase/migrations/0003_phase3_requests_offers.sql:243-255` permits an offer for any open request but does not verify that `listing_id` belongs to `lender_id` or is available/visible. The Phase 4 acceptance RPC trusts those fields and creates the loan with them at `supabase/migrations/0004_phase4_loans_qr_reminders.sql:255-324`. A user can therefore offer another user's listing; accepting that offer can create a loan naming the offerer as lender and mark the other user's listing unavailable. Check listing ownership, visibility, availability, and block status in the database when accepting the offer (and when inserting it).

3. **High — Borrowers can directly rewrite or delete request lifecycle records.**  
   The borrower update and delete policies are broad in `supabase/migrations/0003_phase3_requests_offers.sql:204-224`. The write trigger at `:42-71` only protects `borrower_id`; it does not restrict `status` or `accepted_offer_id`. A borrower can use the table API to set a request to `accepted`/`fulfilled`, assign an unrelated accepted offer, or delete a request after acceptance. Deletion cascades to offers (`:76-85`) and clears the linked loan's `request_id` (`supabase/migrations/0004_phase4_loans_qr_reminders.sql:26-30`). Restrict lifecycle changes to validated RPCs and allow only the intended open-to-cancelled borrower action.

4. **High — Listing-photo access ignores whether the listing is visible, and deletion leaves the objects in storage.**  
   The `listing-photos` read policy grants every verified campus user access to every object in the bucket at `supabase/migrations/0002_phase2_listings_wishlist.sql:190-197`; it does not connect an object path to a visible listing. Listing/account deletion only soft-deletes listing rows (`src/lib/listings.ts:210-217`, `supabase/migrations/0007_phase7_privacy_account_deletion.sql:42-47`) and does not remove the stored files. Consequently, hidden or deleted listings' images can remain readable by campus users who know or enumerate the paths. Tie storage reads to a non-deleted, non-hidden listing and define/delete orphaned objects as part of listing/account deletion.

5. **High — Handover RPCs trust arbitrary photo-path strings and allow evidence replacement.**  
   `save_handover_photo` checks only that the path is non-empty, then writes it directly (`supabase/migrations/0004_phase4_loans_qr_reminders.sql:491-545`). `confirm_handover_qr` likewise accepts any non-empty borrower path and only checks that the lender path is non-null (`:640-743`). The storage upload policy does restrict uploads to loan participants (`:986-998`), but these RPCs do not confirm that the referenced file exists in the correct loan/phase/participant folder. `save_handover_photo` also overwrites a participant's recorded path after confirmation. Validate object ownership/path and phase, and prevent replacing confirmed evidence.

6. **Medium — A block made after a request/offer does not stop acceptance.**  
   The block guard runs only when an offer is inserted (`supabase/migrations/0006_phase6_chat_reports_admin.sql:32-58`), and the listing-loan RPC checks blocking only when the request is first created (`:85-99`). The loan-acceptance RPCs in migrations 0004 (`:219-325`) and 0004's state transition (`:382-401`) do not re-check for a block. If either user blocks the other after a request or offer is created, the other party can still accept and progress the loan/QR handover even though chat is disabled. Re-check blocks at every acceptance transition.

7. **High — The demo seeder has a public fallback password.**  
   `scripts/seed-demo.mjs:83-103` defaults `DEMO_SEED_PASSWORD` to the literal `DemoPadosi@2026` and creates or reuses the demo accounts with that password. If this seeder is run against production, anyone who reads the repository can sign in as those users and act through their accounts. Require an explicit password from a local secret/environment variable with no committed fallback, and do not seed reusable demo accounts in production.

8. **Medium — Admin access to private profiles is not audit-logged as the specification requires.**  
   The project overview promises audit-logged access to the student directory and account details. However, `src/lib/admin.ts:36-40` reads whole profile rows (including email and room number), and the admin branch of the profile SELECT policy permits access to all rows (`supabase/migrations/0001_phase1_auth_onboarding.sql:433-441`). The migrations contain no audit record for those reads. Add an audited access path or update the stated requirement/privacy documentation to match the actual access model.

9. **Medium — The live RLS script claims a Storage test that it does not perform.**  
   `scripts/verify-rls.mjs:2-9` says it proves a third user cannot access another loan's handover photos, but the script only creates two users and checks domain rejection, profile isolation, role escalation, direct Karma writes, and the public profile view (`:49-146`). It never creates a third user, uploads a handover photo, or requests that object's URL. The Playwright borrow-cycle test also uses mocked Supabase routes (`e2e/borrow-cycle.spec.ts:24-79, 422-427`), so it cannot validate the live SQL/Storage policies. Add an actual cross-user Storage check before treating Storage isolation as verified.

## Dashboard checks related to the current login error

- The app sends OTP requests through Supabase Auth and displays the returned error (`src/contexts/AuthContext.tsx:122-140`). SMTP credentials, provider restrictions, Supabase rate limits, and Auth logs are dashboard-side and cannot be confirmed from this repository.
- Verify in Resend/Supabase that the configured sender is authorized to send to student addresses. Enter SMTP passwords directly in the provider dashboard; do not put them in this repository or share them in chat.
- Confirm the Supabase OTP length matches the app (finding 1), and check Authentication Logs for the exact SMTP failure. No SMTP setting or credential was changed during this review.

## Review limits

This report identifies issues visible from the checked-in source and the screenshots you supplied. It does not establish which migrations are currently applied to your Supabase project, verify live RLS/storage policies, confirm the current SMTP provider response, or prove runtime behavior. No findings have been fixed; this file is for your review before you give the next instruction.
