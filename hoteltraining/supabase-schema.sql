-- ============================================================
-- منصة سدى لإدارة التدريب الفندقي — مخطط جداول Supabase
-- المشروع: awdfnmgferzmjjvwbifz
-- طريقة التنفيذ: Supabase Dashboard ← SQL Editor ← الصق هذا الملف كاملاً ← Run
-- آمن لإعادة التشغيل: لا يحذف بيانات، وكل إنشاء بصيغة if not exists.
-- بعد التنفيذ: سجّل دخولك في المنصة بحساب مدير تدريب (8271)
-- وستُزرع البيانات الحالية (561 موظفاً، 3 دورات، 58 مهارة، 17 سجلاً،
-- 15 مدرباً، الحسابات والخطط الشهرية) تلقائياً مرة واحدة.
-- ============================================================

-- دالة تحديث updated_at تلقائياً عند كل تعديل
create or replace function public.sadaa_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- إنشاء الجداول وتفعيل RLS والسياسات والصلاحيات لكل جدول
do $$
declare
  t text;
  tables text[] := array[
    'sadaa_employees',      -- الموظفون
    'sadaa_courses',        -- الدورات التدريبية
    'sadaa_skills',         -- المهارات
    'sadaa_records',        -- سجلات التدريب
    'sadaa_trainers',       -- مدربو الأقسام
    'sadaa_accounts',       -- حسابات الدخول والأدوار والصلاحيات (+ منح البريد وطلبات الاستعادة)
    'sadaa_monthly_plans',  -- الخطط الشهرية الهجرية لمدربي الأقسام
    'sadaa_course_skills'   -- روابط الدورات بالمهارات
  ];
begin
  foreach t in array tables loop
    -- الجدول: معرّف نصي + بيانات JSONB + وقت آخر تحديث
    execute format(
      'create table if not exists public.%I (
         id text primary key,
         data jsonb not null default ''{}''::jsonb,
         updated_at timestamptz not null default now()
       )', t);

    -- تفعيل Row Level Security
    execute format('alter table public.%I enable row level security', t);

    -- سحب كل صلاحيات الزوار (anon) — لا وصول دون تسجيل دخول
    execute format('revoke all on table public.%I from anon', t);

    -- منح المستخدمين المسجلين صلاحيات العمليات الأربع
    execute format(
      'grant select, insert, update, delete on table public.%I to authenticated', t);

    -- سياسات RLS: للمسجلين فقط (select/insert/update/delete)
    execute format('drop policy if exists %I on public.%I', t || '_select_auth', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (true)',
      t || '_select_auth', t);

    execute format('drop policy if exists %I on public.%I', t || '_insert_auth', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (true)',
      t || '_insert_auth', t);

    execute format('drop policy if exists %I on public.%I', t || '_update_auth', t);
    execute format(
      'create policy %I on public.%I for update to authenticated using (true) with check (true)',
      t || '_update_auth', t);

    execute format('drop policy if exists %I on public.%I', t || '_delete_auth', t);
    execute format(
      'create policy %I on public.%I for delete to authenticated using (true)',
      t || '_delete_auth', t);

    -- مشغّل تحديث updated_at
    execute format('drop trigger if exists %I on public.%I', t || '_touch', t);
    execute format(
      'create trigger %I before update on public.%I
         for each row execute function public.sadaa_touch_updated_at()',
      t || '_touch', t);
  end loop;
end $$;

-- ============================================================
-- تحقق اختياري بعد التنفيذ (شغّله وحده إن أردت):
-- select table_name from information_schema.tables
--  where table_schema = 'public' and table_name like 'sadaa_%' order by 1;
-- وبعد أول دخول لمدير التدريب وزرع البيانات:
-- select 'sadaa_employees' as t, count(*) from public.sadaa_employees
-- union all select 'sadaa_courses', count(*) from public.sadaa_courses
-- union all select 'sadaa_skills', count(*) from public.sadaa_skills
-- union all select 'sadaa_records', count(*) from public.sadaa_records
-- union all select 'sadaa_trainers', count(*) from public.sadaa_trainers
-- union all select 'sadaa_accounts', count(*) from public.sadaa_accounts
-- union all select 'sadaa_monthly_plans', count(*) from public.sadaa_monthly_plans
-- union all select 'sadaa_course_skills', count(*) from public.sadaa_course_skills;
-- ============================================================
