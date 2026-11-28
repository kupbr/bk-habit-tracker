-- Bereits in Supabase angewendet (28.11.2026). Hier als Dokumentation und zum Wiederherstellen.

-- 1) Aufwand pro Aufgabe
alter table public.tasks
  add column if not exists aufwand text not null default 'mittel'
  check (aufwand in ('einfach','mittel','schwer'));

-- 2) Interne Berechnung: pro Aufgabe der aktuelle offene Slot, mit derselben Farb-Logik wie die App
--    (Slot-Schlüssel und Fristen wie in src/App.jsx: getRowData / getAbsolutePeriodString)
create or replace function public.haushalt_slots(p_bereich text default null)
returns table(task_id uuid, bereich text, raum text, aufgabe text, rhythmus text, aufwand text,
              stufe int, dringlichkeit text, faellig_bis date, tage_bis_frist int, slot_key text)
language plpgsql stable set search_path = public as $$
declare
  v_now timestamp := now() at time zone 'Europe/Vienna';
  v_today date := (now() at time zone 'Europe/Vienna')::date;
  v_monday date := v_today - (extract(isodow from v_today)::int - 1);
  t record;
  keys text[]; expired boolean[]; deadlines date[]; rendered boolean[];
  cur_start date; prev_start date; interval_days numeric; ps date; pstr text;
  days_passed numeric; raw text; color text; prev_color text;
  active_found boolean; is_current boolean; is_future boolean; found_slot boolean;
  i int; j int;
begin
  for t in
    select tk.id, trim(tk.name) as tname, tk.type, greatest(tk.count,1) as cnt, tk.aufwand as aw,
           trim(r.name) as rname, a.name as aname
      from tasks tk
      join rooms r on r.id = tk.room_id
      left join areas a on a.id = r.area_id
     where p_bereich is null or a.name = p_bereich
  loop
    keys := '{}'; expired := '{}'; deadlines := '{}'; rendered := '{}';

    if t.type = 'daily' then
      for i in -2..6 loop
        keys      := keys || (t.id::text || '-daily-' || to_char(v_monday + i, 'YYYY-MM-DD'));
        expired   := expired || (v_monday + i < v_today);
        deadlines := deadlines || (v_monday + i);
        rendered  := rendered || (i >= 0);
      end loop;
    else
      interval_days := case t.type when 'weekly' then 7 when 'monthly' then 30 else 365 end;
      if t.type = 'monthly' then
        cur_start := date_trunc('month', v_monday)::date; prev_start := (cur_start - interval '1 month')::date;
      elsif t.type = 'yearly' then
        cur_start := date_trunc('year', v_monday)::date;  prev_start := (cur_start - interval '1 year')::date;
      else
        cur_start := v_monday; prev_start := v_monday - 7;
      end if;

      foreach ps in array array[prev_start, cur_start] loop
        pstr := case t.type when 'monthly' then to_char(ps, 'YYYY-MM')
                            when 'yearly'  then to_char(ps, 'YYYY')
                            else to_char(ps, 'IYYY-"W"IW') end;
        days_passed := extract(epoch from (v_now - ps::timestamp)) / 86400;
        for i in 0..t.cnt - 1 loop
          keys      := keys || (t.id::text || '-' || t.type || '-' || pstr || '-idx-' || i);
          expired   := expired || (days_passed > (i + 1) * interval_days / t.cnt);
          deadlines := deadlines || (ps + floor((i + 1) * interval_days / t.cnt)::int);
          rendered  := rendered || (ps = cur_start);
        end loop;
      end loop;
    end if;

    prev_color := 'white'; active_found := false; found_slot := false;
    for j in 1..array_length(keys, 1) loop
      select l.status into raw from logs l where l.task_id = t.id and l.period_key = keys[j];
      raw := coalesce(raw, 'open');
      is_current := not expired[j] and not active_found;
      if is_current then active_found := true; end if;
      is_future := not expired[j] and not is_current;

      if raw = 'done' then
        color := 'green';
      elsif expired[j] or raw = 'missed' or (is_current and prev_color in ('yellow','red')) then
        color := case when prev_color in ('green','white') then 'yellow' else 'red' end;
      else
        color := 'white';
      end if;

      -- Aktionsslot: der aktuelle (noch nicht abgelaufene) Slot, wenn er offen ist
      if not found_slot and is_current and raw = 'open' then
        found_slot     := true;
        task_id        := t.id;
        bereich        := t.aname;
        raum           := t.rname;
        aufgabe        := t.tname;
        rhythmus       := case t.type when 'daily' then 'täglich'
                                      when 'weekly' then t.cnt || 'x pro Woche'
                                      when 'monthly' then t.cnt || 'x pro Monat'
                                      else t.cnt || 'x pro Jahr' end;
        aufwand        := t.aw;
        stufe          := case color when 'red' then 2 when 'yellow' then 1 else 0 end;
        dringlichkeit  := case color when 'red' then 'rot' when 'yellow' then 'gelb' else 'offen' end;
        faellig_bis    := deadlines[j];
        tage_bis_frist := deadlines[j] - v_today;
        slot_key       := keys[j];
      end if;
      prev_color := color;
    end loop;

    if found_slot then return next; end if;
  end loop;
end $$;

-- 3) Fällige Aufgaben: rot zuerst, dann gelb, dann nach Frist
create or replace function public.haushalt_faellig(p_bereich text default 'Haushalt')
returns table(task_id uuid, raum text, aufgabe text, rhythmus text, aufwand text,
              dringlichkeit text, faellig_bis date, tage_bis_frist int)
language sql stable set search_path = public as $$
  select s.task_id, s.raum, s.aufgabe, s.rhythmus, s.aufwand, s.dringlichkeit, s.faellig_bis, s.tage_bis_frist
    from public.haushalt_slots(p_bereich) s
   order by s.stufe desc, s.faellig_bis asc,
            case s.aufwand when 'einfach' then 1 when 'mittel' then 2 else 3 end, s.raum, s.aufgabe;
$$;

-- 4) Erledigt markieren: setzt den aktuellen offenen Slot auf "done" (wie ein Klick in der App)
create or replace function public.haushalt_erledigt(p_task_id uuid)
returns text
language plpgsql volatile set search_path = public as $$
declare s record;
begin
  select * into s from public.haushalt_slots(null) x where x.task_id = p_task_id;
  if s.slot_key is null then
    return 'Nichts offen für diese Aufgabe (schon erledigt oder nicht gefunden).';
  end if;
  insert into logs (user_id, task_id, period_key, status)
  select tk.user_id, tk.id, s.slot_key, 'done' from tasks tk where tk.id = p_task_id
  on conflict (task_id, period_key) do update set status = 'done';
  return 'Erledigt: ' || s.raum || ' – ' || s.aufgabe || ' (' || s.slot_key || ')';
end $$;

-- Nur für den Datenbank-Admin (Claude über den Supabase-Connector), nicht über die öffentliche API
revoke execute on function public.haushalt_slots(text)    from public, anon, authenticated;
revoke execute on function public.haushalt_faellig(text)  from public, anon, authenticated;
revoke execute on function public.haushalt_erledigt(uuid) from public, anon, authenticated;
