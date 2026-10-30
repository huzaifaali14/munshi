"use client";

import { useState } from "react";
import type { Reminder, Task } from "@munshi/contracts";
import { Field, Notice, useAction } from "../../../components/forms";
import { dangerBtn, inputCls, primaryBtn } from "../../../lib/styles";

/** datetime-local has no zone: it is read in the browser's zone and sent as an exact instant. */
const toInstant = (local: string) => (local ? new Date(local).toISOString() : null);
const fmt = (iso: string, tz?: string) =>
  new Date(iso).toLocaleString("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function TaskForm() {
  const { busy, error, run } = useAction();
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");

  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-md border border-stone-200 bg-white p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        await run("/tasks", "POST", { title: title.trim(), due_at: toInstant(due) }, () => {
          setTitle("");
          setDue("");
        });
      }}
    >
      <div className="min-w-48 flex-1">
        <Field label="New task">
          <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} required />
        </Field>
      </div>
      <Field label="Due (optional)">
        <input type="datetime-local" className={inputCls} value={due} onChange={(e) => setDue(e.target.value)} />
      </Field>
      <button className={primaryBtn} disabled={busy || !title.trim()}>
        Add task
      </button>
      {error && <Notice kind="error">{error}</Notice>}
    </form>
  );
}

export function TaskRow({ task }: { task: Task }) {
  const { busy, error, run } = useAction();
  const done = task.status === "done";
  const overdue = !done && task.due_at != null && Date.parse(task.due_at) < Date.now();

  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <input
        type="checkbox"
        aria-label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
        checked={done}
        disabled={busy}
        onChange={() => run(`/tasks/${task.id}`, "PATCH", { version: task.version, status: done ? "open" : "done" })}
        className="h-4 w-4"
      />
      <div className="min-w-0 flex-1">
        <p className={`truncate ${done ? "text-stone-500 line-through" : "font-medium"}`}>{task.title}</p>
        {task.due_at && (
          <p className={`text-sm ${overdue ? "text-red-700" : "text-stone-600"}`}>
            {overdue ? "Overdue · " : "Due "}
            {fmt(task.due_at, task.timezone ?? undefined)}
          </p>
        )}
        {error && <p className="text-sm text-red-700">{error}</p>}
      </div>
      <button
        className={dangerBtn}
        disabled={busy}
        onClick={() => {
          if (window.confirm("Delete this task and its reminders?")) void run(`/tasks/${task.id}`, "DELETE");
        }}
      >
        Delete
      </button>
    </li>
  );
}

const REPEAT = [
  ["", "Does not repeat"],
  ["FREQ=DAILY", "Every day"],
  ["FREQ=WEEKLY", "Every week"],
  ["FREQ=MONTHLY", "Every month"],
  ["FREQ=YEARLY", "Every year"],
] as const;

export function ReminderForm() {
  const { busy, error, setError, run } = useAction();
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");
  const [repeat, setRepeat] = useState("");

  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-md border border-stone-200 bg-white p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!when) return setError("Choose when to be reminded.");
        await run("/reminders", "POST", { title: title.trim(), scheduled_at: toInstant(when), recurrence_rule: repeat || null }, () => {
          setTitle("");
          setWhen("");
          setRepeat("");
        });
      }}
    >
      <div className="min-w-48 flex-1">
        <Field label="Remind me to">
          <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} required />
        </Field>
      </div>
      <Field label="When">
        <input type="datetime-local" className={inputCls} value={when} onChange={(e) => setWhen(e.target.value)} required />
      </Field>
      <Field label="Repeat">
        <select className={inputCls} value={repeat} onChange={(e) => setRepeat(e.target.value)}>
          {REPEAT.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <button className={primaryBtn} disabled={busy || !title.trim()}>
        Add reminder
      </button>
      {error && <Notice kind="error">{error}</Notice>}
    </form>
  );
}

export function ReminderRow({ reminder }: { reminder: Reminder }) {
  const { busy, error, run } = useAction();
  const repeat = REPEAT.find(([v]) => v === reminder.recurrence_rule)?.[1] ?? reminder.recurrence_rule;

  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{reminder.title}</p>
        <p className="text-sm text-stone-600">
          {reminder.next_fire_at ? fmt(reminder.next_fire_at, reminder.timezone) : "—"}
          {repeat ? ` · ${repeat}` : ""}
        </p>
        {error && <p className="text-sm text-red-700">{error}</p>}
      </div>
      <button className={dangerBtn} disabled={busy} onClick={() => run(`/reminders/${reminder.id}`, "DELETE")}>
        Cancel
      </button>
    </li>
  );
}
