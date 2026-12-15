# Tools, Libraries, APIs & AI Disclosure (`TOOLS_USED.md`)

> Maintained per Hackathon Rules 17 & 21 for complete transparency.

## 1. Frontend Stack
| Tool / Library | Purpose | License / Cost |
| :--- | :--- | :--- |
| **React 19** + **React DOM** | Component UI library | MIT (Free) |
| **TypeScript (~5.7)** | Static type checking (`strict: true`) | Apache-2.0 (Free) |
| **Vite 6** | Dev server & production bundler | MIT (Free) |
| **vite-plugin-pwa** | Installable Progressive Web App & service worker | MIT (Free) |
| **Tailwind CSS 3** | Utility-first responsive styling (mobile + desktop) | MIT (Free) |
| **React Router 7** | Client-side routing across screens | MIT (Free) |
| **Lucide React** | Clean UI iconography | ISC (Free) |
| **Zod** | Client-side schema & `@poornima.edu.in` validation | MIT (Free) |

## 2. Campus Features & Utilities
| Tool / Library | Purpose | License / Cost |
| :--- | :--- | :--- |
| **`qrcode`** | Generate 2-minute signed handover QR codes | MIT (Free) |
| **`html5-qrcode`** | Browser camera QR scanning at pickup & return | Apache-2.0 (Free) |
| **`browser-image-compression`** | Client-side photo compression (`<= ~300 KB`) before upload | MIT (Free) |

## 3. Backend, Auth, Email & Hosting (100% Free Tier)
| Service | Purpose | Tier |
| :--- | :--- | :--- |
| **Supabase (`@supabase/supabase-js`)** | Email OTP Auth, Postgres DB, RLS, Storage, Realtime, Edge Functions | Free Tier |
| **Resend** | Custom SMTP for reliable `@poornima.edu.in` OTP delivery | Free Tier |
| **Vercel** | Static/SPA HTTPS hosting + custom domain (`pupadosi.com`) | Hobby Free Tier |
| **GitHub** | Source control & CI/deploy trigger | Free Tier |

## 4. Testing, Linting & Quality Tooling
| Tool | Purpose |
| :--- | :--- |
| **ESLint 9** + `typescript-eslint` | Static code quality & React hooks linting |
| **Vitest** + **React Testing Library** + **jsdom** | Unit and component testing |
| **Playwright (`@playwright/test`)** | Two-user end-to-end borrow cycle verification (desktop + mobile) |
| **Custom Static, Secret & RLS Audits** (`scripts/security-audit.mjs`, `scripts/git-secret-guard.mjs`, `scripts/verify-rls.mjs`) | Secret/XSS bundle scanning, pre-commit/pre-push Git privacy hooks (`.githooks/`), and live two-user/anon Postgres + Storage RLS isolation checks |
| **Client Image Metadata Sanitizer** (`src/lib/imageMetadata.ts`) | Zero-dependency Canvas re-encode + binary JPEG/PNG EXIF/GPS segment stripping on all uploads |

## 5. AI Tools Used (Hackathon Rules 17 & 21)
- **Claude (R&D Report & Architecture Input):** Used during problem research (`Community Resource Sharing: R&D Report`) and available for repo handoff via `CLAUDE.md`.
- **Antigravity / Gemini AI Coding Assistant:** Used for phased architecture design, TypeScript/React/SQL implementation, test generation, and documentation.
- **Multi-Agent Continuity:** `AI_HANDOFF.md`, `AGENTS.md`, `CLAUDE.md`, `docs/PROGRESS.md`, `docs/ACCOUNTABILITY_DESIGN.md`, and `docs/ARCHITECTURE.md` maintained across Core Phases 0–8, Pre-Deploy Hardening, and Accountability Phases 1–7 (`0001`–`0020`).
