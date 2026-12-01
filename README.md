<div align="center">

# Library KPI

**AI-powered KPI library builder for HR teams.**
Turn job descriptions into complete, strategy-aligned Key Performance Indicators in minutes, not days.

[![Live](https://img.shields.io/badge/live-librarykpi.com-2563eb)](https://librarykpi.com)
![React](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178c6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-6-646cff?logo=vite&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20Auth-3ecf8e?logo=supabase&logoColor=white)
![Netlify](https://img.shields.io/badge/Netlify-Functions-00c7b7?logo=netlify&logoColor=white)

[Website](https://librarykpi.com) · [Features](#features) · [Architecture](#architecture) · [Getting started](#getting-started) · [Deployment](#deployment)

</div>

---

## Overview

Library KPI is a SaaS application that helps HR professionals, consultants and managers design KPIs for every role in an organisation. Users describe a role (or upload a job description, or a CSV of roles and tasks), and the platform generates 10–20 KPIs per role with operational definitions, formulas, data sources, measurement frequency, measurement challenges and a recommended scoring scheme.

KPIs can be aligned with the company's own **vision, mission and strategic plans** (e.g. long-term and annual corporate plans), tagged to any level of the **organisation structure**, curated in a personal **KPI library**, and exported to Excel, CSV or PDF.

The product is built for the Indonesian market (Bahasa Indonesia by default, English output available) and is sold on a **token-based, pay-as-you-go** model.

## Features

### KPI generation
- **Three input modes:** free text, uploaded document (PDF/TXT, text extracted in the browser) and **bulk CSV** (many roles in one upload).
- **Two frameworks:** Balanced Scorecard (Financial, Customer, Internal Process, Learning & Growth) or a **general** mode with role-specific performance categories.
- **Strategy-aware:** pick a company and unit, and the AI reads the company's vision, mission, strategy text and the unit's function, then aligns KPIs with strategic objectives.
- **Progressive results:** KPIs stream into the dashboard as soon as each one is complete.
- **Resilient AI pipeline:** an admin-configurable, ordered list of up to three LLMs with automatic fallback, structured JSON output, result validation and recovery of truncated answers.

### Organisation & strategy context
- Per-user **companies** with industry, vision and mission.
- A flexible **org-unit tree** (Directorate › Department › Division › Section …) with free level labels and unit descriptions.
- **Bulk import** of the org structure from CSV or Excel (with preview and downloadable templates).
- **Strategy documents** (long-term plan, annual plan, strategy) stored as plain text and used as generation context.

### KPI library
- Save generated KPIs per role; edit titles and KPIs; revert renamed titles.
- **Tag** entries to a company and unit (one by one or in bulk).
- Filter by role, perspective, KPI type, **company** and **division/section** (a unit includes its sub-units), in role and KPI views.
- Export to **Excel, CSV and PDF**.

### Accounts, tokens & billing
- Email/password authentication, invitations and password setup (Supabase Auth).
- **Token wallet:** free tokens plus paid credit; **1 token per generated role**, charged server-side and automatically refunded if generation fails.
- **Payments** through Mayar (credit balance + webhook) and DOKU.
- **History page:** every token purchase and spend, with one click to reopen the KPIs produced by each generation, even if they were never saved.

### Administration
- User management (create, invite, delete, role and token balance).
- Webhook verification log for payment events.
- **AI model settings:** choose primary and fallback models from the LLM router, with a built-in model test that runs the real pipeline without charging tokens.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite 6, Tailwind CSS, lucide-react |
| Documents | pdfjs-dist (PDF text extraction), SheetJS `xlsx` (Excel/CSV), jsPDF |
| Backend API | Netlify Functions (TypeScript), including background functions for long-running AI jobs |
| AI | OpenAI-compatible LLM router (multi-provider), JSON-schema structured output, streaming |
| Database & auth | Supabase (PostgreSQL with Row Level Security, Auth, Edge Functions on Deno) |
| Payments | Mayar, DOKU |
| Email | Resend (via Supabase Edge Function) |
| Hosting | Netlify (static site + functions) |

## Architecture

```mermaid
flowchart LR
    U[Browser<br/>React SPA] -- Supabase JS<br/>anon key + user JWT --> DB[(Supabase Postgres<br/>RLS)]
    U -- POST /api/generate-kpis --> G[Netlify Function<br/>generate-kpis]
    G -- spend_tokens RPC<br/>service role --> DB
    G -- start job --> W[Background Function<br/>generate-kpis-worker]
    W -- chat/completions<br/>stream --> R[LLM Router]
    W -- partial + final result<br/>or refund --> DB
    U -- poll own kpi_jobs row --> DB
    U -- Edge Functions --> E[Supabase Edge Functions<br/>payments, users, email]
    E --> P[Mayar / DOKU / Resend]
```

**How a generation works**

1. The browser sends the role input (and optional company/unit) to `/api/generate-kpis` with the user's Supabase session token.
2. The function verifies the session, builds the organisation context from the user's own data, **deducts one token** in a locked database transaction and creates a `kpi_jobs` row.
3. A Netlify **background function** (up to 15 minutes) calls the configured models in order, streams the answer, writes completed KPIs to the job row as they appear, and validates the final result. If every model fails, the token is refunded.
4. The browser polls its job row (readable only by its owner) and renders KPIs progressively.

**Security model**

- All secrets (LLM router key, Supabase service role key, payment keys) live only in server-side environment variables. Only `VITE_*` variables reach the browser bundle, and only the public Supabase URL and anon key are allowed there.
- Every table uses **Row Level Security**. Users can read their own token balance but cannot modify it; balances change only through server-side `SECURITY DEFINER` functions (`spend_tokens`, `refund_spend`, `record_mayar_balance`) executable by the service role.
- Admin endpoints verify the caller with the `is_admin()` database function.

## Getting started

### Prerequisites

- Node.js 20+ and npm
- A [Supabase](https://supabase.com) project
- An OpenAI-compatible LLM router or provider API key
- [Netlify CLI](https://docs.netlify.com/cli/get-started/) (used through `npx`) to run the serverless functions locally
- Optional: [Supabase CLI](https://supabase.com/docs/guides/cli) for migrations and Edge Functions

### 1. Install

```bash
git clone https://github.com/idur/KPI-AI-Generated-New.git
cd KPI-AI-Generated-New
npm install
```

### 2. Configure environment variables

Copy the example file and fill in your values:

```bash
cp .env.example .env.local
```

| Variable | Where | Description |
|---|---|---|
| `VITE_SUPABASE_URL` | browser | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | browser | Supabase anon (public) key |
| `SUPABASE_URL` | Netlify functions | Supabase project URL |
| `SUPABASE_ANON_KEY` | Netlify functions | Supabase anon key (used to verify user sessions) |
| `SUPABASE_SERVICE_ROLE_KEY` | Netlify functions | Service role key (token spend/refund, job storage). **Never expose to the browser.** |
| `ROUTER_API_KEY` | Netlify functions | API key for the LLM router |
| `ROUTER_BASE_URL` | Netlify functions | Optional. OpenAI-compatible base URL (defaults to the project's router) |

> [!WARNING]
> Never put secrets in a `VITE_*` variable: Vite inlines them into the public JavaScript bundle. After `npm run build`, check that `dist/` contains no service role key or API key.

Supabase Edge Functions read their own secrets (set them with `supabase secrets set` or in the dashboard): `MAYAR_API_KEY`, `MAYAR_WEBHOOK_SECRET`, `MAYAR_PRODUCT_ID`, `MAYAR_MEMBERSHIP_TIER_ID`, `DOKU_CLIENT_ID`, `DOKU_SECRET_KEY`, `RESEND_API_KEY`.

### 3. Set up the database

Apply the SQL migrations in `supabase/migrations/` in filename order, either with the Supabase CLI or by running them in the Supabase SQL Editor:

```bash
supabase link --project-ref <your-project-ref>
supabase db push
```

Then make your first user an administrator:

```sql
update public.user_tokens set role = 'admin' where email = '<your-email>';
```

### 4. Run locally

Run Vite together with the Netlify Functions (required for KPI generation and the admin AI settings):

```bash
npx netlify-cli dev --port 8888 --target-port 3000 --command "npx vite --port 3000 --strictPort"
```

Open http://localhost:8888. For UI-only work without the API, `npm run dev` starts Vite alone on port 3000.

## Deployment

The app deploys to **Netlify** from the Git repository:

- Build command: `npm run build`, publish directory: `dist` (see `netlify.toml`).
- Netlify Functions in `netlify/functions/` are deployed automatically. `generate-kpis-worker` runs as a background function.
- Set the server-side variables from the table above in **Site configuration → Environment variables** with the *Functions* scope.

Supabase Edge Functions are deployed separately:

```bash
supabase functions deploy <function-name>
```

Admin AI settings (model order) are stored in the `app_settings` table and can be changed at runtime from **Admin → AI Model**, without a redeploy.

## Project structure

```
├── App.tsx                     # App shell, routing and generator flow
├── components/                 # UI: dashboard, library, history, admin, organisation
├── services/                   # Client services (Supabase, generation, library, org, tokens)
├── netlify/
│   ├── functions/              # Serverless API: generate-kpis, worker, admin endpoints
│   └── lib/                    # Shared server code: prompts, LLM calls, org context
├── supabase/
│   ├── functions/              # Edge Functions: payments, users, email
│   └── migrations/             # Database schema, RLS policies and RPCs
├── public/                     # Static assets, bulk CSV template
└── docs/                       # Additional documentation
```

## CSV templates

**Bulk KPI generation** (`public/template_bulk_jd.csv`): one row per task, grouped by role. The `Unit` column is optional.

```csv
Role,Tugas,Unit
Financial Controller,Menyusun laporan keuangan bulanan,Direktorat Keuangan > Divisi Akuntansi
```

**Organisation structure import** (downloadable from the Organisasi page as Excel or CSV):

```csv
Unit,Level,Deskripsi
Direktorat Keuangan > Divisi Akuntansi,Divisi,Pencatatan dan pelaporan keuangan
```

## Documentation

- [Email system (Resend)](docs/EMAIL_SYSTEM.md)
- [DOKU payment integration](README_DOKU.md)

## Contributing

1. Create a branch from `beta` (the deployed branch).
2. Keep secrets out of the code and out of `VITE_*` variables.
3. Add new database changes as a new timestamped file in `supabase/migrations/`, with RLS enabled for every new table.
4. Run `npx tsc --noEmit` and `npm run build` before opening a pull request.

## License

Proprietary. All rights reserved. This repository is not licensed for redistribution or commercial reuse without the owner's written permission.
