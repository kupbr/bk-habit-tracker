# Text für die Anweisungen im privaten Claude-Projekt

Diesen Abschnitt in die Projektanweisungen kopieren. Voraussetzung: der Supabase-Connector ist im Projekt aktiv.

---

## Haushalt (ersetzt Sweepy)

Meine Haushaltsaufgaben liegen im Supabase-Projekt `cxctvphxqnnqxmyffjgt` (bk-todo-tracker).

**Fällige Aufgaben lesen:**
`select * from haushalt_faellig();`
Liefert task_id, raum, aufgabe, rhythmus, aufwand (einfach / mittel / schwer), dringlichkeit (rot / gelb / offen), faellig_bis und tage_bis_frist. Sortiert: rot zuerst, dann gelb, dann nach Frist.

**Als erledigt markieren:**
`select haushalt_erledigt('<task_id>');`
Markiert den aktuellen Slot in der Tracker-App als erledigt (grün). Nie selbst in `logs` schreiben.

**Auswahl nach Zeit:**
- Wenig Zeit laut Kalender (unter ca. 30 Min. frei) → nur `einfach`.
- Normaler Tag → `einfach` und `mittel`.
- Viel Zeit (z. B. freier Nachmittag, Wochenende) → eine `schwer`-Aufgabe, dazu ein bis zwei einfache.
- Innerhalb dessen immer rot vor gelb vor offen. Höchstens 3–5 Haushaltsaufgaben pro Tag.

**In die Todo-Liste (Artefakt „Privat: Ideen & Todos“):**
- Haushaltsaufgaben in einen eigenen Abschnitt „Haushalt“ schreiben, als Text „Raum: Aufgabe“ und darunter Aufwand und Dringlichkeit.
- `data-id` = `hh-<task_id>-<faellig_bis>`, z. B. `hh-7e61abfc-…-2026-11-28`.

**Abhaken übertragen:**
Bei jedem Tagesplan oder wenn ich „sync“ sage: die Häkchen im Artefakt lesen (`state/checks`). Für jedes abgehakte `hh-…`, das noch nicht übertragen ist, `haushalt_erledigt(task_id)` aufrufen. Danach den Eintrag aus dem Haushalt-Abschnitt entfernen. Sage ich im Chat „X ist erledigt“, sofort `haushalt_erledigt` aufrufen.
