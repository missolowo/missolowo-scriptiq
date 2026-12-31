-- APPLIED 31 December 2026, 06:24 UTC. An urgent repair of my own mistake.
--
-- WHAT HAPPENED
--
-- 30 Dec 15:17 UTC  subscription_status and subscription_plan dropped from
--                   public.users (20261230164500).
-- 30 Dec 16:30 UTC  a filmmaker tries to create an account. It fails with
--                   "Database error saving new user". She tries seven times
--                   in eighty seconds, waits a quarter of an hour, tries once
--                   more at 16:45, and gives up.
-- 31 Dec 06:24 UTC  this.
--
-- Signups were dead for fourteen hours. The Postgres log says the same thing
-- eight times: column "subscription_status" of relation "users" does not
-- exist (SQLSTATE 42703).
--
-- WHY
--
-- handle_new_user_signup() runs on auth.users for every signup and named
-- both columns in its INSERT. Dropping them broke it.
--
-- Before dropping I checked the code, the views, the policies and the
-- indexes, and wrote into that migration: "No function, no page, no policy,
-- no view and no index references either one." The claim about functions was
-- false. I had grepped the repository, and a trigger function does not live
-- in the repository — it lives in the database. I treated "nothing in the
-- repo references it" as "nothing references it", and the one place I did not
-- look was the place that mattered.
--
-- Checking took one query. It is written down in supabase/README.md now, as
-- a step that has to happen before any column is dropped.
--
-- THE REPAIR
--
-- The two columns are removed from the INSERT and nothing else changes: the
-- credit grant, the admin branch, the film_role copy and the ON CONFLICT
-- clause are all exactly as they were.
--
-- Verified by firing the real trigger inside a transaction that was then
-- rolled back: name, film_role, role=free, credits=3, and the opening credit
-- ledger entry all correct. Nothing persisted — 80 accounts and 82 ledger
-- rows before and after.
--
-- Nobody was left half-created. The whole signup transaction rolls back when
-- the trigger raises, so there is no orphaned auth row for the person who
-- tried; she can sign up now with the same address and nothing to clean up
-- first.

create or replace function public.handle_new_user_signup()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
DECLARE
  starting_credits INTEGER;
  assigned_role    TEXT;
BEGIN
  SELECT value::INTEGER INTO starting_credits
  FROM public.config
  WHERE key = 'free_credits';

  IF starting_credits IS NULL THEN
    starting_credits := 3;
  END IF;

  IF NEW.email IN ('missolowoai@gmail.com', 'omoyeni38@gmail.com') THEN
    assigned_role    := 'admin';
    starting_credits := 999999;
  ELSE
    assigned_role := 'free';
  END IF;

  INSERT INTO public.users (
    id,
    email,
    full_name,
    film_role,
    role,
    credits_remaining
  )
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(
      NEW.raw_user_meta_data->>'full_name',
      NEW.raw_user_meta_data->>'name',
      'Filmmaker'
    ),
    -- Signup collects this and it was being discarded: the value sat in
    -- auth metadata and nothing copied it across.
    NEW.raw_user_meta_data->>'film_role',
    assigned_role,
    starting_credits
  )
  ON CONFLICT (email) DO UPDATE SET
    id                  = EXCLUDED.id,
    film_role           = COALESCE(EXCLUDED.film_role, public.users.film_role),
    role                = assigned_role,
    credits_remaining   = starting_credits;

  RETURN NEW;
END;
$function$;
