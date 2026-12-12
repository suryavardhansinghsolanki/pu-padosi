# PU Padosi — Project Overview & Confirmed Specification

## 1. What Is PU Padosi?
**PU Padosi** (`https://pupadosi.com`) is a free, non-monetary, peer-to-peer (C2C) campus lending and borrowing web application (installable PWA) built exclusively for **Poornima University** students.

### Problem Solved
- **Borrowers** often need items once or for a few days (scientific calculators, lab coats, engineering notes, chargers, sports gear, travel bags) and shouldn't have to buy everything.
- **Lenders** are willing to help classmates/hostelmates, but worry about forgotten returns, damage disputes, awkward follow-ups, and privacy leaks in crowded WhatsApp groups.
- **PU Padosi** replaces buried WhatsApp requests with verified campus identity, request-first + catalog discovery, QR-verified handovers with before/after condition photos, automatic return reminders, and Karma incentives.

---

## 2. Confirmed Campus Reference Data (Seed Tables)

### A. Living Zones (`zones` table)
- Boys Hostel H-1
- Boys Hostel H-2
- Boys Hostel H-3
- Boys Hostel H-4
- Girls Hostel G-1
- Girls Hostel G-2
- Day Scholar

### B. Faculties & Programs (`departments` table)
1. **Faculty of Computer Science & Engineering:** B.Tech, BCA, MCA, Ph.D.
2. **Faculty of Engineering & Technology:** B.Tech, M.Tech, Ph.D.
3. **Faculty of Planning & Architecture:** B.Arch., M.Plan., Ph.D.
4. **Faculty of Design & Arts:** B.Sc, BA Performing Arts – Dance/Theatre/Music, B.Des (FTD), B.Des (ID), BVA, M.Des (ID & PD), MVA, BA JMC, MA JMC, Ph.D.
5. **Faculty of Management & Commerce:** B.Com, BBA, MBA, Ph.D.
6. **Poornima Institute of Hotel Management:** PIHM
7. **Faculty of Science & Humanities:** B.Sc, BA, Ph.D.
8. **Faculty of Public Health:** MPH, Ph.D.
9. **Faculty of Innovation, Research & Entrepreneurship:** B.Com, BBA, MBA

### C. Public Meetup Points (`meetup_points` table)
- Main Gate Hub
- Central Library
- Academic Block Reception
- Hostel Reception
- Food Court/Canteen

---

## 3. Authentication, Roles & RBAC Model

### Campus Domain Lock (`@poornima.edu.in`)
- Only emails ending strictly in `@poornima.edu.in` (lowercased and trimmed) can sign up, sign in, or access any data.
- Enforced at **three layers**:
  1. Client-side validation (`zod` + helper)
  2. Supabase Auth pre-signup/trigger enforcement
  3. Postgres Row Level Security (RLS) on every table

### Role-Based Access Control (RBAC)
| Role | Who | Capabilities & Access Scope |
| :--- | :--- | :--- |
| **`student`** | Any verified `@poornima.edu.in` student after onboarding | Sees **only their own** private profile data (`email`, `room_number`). Sees public profile fields (`display_name`, `year_label`, `department`, `zone`, `karma_balance`, `badges`) of other verified students. Can list items, post requests, offer items, borrow via QR handover, chat in active loans, report/block users, and delete their own account. |
| **`admin`** | Campus administrators provisioned through the local admin seed script | Everything a student can do **plus** access to the **Admin Portal**: view full student directory & account details (with audit-logged access), review reports, hide violating listings, resolve disputes (`-15` Karma ruling), suspend/unsuspend users, and manage `zones`, `departments`, and `meetup_points`. |

> **Security Note on Admin Passwords:** Default admin credentials must be configured only in `.env.local` / Supabase Auth during bootstrap and changed immediately after first login. Never commit passwords into code or Markdown.

---

## 4. Core Features & Rules

1. **Onboarding ("Campus Verification", < 30s):**
   - Display name, Year pill (`1st Year`, `2nd Year`, `3rd Year`, `4th Year`, `PG / PhD`), Living Zone (`zones`), Faculty/Department (`departments`), optional private `room_number`, admission year auto-suggested from email prefix (e.g., `2024...`), 18+ confirmation, Terms/Privacy consent.
   - Starter banner: *"Welcome! You start with 50 Karma Credits. List 1 item to earn +25."*
2. **Listings & Prohibited Items:**
   - Categories: `Books & Notes`, `Electronics`, `Stationery`, `Lab Equipment`, `Sports`, `Hostel Essentials`, `Other`.
   - Up to 3 compressed photos (`browser-image-compression`, <= ~300 KB each).
   - **Prohibited items (blocked & shown in UI):** Money, medicines, weapons, vehicles, gas cylinders, ID documents.
3. **Explore & Wishlist:** Search, category pills, zone/department filters, "Available" status badges, bookmarks.
4. **Ask-First Requests & Offers:** Borrowers post time-windowed needs; members see live updates (Supabase Realtime) and offer to help.
5. **Loan State Machine:** `requested -> accepted -> handed_over -> returned`, plus `rejected`, `cancelled`, `overdue`, `disputed`. Enforced by Postgres functions; one item cannot be in two active loans simultaneously.
6. **QR Handover & Condition Photos:** Lender shows single-use, server-signed QR (2-min expiry); borrower scans (`html5-qrcode`); both upload condition photo; server timestamp saved. Repeated at return.
7. **Per-Loan Chat & Privacy Masking:** Unlocked only after loan acceptance; read-only after close; auto-masks phone numbers and emails typed in messages.
8. **Karma Ledger (Append-Only, Server-Computed):**
   - `+50` onboarding starter
   - `+25` each for first 2 listings (lifetime cap 2; reversed if deleted within 7 days without being lent)
   - `+10` completed lend (lender)
   - `+5` on-time return (borrower), `-5` late return, `-15` dispute ruled against user
   - Friendly non-blocking nudge if 3+ borrows with 0–1 listings
   - Badges: `On-Time Streak: N`, `First Lend`, `Trusted Lender`, `Top Contributor`
9. **India DPDP-Aware Privacy & Account Deletion:** Plain-language Privacy & Terms pages, 18+ gate, and user self-deletion removing personal data while keeping anonymised loan integrity records.

---

## 5. Branding & Visual Theme
- **Brand Name:** PU Padosi (Poornima University)
- **Palette:** Poornima Deep Navy (`#0D2B6B` / `#133682`), Campus Gold (`#F5B700` / `#FACC15`), Clean Surface (`#F6F8FC`), White Cards (`#FFFFFF`).
- **Assets:** Crest SVG included in `public/pu-padosi-crest.svg`; official Poornima logo/campus photo files can be dropped into `public/assets/` if provided.
- **Responsive:** Mobile-first bottom nav (`Home`, `Explore`, `+`, `Chat`, `Profile`) + clean desktop layout + footer line on every page.
