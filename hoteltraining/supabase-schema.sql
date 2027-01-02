-- منصة سدى — صلاحيات خادم حقيقية حسب الدور (2 يناير 2027)
-- التنفيذ: Supabase Dashboard ← SQL Editor ← الصق الملف كاملاً ← Run
-- آمن لإعادة التشغيل، لا يحذف بيانات. الحذف من الواجهة حذف ناعم.
-- الأدوار في sadaa_accounts لا يكتبها إلا مدير التدريب؛ الحساب
-- غير المعروف مشاهد. المديران الأساسيان 8271 و8370 ما لم يُلغَ أحدهما.

create or replace function public.sadaa_emp_no() returns text
language sql stable as $$
  select split_part(coalesce(auth.jwt()->>'email',''),'@',1) $$;

create or replace function public.sadaa_role() returns text
language plpgsql stable security definer set search_path=public as $$
declare r text; no text := public.sadaa_emp_no();
begin
  if exists(select 1 from public.sadaa_accounts where id='revoked:'||no) then
    return 'مشاهد'; end if;
  select data->>'role' into r from public.sadaa_accounts where id='acc:'||no;
  if r is not null then return r; end if;
  if no in ('8271','8370') then return 'مدير تدريب'; end if;
  return 'مشاهد';
end $$;

create or replace function public.sadaa_dept() returns text
language sql stable security definer set search_path=public as $$
  select coalesce((select data->>'dept' from public.sadaa_accounts
    where id='acc:'||public.sadaa_emp_no()),'') $$;

create or replace function public.sadaa_is_admin() returns boolean
language sql stable as $$ select public.sadaa_role()='مدير تدريب' $$;

create or replace function public.sadaa_can_write(d jsonb) returns boolean
language sql stable as $$
  select public.sadaa_is_admin() or (
    public.sadaa_role()='مدرب قسم' and public.sadaa_dept()<>'' and (
      d->>'department'=public.sadaa_dept() or d->>'dept'=public.sadaa_dept()
      or coalesce(d->'departments','[]'::jsonb) ? public.sadaa_dept())) $$;

create or replace function public.sadaa_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at=now();
  new.updated_by=coalesce(auth.jwt()->>'email','');
  return new;
end $$;

do $$
declare t text;
  tables text[] := array['sadaa_employees','sadaa_courses','sadaa_skills',
    'sadaa_records','sadaa_trainers','sadaa_accounts','sadaa_monthly_plans',
    'sadaa_course_skills','sadaa_reset_requests','sadaa_task_overrides'];
begin
  foreach t in array tables loop
    execute format('create table if not exists public.%I (
      id text primary key, data jsonb not null default ''{}''::jsonb,
      updated_at timestamptz not null default now())',t);
    execute format('alter table public.%I add column if not exists updated_by text',t);
    execute format('alter table public.%I add column if not exists deleted_at timestamptz',t);
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from anon',t);
    execute format('grant select,insert,update on table public.%I to authenticated',t);
    execute format('revoke delete on table public.%I from authenticated',t);
    execute format('drop trigger if exists %I on public.%I',t||'_touch',t);
    execute format('create trigger %I before update on public.%I
      for each row execute function public.sadaa_touch()',t||'_touch',t);
    execute format('do $p$ declare pol record; begin
      for pol in select policyname from pg_policies
        where schemaname=''public'' and tablename=%L loop
        execute format(''drop policy %%I on public.%%I'',pol.policyname,%L);
      end loop; end $p$',t,t);
  end loop;
end $$;

do $$
declare t text;
  tables text[] := array['sadaa_employees','sadaa_courses','sadaa_skills',
    'sadaa_records','sadaa_trainers','sadaa_monthly_plans',
    'sadaa_course_skills','sadaa_task_overrides'];
begin
  foreach t in array tables loop
    execute format('create policy %I on public.%I for select to authenticated using (true)',t||'_sel',t);
  end loop;
end $$;

create policy sadaa_employees_wr on public.sadaa_employees for insert to authenticated with check (public.sadaa_can_write(data));
create policy sadaa_employees_up on public.sadaa_employees for update to authenticated using (public.sadaa_can_write(data)) with check (public.sadaa_can_write(data));
create policy sadaa_records_wr on public.sadaa_records for insert to authenticated with check (public.sadaa_can_write(data));
create policy sadaa_records_up on public.sadaa_records for update to authenticated using (public.sadaa_can_write(data)) with check (public.sadaa_can_write(data));
create policy sadaa_trainers_wr on public.sadaa_trainers for insert to authenticated with check (public.sadaa_can_write(data));
create policy sadaa_trainers_up on public.sadaa_trainers for update to authenticated using (public.sadaa_can_write(data)) with check (public.sadaa_can_write(data));
create policy sadaa_courses_wr on public.sadaa_courses for insert to authenticated with check (public.sadaa_can_write(data));
create policy sadaa_courses_up on public.sadaa_courses for update to authenticated using (public.sadaa_can_write(data)) with check (public.sadaa_can_write(data));
create policy sadaa_skills_wr on public.sadaa_skills for insert to authenticated with check (public.sadaa_is_admin());
create policy sadaa_skills_up on public.sadaa_skills for update to authenticated using (public.sadaa_is_admin()) with check (public.sadaa_is_admin());
create policy sadaa_course_skills_wr on public.sadaa_course_skills for insert to authenticated with check (public.sadaa_is_admin() or public.sadaa_role()='مدرب قسم');
create policy sadaa_course_skills_up on public.sadaa_course_skills for update to authenticated using (public.sadaa_is_admin() or public.sadaa_role()='مدرب قسم') with check (public.sadaa_is_admin() or public.sadaa_role()='مدرب قسم');
create policy sadaa_monthly_plans_wr on public.sadaa_monthly_plans for insert to authenticated with check (public.sadaa_is_admin() or public.sadaa_role()='مدرب قسم');
create policy sadaa_monthly_plans_up on public.sadaa_monthly_plans for update to authenticated using (public.sadaa_is_admin() or public.sadaa_role()='مدرب قسم') with check (public.sadaa_is_admin() or public.sadaa_role()='مدرب قسم');
create policy sadaa_task_overrides_wr on public.sadaa_task_overrides for insert to authenticated with check (public.sadaa_is_admin() or public.sadaa_role()='مدرب قسم');
create policy sadaa_task_overrides_up on public.sadaa_task_overrides for update to authenticated using (public.sadaa_is_admin() or public.sadaa_role()='مدرب قسم') with check (public.sadaa_is_admin() or public.sadaa_role()='مدرب قسم');

create policy sadaa_accounts_sel on public.sadaa_accounts for select to authenticated
  using (public.sadaa_is_admin() or id in ('__seeded__','__departments__','acc:'||public.sadaa_emp_no()));
create policy sadaa_accounts_wr on public.sadaa_accounts for insert to authenticated with check (public.sadaa_is_admin());
create policy sadaa_accounts_up on public.sadaa_accounts for update to authenticated using (public.sadaa_is_admin()) with check (public.sadaa_is_admin());

grant insert on table public.sadaa_reset_requests to anon;
create policy sadaa_reset_requests_ins_anon on public.sadaa_reset_requests for insert to anon with check (true);
create policy sadaa_reset_requests_sel on public.sadaa_reset_requests for select to authenticated using (public.sadaa_is_admin());
create policy sadaa_reset_requests_up on public.sadaa_reset_requests for update to authenticated using (public.sadaa_is_admin()) with check (public.sadaa_is_admin());

do $$
begin
  if to_regclass('public.employees') is not null then
    alter table public.employees add column if not exists deleted_at timestamptz;
    alter table public.employees add column if not exists updated_by text;
    alter table public.employees enable row level security;
    revoke all on table public.employees from anon;
    grant select,insert,update on table public.employees to authenticated;
    revoke delete on table public.employees from authenticated;
    <<drop_employees>> declare pol record;
    begin
      for pol in select policyname from pg_policies where schemaname='public' and tablename='employees' loop
        execute format('drop policy %I on public.%I',pol.policyname,'employees');
      end loop;
    end drop_employees;
    create policy employees_sel on public.employees for select to authenticated using (true);
    create policy employees_wr on public.employees for insert to authenticated
      with check (public.sadaa_is_admin() or public.sadaa_role()='مدرب قسم');
    create policy employees_up on public.employees for update to authenticated
      using (public.sadaa_is_admin() or public.sadaa_role()='مدرب قسم')
      with check (public.sadaa_is_admin() or public.sadaa_role()='مدرب قسم');
  end if;
  if to_regclass('public.progress') is not null then
    alter table public.progress add column if not exists deleted_at timestamptz;
    alter table public.progress add column if not exists updated_by text;
    alter table public.progress enable row level security;
    revoke all on table public.progress from anon;
    grant select,insert,update on table public.progress to authenticated;
    revoke delete on table public.progress from authenticated;
    <<drop_progress>> declare pol record;
    begin
      for pol in select policyname from pg_policies where schemaname='public' and tablename='progress' loop
        execute format('drop policy %I on public.%I',pol.policyname,'progress');
      end loop;
    end drop_progress;
    create policy progress_sel on public.progress for select to authenticated using (true);
    create policy progress_wr on public.progress for insert to authenticated
      with check (public.sadaa_is_admin() or public.sadaa_role()='مدرب قسم');
    create policy progress_up on public.progress for update to authenticated
      using (public.sadaa_is_admin() or public.sadaa_role()='مدرب قسم')
      with check (public.sadaa_is_admin() or public.sadaa_role()='مدرب قسم');
  end if;
end $$;
