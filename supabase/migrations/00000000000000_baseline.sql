-- Missolowo Slate — baseline schema
--
-- The shape of the database as it stands on 30 December 2026, written down
-- because until today it existed in exactly one place: Supabase's own
-- migration history. Nothing in this repository said what a breakdown row
-- looks like, which columns carry a run stamp, or which tables a filmmaker
-- can read her own rows from. If the project were lost there was no second
-- copy to rebuild from, and no way to review a schema change in a pull
-- request alongside the code that depends on it.
--
-- This file is generated FROM the live database and then applied to an empty
-- Postgres 16 to check that it actually builds — it is not a description of
-- what the schema was meant to be.
--
-- It carries structure only: no rows, no keys, no customer data. Table and
-- column names are already visible in the code that queries them.
--
-- Row-level security is enabled on every table and the policies are included.
-- They are the thing most worth reviewing here: they are what stands between
-- one filmmaker's screenplay and another's.

set client_min_messages = warning;


create table if not exists public.breakdowns (
  id uuid default gen_random_uuid() not null,
  user_id uuid,
  title text,
  script_language text,
  output_language text,
  scenes jsonb,
  character_breakdown jsonb,
  outline_schedule jsonb,
  production_elements jsonb,
  total_scenes integer,
  credits_used integer default 1,
  created_at timestamp with time zone default now(),
  production_id uuid,
  constraint breakdowns_pkey PRIMARY KEY (id),
  constraint breakdowns_production_id_key UNIQUE (production_id)
);

create table if not exists public.call_sheets (
  id bigint not null,
  created_at timestamp with time zone default now() not null,
  production_id uuid,
  user_id uuid,
  day_number bigint,
  sheet_data jsonb,
  updated_at timestamp with time zone,
  constraint call_sheets_pkey PRIMARY KEY (id),
  constraint call_sheets_production_day_key UNIQUE (production_id, day_number)
);

create table if not exists public.config (
  key text not null,
  value text not null,
  description text,
  updated_at timestamp with time zone default now(),
  constraint config_pkey PRIMARY KEY (key)
);

create table if not exists public.credit_ledger (
  id bigint not null,
  occurred_at timestamp with time zone default now() not null,
  user_id uuid not null,
  production_id uuid,
  action text not null,
  delta integer not null,
  balance_before integer,
  balance_after integer not null,
  reason text not null,
  created_at timestamp with time zone default now() not null,
  constraint credit_ledger_arithmetic CHECK (((balance_before IS NULL) OR (balance_after = (balance_before + delta)))),
  constraint credit_ledger_known_action CHECK ((action = ANY (ARRAY['opening_balance'::text, 'breakdown_charge'::text, 'purchase'::text, 'admin_grant'::text, 'adjustment'::text, 'refund'::text]))),
  constraint credit_ledger_pkey PRIMARY KEY (id)
);

create table if not exists public.events (
  id bigserial not null,
  name text not null,
  user_id uuid,
  production_id uuid,
  detail jsonb,
  created_at timestamp with time zone default now() not null,
  constraint events_pkey PRIMARY KEY (id)
);

create table if not exists public.feedback (
  id uuid default gen_random_uuid() not null,
  user_id uuid,
  user_email text default 'anonymous'::text,
  rating integer,
  feedback_text text,
  breakdown_title text,
  feature text default 'script_breakdown'::text,
  created_at timestamp with time zone default now(),
  kind text,
  context jsonb,
  quote_consent boolean,
  quote_consent_at timestamp with time zone,
  quote_credit text,
  constraint feedback_pkey PRIMARY KEY (id),
  constraint feedback_rating_check CHECK (((rating >= 1) AND (rating <= 5)))
);

create table if not exists public.payments (
  id uuid default gen_random_uuid() not null,
  user_id uuid,
  reference text not null,
  amount integer not null,
  currency text default 'NGN'::text,
  status text default 'pending'::text,
  plan text,
  credits_added integer default 0,
  paystack_response jsonb,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  constraint payments_pkey PRIMARY KEY (id),
  constraint payments_reference_key UNIQUE (reference),
  constraint payments_status_check CHECK ((status = ANY (ARRAY['success'::text, 'failed'::text, 'pending'::text, 'suspicious'::text, 'processing'::text, 'crediting'::text, 'credit_failed'::text, 'unmatched_user'::text, 'test_mode'::text])))
);

create table if not exists public.productions (
  production_id uuid not null,
  user_id uuid,
  status text default 'processing'::text,
  charged_at timestamp with time zone,
  created_at timestamp with time zone default now(),
  title text,
  script_text text,
  script_language text,
  output_language text,
  updated_at timestamp with time zone,
  details jsonb,
  constraint productions_pkey PRIMARY KEY (production_id),
  constraint productions_status_check CHECK ((status = ANY (ARRAY['processing'::text, 'completed'::text, 'failed'::text])))
);

create table if not exists public.rate_limits (
  id uuid default gen_random_uuid() not null,
  key text not null,
  ip text not null,
  user_id uuid,
  function_name text not null,
  count integer default 1,
  window_start timestamp with time zone not null,
  created_at timestamp with time zone default now(),
  constraint rate_limits_key_key UNIQUE (key),
  constraint rate_limits_pkey PRIMARY KEY (id)
);

create table if not exists public.schedules (
  id bigint not null,
  created_at timestamp with time zone not null,
  production_id uuid,
  user_id uuid,
  title text,
  start_date text,
  shoot_days bigint,
  schedule_data jsonb,
  updated_at timestamp with time zone,
  constraint schedules_pkey PRIMARY KEY (id),
  constraint schedules_production_id_key UNIQUE (production_id)
);

create table if not exists public.users (
  id uuid not null,
  email text not null,
  full_name text,
  role text default 'free'::text,
  credits_remaining integer default 3,
  credits_used integer default 0,
  language_preference text default 'en'::text,
  is_disabled boolean default false,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  film_role text,
  constraint users_email_key UNIQUE (email),
  constraint users_pkey PRIMARY KEY (id),
  constraint users_role_check CHECK ((role = ANY (ARRAY['free'::text, 'tester'::text, 'paid'::text, 'admin'::text])))
);


-- Foreign keys, after every table exists.

alter table public.breakdowns add constraint breakdowns_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

alter table public.feedback add constraint feedback_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;

alter table public.payments add constraint payments_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

alter table public.productions add constraint productions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

alter table public.rate_limits add constraint rate_limits_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;


-- Indexes that are not already implied by a constraint.

CREATE UNIQUE INDEX credit_ledger_one_charge_per_production ON public.credit_ledger USING btree (production_id) WHERE (action = 'breakdown_charge'::text);

CREATE INDEX credit_ledger_user_time ON public.credit_ledger USING btree (user_id, occurred_at DESC);

CREATE INDEX events_name_time ON public.events USING btree (name, created_at DESC);

CREATE INDEX idx_productions_user ON public.productions USING btree (user_id);

CREATE INDEX idx_rate_limits_key_window ON public.rate_limits USING btree (key, window_start);


-- Row-level security. Enabled on every table.

alter table public.breakdowns enable row level security;

alter table public.call_sheets enable row level security;

alter table public.config enable row level security;

alter table public.credit_ledger enable row level security;

alter table public.events enable row level security;

alter table public.feedback enable row level security;

alter table public.payments enable row level security;

alter table public.productions enable row level security;

alter table public.rate_limits enable row level security;

alter table public.schedules enable row level security;

alter table public.users enable row level security;


-- Policies. The thing most worth reviewing here: they are what
-- stands between one filmmaker's screenplay and another's.
--
-- public.users has SELECT only. Its UPDATE policy was removed on
-- 30 December along with the column grants behind it — see
-- 20261230173000_close_users_update.sql. Four tables (config,
-- credit_ledger, events, rate_limits) carry no policy at all, which with
-- row-level security on means deny-all to clients: only the service key
-- reaches them, which is right for tables nothing but the server touches.

create policy "Service role can insert breakdowns" on public.breakdowns for insert
  with check (true);

create policy "Service role can update breakdowns" on public.breakdowns for update
  using (true)
  with check (true);

create policy "Users can insert own breakdowns" on public.breakdowns for insert
  with check ((auth.uid() = user_id));

create policy "Users can view own breakdowns" on public.breakdowns for select
  using ((auth.uid() = user_id));

create policy "Service role can insert call sheets" on public.call_sheets for insert
  with check (true);

create policy "Service role can select call sheets" on public.call_sheets for select
  using (true);

create policy "Service role can update call sheets" on public.call_sheets for update
  using (true)
  with check (true);

create policy "Users can view own call sheets" on public.call_sheets for select
  using ((auth.uid() = user_id));

create policy "Admins can view feedback" on public.feedback for select
  using ((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::text)))));

create policy "Authenticated users can insert feedback" on public.feedback for insert
  with check ((auth.uid() IS NOT NULL));

create policy "Users can view own payments" on public.payments for select
  using ((auth.uid() = user_id));

create policy "Users can view own productions" on public.productions for select
  using ((auth.uid() = user_id));

create policy "Service role can insert schedules" on public.schedules for insert
  with check (true);

create policy "Service role can select schedules" on public.schedules for select
  using (true);

create policy "Service role can update schedules" on public.schedules for update
  using (true)
  with check (true);

create policy "Users can view own schedules" on public.schedules for select
  using ((auth.uid() = user_id));

create policy "Users can view own data" on public.users for select
  using ((auth.uid() = id));
