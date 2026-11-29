# Arc: Project Plan

Arc is a minimal, mobile-friendly web app (PWA) for following a fixed daily to-do list for a set number of days (a "winter arc" / transformation challenge), ticking tasks off each day, and competing with friends.

Design reference: screenshots in `design/` (Login, New challenge, Today, Squad, Progress, Reminder, Reminder alert). Match them closely.

---

## 1. Principles

- **A checklist, not a game.** No XP, levels, badges, social feed or global rankings.
- **Minimal and calm.** One accent colour, three bottom tabs, big tap targets (44px minimum).
- **Forgiving but not cheatable.** Grace days instead of streak resets; friends can see progress.
- **Private by default.** Friends see completion %, never task names.
- **Quiet notifications.** One reminder per task, silent once the task is done, at most one follow-up.

---

## 2. Tech stack

| Area | Choice |
|---|---|
| Frontend | Next.js (App Router), React, TypeScript |
| Styling | Tailwind CSS |
| Backend / DB / Auth | Supabase (Postgres, Auth, Realtime, Row Level Security) |
| Hosting | Vercel (app), Supabase (data) |
| Notifications | Web Push (service worker + `web-push`) triggered by a scheduled job |
| PWA | Web app manifest + service worker, installable on the home screen |
| Later (optional) | Capacitor wrapper for a native Android app with real alarms |

---

## 3. Design tokens

- Background: `#F4F7FA` (frost)
- Cards: `#FFFFFF`, 1px border `#DDE4EC`, radius 16px
- Text: `#0F1B2D` (ink), muted `#5B6778`
- Accent: `#2358D8`, accent tint `#E8EFFD`
- Partial / mid tint: `#9DB6F2`
- Input and control borders: `#7C8A9D`
- Fonts: Inter (body), Space Grotesk (headings and numbers)
- Icons: simple stroke icons, no emoji
- Layout: 390px mobile-first, 20px side padding, bottom nav 72px tall

---

## 4. Screens

1. **Login**: email + password, Continue with Google, link to create account.
2. **New challenge**: name, length (30 / 60 / 90 / custom), start date, fixed list of daily tasks, each with an optional reminder time. Task names lock when Day 1 starts; reminder times stay editable.
3. **Today** (home): date, "Day X of N", streak pill, progress bar, status line ("3 of 6 done · Next reminder 3:00 PM"), squad strip with progress rings, tappable task rows. Each row has a reminder link on the right.
4. **Squad**: friends ranked by % of tasks done, "Done today" status, one-tap nudge (rate-limited), copy invite link, privacy note.
5. **Progress**: streak, tasks done %, grace days left, N-day heatmap (done / partial / today / ahead), weekly recap.
6. **Reminder** (per task): time with ±15 min steps, style (Notification or Alarm), "Skip if already done" switch, "One follow-up after 30 minutes" switch, preview link, Save and Remove.
7. **Reminder alert** (preview): notification with Mark done and Snooze 10 min actions; alarm style repeats every 5 minutes until the user responds.

Bottom nav: Today, Squad, Progress.

---

## 5. Core rules

- **Day rollover:** user-configurable (default 4 AM local time) so night owls are not penalised.
- **Backfill:** yesterday's tasks can be ticked until noon.
- **Grace days:** 2 per challenge, used automatically on a missed day so the streak does not reset.
- **Consistency %:** tasks completed divided by tasks due so far. Used for ranking so late joiners compete fairly.
- **Completion moment:** when the last task is ticked, show a calm "Day X complete" message. Nothing loud.
- **Locked tasks:** task names and the list cannot change mid-challenge. Restarting is a deliberate action.

---

## 6. Friends and squads

- Invite by link or username only. No contact access.
- A squad is a small private group (up to about 8 people).
- Friends see: completion % and whether a day is done. They do not see task names or reminder times.
- Nudge: one per friend per day, no free-text chat.
- Reminders never notify friends when someone misses a task.

---

## 7. Reminders

- Each task has an optional daily reminder time, stored in minutes after midnight, plus the user's time zone.
- Style: **Notification** (quiet banner with Done and Snooze actions) or **Alarm** (persistent, repeats every 5 minutes until the user responds).
- **Skip if already done:** no reminder if the task is ticked.
- **One follow-up:** a single extra reminder 30 minutes later if still undone.
- Implementation: Web Push subscriptions stored per user and device; a scheduled job (Supabase scheduled function or Vercel Cron) runs every few minutes, finds due reminders, checks completion, and sends pushes.
- Limitation: a web app cannot ring a true alarm through silent mode or the lock screen. "Alarm" is a persistent repeating notification. A real alarm needs the native wrapper later. On iPhone, push only works once the app is added to the home screen.

---

## 8. Data model (draft)

- `profiles`: id (= auth user id), username, display_name, timezone, day_rollover_hour
- `challenges`: id, owner_id, name, start_date, length_days, grace_days_total, locked_at
- `tasks`: id, challenge_id, label, position, remind_minutes (nullable), remind_style (`notification` | `alarm`), skip_if_done, follow_up
- `task_checks`: id, task_id, user_id, date, checked_at (unique on task_id + date)
- `squads`: id, name, owner_id, invite_code
- `squad_members`: squad_id, user_id, joined_at
- `nudges`: id, from_user, to_user, date (unique on from_user + to_user + date)
- `push_subscriptions`: id, user_id, endpoint, keys, created_at

**Row Level Security:**
- Users read and write only their own challenges, tasks and checks.
- Squad members can read a *derived, aggregate* view (completion %, done-today) of other members, never raw task names. Use a database view or function for this.
- Nudges: insert only for squad members, one per day.

---

## 9. Build order

Work one step at a time. Test each in the browser and commit before moving on.

1. Scaffold Next.js + TypeScript + Tailwind, PWA manifest, design tokens, bottom nav shell.
2. Supabase project, env vars (`.env.local`), auth (email + Google), Login screen.
3. Database tables and Row Level Security.
4. New challenge flow (name, length, tasks, locking).
5. Today screen with tick / untick, progress bar, day count, rollover and backfill logic.
6. Friends and squads: invite link, squad leaderboard, "who's done today" ring strip (Supabase Realtime), nudges.
7. Progress screen: heatmap, streak, grace days, weekly recap.
8. Reminders: editor screen, push subscription, scheduled sender, notification actions (Mark done, Snooze).
9. Polish: empty states, loading states, error messages, accessibility pass, dark mode (optional).
10. Deploy to Vercel, test on a real Android phone, share with friends.

---

## 10. Rules for the coding agent

- Build only the step I ask for. Do not add features that are not in this plan.
- Keep components small and typed. Prefer simple code over clever code.
- Match the screenshots in `design/` for layout, spacing and colours.
- Every interactive element must be a real `<button>` or `<a>`, at least 44px tall, with labels for icon-only buttons.
- Keep text contrast accessible (4.5:1 for body text).
- Never commit secrets. Use `.env.local` and keep it in `.gitignore`.
- Explain any database change and show the SQL before running it.
- Commit after each working step with a clear message.

---

## 11. Out of scope for the first version

XP and levels, badges, public leaderboards, social feed, chat, photo proof, ads, native app (until after launch).

## 12. Open questions

- Do squad members all start on the same date, or can they join anytime? (Default: anytime, ranked by %.)
- Should one account be able to run more than one challenge at once? (Default: one active challenge.)
- Dark mode in v1 or later? (Default: later.)
