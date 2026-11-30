import assert from "node:assert/strict";
import {
  MAX_REMINDERS_PER_APPLICATION, MAX_OPEN_REMINDERS_PER_APPLICATION, MAX_REMINDER_NOTE_CHARS, MIN_REMINDER_DAY, parseReminderForm, reminderStatus, sortReminders,
} from "../../src/lib/reminders";

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log("  PASS ", name); };

const TODAY = "2026-11-29";
const APP = "3f2b8c1e-9d4a-4e6b-8a57-1c2d3e4f5a6b";
const form = (o: Record<string, string>) => { const fd = new FormData(); for (const [k, v] of Object.entries(o)) fd.set(k, v); return fd; };
const parse = (o: Record<string, string>) => parseReminderForm(form({ applicationId: APP, day: "2026-12-05", ...o }), TODAY);
const DONE = new Date("2026-11-20T10:00:00Z");

console.log("== status");
t("done beats everything (even a past day)", () => {
  assert.equal(reminderStatus({ dueDay: "2026-01-01", doneAt: DONE }, TODAY), "done");
  assert.equal(reminderStatus({ dueDay: "2027-01-01", doneAt: DONE }, TODAY), "done");
  assert.equal(reminderStatus({ dueDay: TODAY, doneAt: DONE }, TODAY), "done");
});
t("overdue / today / upcoming around today", () => {
  assert.equal(reminderStatus({ dueDay: "2026-11-28", doneAt: null }, TODAY), "overdue");
  assert.equal(reminderStatus({ dueDay: "2026-11-29", doneAt: null }, TODAY), "today");
  assert.equal(reminderStatus({ dueDay: "2026-11-30", doneAt: null }, TODAY), "upcoming");
  assert.equal(reminderStatus({ dueDay: "2025-12-31", doneAt: null }, TODAY), "overdue");
});

console.log("== parsing");
t("a good form parses", () => {
  assert.deepEqual(parse({ note: "Ask about the interview" }), { ok: true, data: { applicationId: APP, day: "2026-12-05", note: "Ask about the interview" } });
});
t("note is trimmed; empty or blank becomes null; missing too", () => {
  assert.deepEqual(parse({ note: "  hi  " }), { ok: true, data: { applicationId: APP, day: "2026-12-05", note: "hi" } });
  assert.equal((parse({ note: "   " }) as { data: { note: unknown } }).data.note, null);
  assert.equal((parseReminderForm(form({ applicationId: APP, day: "2026-12-05" }), TODAY) as { data: { note: unknown } }).data.note, null);
});
t("invalid application ids are rejected", () => {
  for (const id of ["", "abc", "123", `${APP}x`, "' or 1=1 --"]) assert.equal(parse({ applicationId: id }).ok, false, id);
  assert.equal(parseReminderForm(form({ day: "2026-12-05" }), TODAY).ok, false);
});
t("invalid and impossible days are rejected", () => {
  for (const day of ["", "tomorrow", "2026-13-01", "2026-02-30", "2026-2-3", "29/11/2026", "2026-11-29T00:00:00Z"]) assert.equal(parse({ day }).ok, false, day);
});
t("past days are allowed; leap day is a real day", () => {
  assert.equal(parse({ day: "2020-01-01" }).ok, true);
  assert.equal(parse({ day: "2028-02-29" }).ok, true);
});
t("days before the minimum (year 0000 etc.) are rejected with an error, not thrown", () => {
  for (const day of ["0000-01-01", "0001-06-15", "1999-12-31"]) assert.equal(parse({ day }).ok, false, day);
  assert.equal(parse({ day: MIN_REMINDER_DAY }).ok, true);
  assert.equal(parse({ day: "2000-01-02" }).ok, true);
});
t("limits are sane (open <= total)", () => assert.ok(MAX_OPEN_REMINDERS_PER_APPLICATION <= MAX_REMINDERS_PER_APPLICATION));
t("the two-year limit moves with the given today (the user's day)", () => {
  const p = (today: string, day: string) => parseReminderForm(form({ applicationId: APP, day }), today).ok;
  assert.equal(p("2026-11-30", "2028-11-30"), true);
  assert.equal(p("2026-11-29", "2028-11-30"), false);
  assert.equal(p("2026-11-30", "2028-12-01"), false);
});
t("up to two years ahead is fine, beyond is not", () => {
  assert.equal(parse({ day: "2028-11-29" }).ok, true);
  assert.equal(parse({ day: "2028-11-30" }).ok, false);
  assert.equal(parse({ day: "2099-01-01" }).ok, false);
});
t("note length limit", () => {
  assert.equal(parse({ note: "x".repeat(MAX_REMINDER_NOTE_CHARS) }).ok, true);
  assert.equal(parse({ note: "x".repeat(MAX_REMINDER_NOTE_CHARS + 1) }).ok, false);
  // The limit applies after trimming.
  assert.equal(parse({ note: `  ${"x".repeat(MAX_REMINDER_NOTE_CHARS)}  ` }).ok, true);
});

console.log("== sorting");
const r = (id: string, dueDay: string, doneAt: Date | null = null) => ({ id, dueDay, doneAt });
t("open first by day (overdue, today, upcoming), then done newest first", () => {
  const list = [
    r("done-old", "2026-11-01", new Date("2026-11-02T00:00:00Z")),
    r("upcoming", "2026-12-10"),
    r("today", TODAY),
    r("done-new", "2027-01-01", new Date("2026-11-25T00:00:00Z")),
    r("overdue-old", "2026-10-01"),
    r("overdue-new", "2026-11-20"),
    r("soon", "2026-11-30"),
  ];
  assert.deepEqual(sortReminders(list, TODAY).map((x) => x.id), ["overdue-old", "overdue-new", "today", "soon", "upcoming", "done-new", "done-old"]);
});
t("the input is not mutated", () => {
  const list = [r("b", "2026-12-10"), r("a", "2026-11-01")];
  const copy = [...list];
  const out = sortReminders(list, TODAY);
  assert.deepEqual(list, copy);
  assert.notEqual(out, list);
});
t("empty list", () => assert.deepEqual(sortReminders([], TODAY), []));

console.log(`${n} passed`);
