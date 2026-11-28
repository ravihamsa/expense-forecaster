-- FinPlannar — durable companion SMS scan cursor
-- Run this in the Supabase SQL Editor once. It is safe to re-run.
-- Only the numeric provider id / timestamp and a hashed device key are stored;
-- no SMS body, sender, or parsed transaction detail is synced here.

create table if not exists public.companion_scan_state (
  user_id uuid not null references auth.users(id) on delete cascade,
  device_key text not null,
  key text not null,
  value bigint not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, device_key, key)
);

create index if not exists companion_scan_state_user_idx
  on public.companion_scan_state(user_id);

alter table public.companion_scan_state enable row level security;
drop policy if exists "companion_scan_state_select_own" on public.companion_scan_state;
drop policy if exists "companion_scan_state_insert_own" on public.companion_scan_state;
drop policy if exists "companion_scan_state_update_own" on public.companion_scan_state;
drop policy if exists "companion_scan_state_delete_own" on public.companion_scan_state;
create policy "companion_scan_state_select_own" on public.companion_scan_state
  for select to authenticated using (auth.uid() = user_id);
create policy "companion_scan_state_insert_own" on public.companion_scan_state
  for insert to authenticated with check (auth.uid() = user_id);
create policy "companion_scan_state_update_own" on public.companion_scan_state
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "companion_scan_state_delete_own" on public.companion_scan_state
  for delete to authenticated using (auth.uid() = user_id);

grant select, insert, update, delete on public.companion_scan_state to authenticated;
