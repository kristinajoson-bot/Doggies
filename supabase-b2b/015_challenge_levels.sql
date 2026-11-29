-- FURSB-83 (Kristina, 16 Nov + "go" 29 Nov): 4-week challenge, one shared company bowl bar
-- that gets harder in three hidden stages (names not shown in the app), then 3 bonus levels.
-- Personal level and leaderboard divisions come from each person's daily average (app side).
-- Steps per bowl are never returned: the app only gets counts and fractions.

alter table public.companies add column if not exists paid_bowls int check (paid_bowls is null or paid_bowls > 0);

-- Challenges now run 4 weeks.
create or replace function public.round_days() returns int language sql immutable as $$ select 28 $$;

create or replace function public.my_challenge(p_today date)
returns table (
  ch_from date, ch_to date, days_elapsed int, walkers int, paid_bowls int,
  bowls_filled int, stage int, stage_ends int[], bowl_progress numeric, bonus_progress numeric,
  my_avg int
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_company uuid; v_paid int; v_walkers int; v_from date; v_to date; v_days int; v_elapsed int;
  b1 int; b2 int; b3 int; k numeric; s1 numeric; s2 numeric; s3 numeric; total numeric;
  team numeric; mine numeric; rest numeric;
begin
  select m.company_id into v_company from public.members m where m.user_id = auth.uid() and m.left_at is null;
  if v_company is null then return; end if;
  select r.round_from, r.round_to into v_from, v_to from public.my_round(p_today) r;
  v_days := v_to - v_from + 1;
  v_elapsed := greatest(least(p_today, v_to) - v_from + 1, 1);

  -- Difficulty scales to the people who actually joined (members with step consent).
  select greatest(count(*), 1)::int into v_walkers from public.members m
  where m.company_id = v_company and m.left_at is null and public.has_step_consent(m.user_id);
  select coalesce(c.paid_bowls, 3 * v_walkers) into v_paid from public.companies c where c.id = v_company;

  b1 := greatest(round(v_paid * 0.32)::int, 1);
  b2 := greatest(round(v_paid * 0.35)::int, 1);
  b3 := greatest(v_paid - b1 - b2, 1);
  v_paid := b1 + b2 + b3;
  -- Target: about 7,000 steps a day per walker fills every bowl by the last day.
  k := (v_walkers * 7000.0 * v_days) / (3 * b1 + 5 * b2 + 7.5 * b3);
  s1 := 3 * k; s2 := 5 * k; s3 := 7.5 * k;
  total := b1 * s1 + b2 * s2 + b3 * s3;

  select coalesce(sum(s.steps), 0) into team from public.members m
  join public.step_days s on s.user_id = m.user_id and s.day between v_from and v_to
  where m.company_id = v_company and m.left_at is null;
  select coalesce(sum(s.steps), 0) into mine from public.step_days s
  where s.user_id = auth.uid() and s.day between v_from and least(p_today, v_to);

  ch_from := v_from; ch_to := v_to; days_elapsed := v_elapsed; walkers := v_walkers; paid_bowls := v_paid;
  stage_ends := array[b1, b1 + b2, v_paid];
  my_avg := round(mine / v_elapsed)::int;
  bonus_progress := 0;
  if team < b1 * s1 then
    stage := 1; bowls_filled := floor(team / s1)::int; bowl_progress := (team - bowls_filled * s1) / s1;
  elsif team < b1 * s1 + b2 * s2 then
    rest := team - b1 * s1;
    stage := 2; bowls_filled := b1 + floor(rest / s2)::int; bowl_progress := (rest - floor(rest / s2) * s2) / s2;
  elsif team < total then
    rest := team - b1 * s1 - b2 * s2;
    stage := 3; bowls_filled := b1 + b2 + floor(rest / s3)::int; bowl_progress := (rest - floor(rest / s3) * s3) / s3;
  else
    -- Bonus levels: up to another 50% on top (tiers at +10%, +25%, +50% in the app). No extra bowls unless paid for.
    stage := 4; bowls_filled := v_paid; bowl_progress := 1;
    bonus_progress := least((team - total) / (total * 0.5), 1);
  end if;
  return next;
end $$;

revoke all on function public.my_challenge(date) from public, anon;
grant execute on function public.my_challenge(date) to authenticated;
