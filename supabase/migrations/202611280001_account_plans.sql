create table public.account_plans (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan jsonb not null check (jsonb_typeof(plan) = 'object'),
  dark_mode boolean not null default false,
  revision uuid not null default gen_random_uuid()
);

alter table public.account_plans enable row level security;
revoke all on public.account_plans from public, anon, authenticated;
grant select, insert, update (plan, dark_mode, revision) on public.account_plans to authenticated;

create policy read_own_plan on public.account_plans for select to authenticated
  using (user_id = (select auth.uid()));
create policy create_own_plan on public.account_plans for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy update_own_plan on public.account_plans for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
