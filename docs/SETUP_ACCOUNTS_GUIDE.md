# Free Accounts & Keys Setup Guide (Phase 0)

Follow these steps to set up your **100% free-tier** infrastructure for **PU Padosi** and connect every key cleanly.

> **Security Rule:** Copy `.env.example` to `.env.local` and paste keys **only** into `.env.local` (or Vercel Environment Variables). Never commit `.env.local` or paste secret keys into code.

---

## 1. Create a Free GitHub Account & Repo
1. Sign up / log in at [github.com](https://github.com) (Free plan).
2. Create a **Private** or **Public** repository named `pu-padosi`.
3. Once created, link your local repo (we'll push after Phase 0 or Phase 1):
   ```bash
   git remote add origin https://github.com/<YOUR_USERNAME>/pu-padosi.git
   git branch -M main
   git push -u origin main
   ```

---

## 2. Create a Free Resend Account (For Reliable Campus OTP Emails)
Supabase's built-in email server has strict hourly rate limits (~2 emails/hour), so we wire **Resend Free Tier** (3,000 emails/month, 100/day) as Supabase Custom SMTP.
1. Sign up at [resend.com](https://resend.com) (Free plan, no card required).
2. Go to **API Keys → Create API Key**:
   - Name: `pu-padosi-supabase-smtp`
   - Permission: **Sending access**
   - Copy the key starting with `re_...` and paste it into `.env.local` as `RESEND_API_KEY`.
3. For testing, Resend's default sender is restricted to your own verified account address. After adding `pupadosi.com`, verify the domain in Resend (**Domains → Add Domain**) and configure its SPF/DKIM DNS records before sending OTPs to campus addresses.

---

## 3. Create a Free Supabase Project
1. Sign up at [supabase.com](https://supabase.com) (Free tier: 2 active projects, 500 MB DB, 1 GB Storage).
2. Click **New Project**:
   - Name: `pu-padosi`
   - Region: **Mumbai (`ap-south-1`)** (lowest latency for Poornima University, Jaipur)
   - Save your **Database Password** in a password manager.
3. Wait ~2 minutes for provisioning, then go to **Project Settings → API**:
   - Copy **Project URL** → paste into `.env.local` as `VITE_SUPABASE_URL`.
   - Copy **anon / public** key → paste into `.env.local` as `VITE_SUPABASE_ANON_KEY`.
   - Copy **service_role** key → paste into `.env.local` as `SUPABASE_SERVICE_ROLE_KEY` *(never prefix with `VITE_`)*.
4. **Configure Resend Custom SMTP in Supabase** (for Phase 1 OTP testing):
   - Go to **Authentication → Providers / Email** or **Project Settings → Authentication → SMTP Settings**.
   - Enable **Custom SMTP**:
     - Host: `smtp.resend.com`
     - Port: `465`
     - Username: `resend`
     - Password: `<YOUR_RESEND_API_KEY>`
     - Sender email: `onboarding@resend.dev` (now) → `noreply@pupadosi.com` (Phase 9 after domain verification)
     - Sender name: `PU Padosi`
5. **Note on Free-Tier Pause:** Supabase pauses free projects after 7 days of inactivity. Open the app the day before any demo!

---

## 4. Create a Free Vercel Account (Hobby Plan)
1. Sign up at [vercel.com](https://vercel.com) using **Continue with GitHub** (Hobby free tier).
2. We will import your `pu-padosi` GitHub repository in **Phase 9** (or earlier if you want preview URLs) and add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_ALLOWED_EMAIL_DOMAIN`, and `VITE_APP_URL` under **Vercel Project Settings → Environment Variables**.

---

## 5. Admin Credentials & Local `.env.local` Setup
1. Copy `.env.example` to `.env.local`:
   ```bash
   cp .env.example .env.local
   ```
2. Set `QR_SIGNING_SECRET` to a random 64-character hex string.
3. Set `ADMIN_SURYA_EMAIL`, `ADMIN_SURYA_INITIAL_PASSWORD`, `ADMIN_SAKSHI_EMAIL`, and `ADMIN_SAKSHI_INITIAL_PASSWORD` in `.env.local` (never commit `.env.local`), and change the default passwords immediately after first login.

---

## 6. Optional: Official Poornima University Logo & Campus Photo Files
We created a clean Navy & Gold crest SVG (`public/pu-padosi-crest.svg`) and PWA icons (`public/icons/`). If you have official PNG/JPG files for the Poornima University logo, crest, or campus building photo, place them in `public/assets/` (e.g., `public/assets/pu-logo.png`, `public/assets/pu-campus.jpg`) and let me know in Phase 1 so the Login/Splash/Profile screens use them directly.
