/**
 * KASHE DATABASE LAYER
 * Supabase (Postgres) — persistent across all Vercel restarts.
 * Drop-in replacement for NeDB with identical API surface.
 *
 * Setup:
 * 1. Go to supabase.com → New project (free)
 * 2. Settings → API → copy Project URL and anon/service_role key
 * 3. Add to Vercel env vars:
 *    SUPABASE_URL=https://xxxx.supabase.co
 *    SUPABASE_SERVICE_KEY=eyJ...  (service_role key — server only)
 * 4. Run the SQL schema below in Supabase SQL editor once
 */

import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY  // service_role for server-side only
);

export default supabase;

/* ─── SUPABASE SCHEMA — paste this into Supabase SQL editor ───────────
Run once. Creates all tables with proper indexes and constraints.

create table if not exists merchants (
  id uuid primary key default gen_random_uuid(),
  merchant_id text unique not null,
  business_name text not null,
  owner_name text,
  email text unique not null,
  phone text unique not null,
  type text default 'retail',
  location text default 'Gambia',
  password_hash text not null,
  kyc_status text default 'pending',
  kyc_tier int default 1,
  status text default 'active',
  features jsonb default '{"dynamicQR":true,"staticQR":true,"ussd":true,"creditEligible":false}',
  static_qr_url text,
  static_pay_url text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists consumers (
  id uuid primary key default gen_random_uuid(),
  consumer_id text unique not null,
  phone text unique not null,
  name text default 'Kashe User',
  pin_hash text,
  kyc_tier int default 1,
  status text default 'active',
  created_at timestamptz default now()
);

create table if not exists wallets (
  id uuid primary key default gen_random_uuid(),
  owner_id text unique not null,
  balance numeric(12,2) default 0,
  pending_balance numeric(12,2) default 0,
  lifetime_in numeric(12,2) default 0,
  lifetime_out numeric(12,2) default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists transactions (
  id uuid primary key default gen_random_uuid(),
  txn_id text unique not null,
  type text not null,
  method text,
  from_id text,
  to_id text,
  merchant_id text,
  consumer_id text,
  consumer_name text,
  consumer_phone text,
  bill_id text,
  amount numeric(12,2) not null,
  fee numeric(12,2) default 0,
  net numeric(12,2),
  reference text,
  invoice_ref text,
  bank_account text,
  status text default 'PENDING',
  created_at timestamptz default now(),
  settled_at timestamptz
);

create table if not exists bills (
  id uuid primary key default gen_random_uuid(),
  bill_id text unique not null,
  merchant_id text not null,
  merchant_name text,
  merchant_type text,
  items jsonb,
  amount numeric(12,2) not null,
  currency text default 'GMD',
  reference text,
  bill_type text default 'standard',
  split_enabled boolean default false,
  tip_enabled boolean default false,
  status text default 'PENDING',
  expires_at timestamptz,
  pay_url text,
  qr_data_url text,
  txn_id text,
  paid_at timestamptz,
  created_at timestamptz default now()
);

create table if not exists advances (
  id uuid primary key default gen_random_uuid(),
  advance_id text unique not null,
  merchant_id text not null,
  principal numeric(12,2),
  fee numeric(12,2),
  repayment_amount numeric(12,2),
  repaid numeric(12,2) default 0,
  status text default 'PENDING',
  purpose text,
  admin_note text,
  approved_by text,
  created_at timestamptz default now(),
  due_date timestamptz,
  approved_at timestamptz
);

create table if not exists menu_items (
  id uuid primary key default gen_random_uuid(),
  merchant_id text not null,
  name text not null,
  price numeric(10,2) not null,
  category text default 'General',
  active boolean default true,
  created_at timestamptz default now()
);

create table if not exists suppliers (
  id uuid primary key default gen_random_uuid(),
  merchant_id text not null,
  name text not null,
  kashe_id text,
  phone text,
  amount_due numeric(12,2) default 0,
  due_days int,
  created_at timestamptz default now()
);

create table if not exists admins (
  id uuid primary key default gen_random_uuid(),
  admin_id text unique not null,
  email text unique not null,
  name text,
  password_hash text not null,
  role text default 'staff',
  created_at timestamptz default now()
);

-- Performance indexes
create index if not exists idx_transactions_merchant on transactions(merchant_id);
create index if not exists idx_transactions_created on transactions(created_at desc);
create index if not exists idx_bills_merchant on bills(merchant_id);
create index if not exists idx_advances_merchant on advances(merchant_id);
create index if not exists idx_menu_merchant on menu_items(merchant_id);

-- Insert default admin (change password immediately!)
insert into admins (admin_id, email, name, password_hash, role)
values (
  'ADM-001',
  'admin@kashe.gm',
  'Kashe Admin',
  '$2a$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxMQJqhN8/LewFchIY8IEpD6Bi6',  -- password: kashe2026
  'superadmin'
) on conflict do nothing;

─────────────────────────────────────────────────────────────────── */
