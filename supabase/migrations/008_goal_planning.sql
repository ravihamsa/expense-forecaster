-- FinPlannar — savings-fund planning fields
-- Run this in the Supabase SQL Editor once before deploying the web update.
-- Safe to re-run.

alter table public.goals add column if not exists kind text not null default 'goal';
alter table public.goals add column if not exists deposits jsonb not null default '[]'::jsonb;

do $$
begin
  alter table public.goals add constraint goals_kind_check
    check (kind in ('emergency', 'goal'));
exception when duplicate_object then null;
end;
$$;

-- Legacy emergency funds were detected by name in the app. Preserve that
-- protection now that the type is explicit.
update public.goals
   set kind = 'emergency'
 where kind = 'goal'
   and name ilike '%emergency%';
