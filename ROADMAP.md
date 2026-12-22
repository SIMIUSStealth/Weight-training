# Iron Ladder — Roadmap

Running list of shipped features and the backlog, so ideas aren't lost.

## Shipped

- **Never lose my place, honest numbers (2026-12)** — a usability and analytics
  review, then three releases. Reasons and limits: `docs/product-plan.md`; rules:
  `docs/training-program.md`.
  - *Workout:* your place and the rest timer survive minimise and reload, "Rest
    over" stays until the next set, and Discard, Restore and an early Finish ask
    first. Reps are pre-filled for the new load after a level-up. Tap the
    exercise name for its last five sessions. Effort is 0–3 or 4+ reps left.
  - *Insights* answers four questions: what needs attention, am I getting
    stronger, is each muscle getting enough, am I showing up. "Stuck" needs 5+
    sessions at a load, no better total in the last 4, and 21+ days.
  - *Loads:* a machine or cable exercise can have its own weight step, and
    deleting or correcting a workout takes back the level-up it earned.
  - *Data safety:* a finish is saved in one transaction with "Try again" if it
    fails, backups include the open workout, a lost database connection
    reopens, only one tab is live at a time, and damaged backups are refused.
  - *Dates and access:* a workout belongs to the day it was started; focus,
    labels, contrast and tap areas were fixed throughout.
- **Stretch tab (2026-11)** — a separate, untracked section of easy moves to
  pick from: a gentle routine for a sore back of the knee (calf and hamstring
  length, a nerve glide, heel slides — with a when-to-see-a-physio note), a
  10-minute no-kit easy-strength routine, hips & legs, and back & shoulders.
  Each move shows what it reaches, how much, how, what it should feel like,
  and a "Watch examples" video search. Content lives in `program/mobility.ts`.
- **Searchable exercise picker (2026-11)** — "Add exercise" in a workout lists
  every exercise once, grouped by muscle (sticky headers, A–Z within), with a
  search box (name, muscle, kit, "db") and a muscle filter. An exercise joins
  the block the workout is running where it has a slot there, so it keeps the
  session's sets, reps and rest.
- **Shrugs (2026-11)** — dumbbell shrug (16 kg to start) and barbell shrug
  (40 kg), 3 × 10–15, as an add-on for the traps: offered in Session A,
  Session B (before the arm finisher, 60 s rest) and the isolations. Like the
  face pull, they only appear on a day you add them to — or mid-workout via
  Add exercise.
- **Logging polish, history you can fix, and a safety net (2026-11)** — the
  whole review list below.
  - *Workout screen:* the set table sits right under the load (description
    and cue moved under "How to perform", coaching folds to one line). Every
    set has its own load — a change applies to that set and the unlogged ones
    after it, logged sets keep theirs — so top sets and drop sets are real,
    and records, volume and the level-up rule read the per-set load. An
    effort chip on the current set logs it in one tap. Per-exercise note
    (shown next time), warm-up ramp snapped down to real weights (a
    checklist, not logged), plates per side on barbell lifts, a clock since
    the first set, screen kept awake (Settings), and a Finish prompt when the
    last set is ticked. Minimise is a chevron, not a cross.
  - *History:* month calendar (tap a day) with a recap — workouts, sets, kg,
    records — and cards with the session's name, duration, volume and
    exercises. A session can be edited: reps, loads, sets, notes and its day
    (which repairs the ones saved on the wrong date); records are re-derived
    across the log after an edit or a delete. Estimated-1RM chart per lift.
  - *Around a workout:* Today shows "… is still open — Finish" for a workout
    left behind; the summary takes a session note, today's body stats and a
    backup when one is due.
  - *Safety:* a crash shows a screen with "Save a backup" (read straight from
    storage) instead of a blank page; a failed write to the device raises a
    banner with a backup button. Settings shows the build time.
  - `Workout.tsx` split into `overlays/workout/` (set rows, sheets, coach
    strip, timers).
- **The app remembers what you actually did (2026-11)** — three fixes from a
  review of real logs. (1) Sets added on top of the scheme carry over: a slot
  opens with as many sets as you did there last time (the 2-set arm finisher
  done as 3 stays 3; one session back at the program's count resets it), and
  every one of them shows its "last time" number. (2) The load you trained at
  is your load: a weight changed mid-workout is where the next workout opens
  and where a level-up climbs from, instead of snapping back to the old one.
  (3) Sets are time-stamped: a workout opened long before training starts at
  its first set, and one finished long after (Finish tapped days later) ends
  at its last set — so it lands on the right day and week with a real
  duration. Body stats are dated by the local day, not UTC's.
- **Updates show on the next launch (2026-10)** — when a new deploy takes over
  the installed app, it reloads itself once instead of waiting for a second
  relaunch.
- **A/B program on Monday & Wednesday (2026-10)** — Session A (single-leg leg
  press, assisted pull-up, DB bench, DB RDL, cable row, ab crunch) and Session B
  (leg press, lat pulldown, shoulder press, back extension, assisted dip, Pallof
  press), each ~50 min of straight sets with its own reps and rest (60–90 s),
  plus an optional 2-set curl + pushdown finisher. Every exercise has 2–5
  similar swaps on other equipment; a swap keeps the session's sets, reps and
  rest. Exercises can now sit in several slots (the pull-up opens Session A
  and is Session B's swap), so history and loads carry over. The app counts
  program weeks from the first A/B workout: weeks 1–2 say to leave ~3 reps in
  the tank on leg work, week 6 offers the lighter week. Assisted-machine step
  is its own gym setting (default 2 kg). Existing installs move once: Monday →
  Session A, Wednesday → Session B, the program's stated loads set; other
  days untouched.
- **Form guides + easier navigation (2026-10)** — every exercise shows a
  one-line "what is it" and a "See the form" link to a reputable exercise
  library (ACE Fitness, ExRx.net, NASM, Catalyst Athletics; `guides.ts`). The
  workout header has a scrollable strip of every exercise (done ✓ / sets logged)
  to jump straight to whatever machine is free, and "Next" skips exercises
  you've already finished. Today offers one-tap starts for any other training
  day, not just the next one. Lat pulldown cue rewritten (shoulder blades down
  first, elbows to back pockets, bar to collarbone, slow return); its start
  loads drop to 30 / 30 / 25 kg.
- **Flexible workouts (2026-10)** — tap the workout header for an overview of
  every exercise and its sets (jump to any one), add an exercise from any block,
  remove one you haven't started, swap the current exercise for another option
  in its slot, and add/remove sets — all for that workout only, the weekly plan
  stays put. Extra sets never block a level-up (it takes 3 at the top).
- **Gym routine (2026-10)** — the app moved from one adjustable dumbbell at home
  to a full gym. The program is now the pairs routine in
  `docs/training-program.md`: Pair 1 (pull-up · squat · bench), optional Pair 2
  (dip · hinge), Pair 3 (row · push), optional isolations and leg-day extras, and
  the core triplet or a kettlebell core circuit. Days are built from these
  blocks; alternating blocks rotate "Next" round by round. Loads climb
  per-equipment ladders (barbell, dumbbell rack, machine/cable stack, kettlebells,
  assisted → bodyweight → belt), with the gym's step sizes in Settings. Home
  exercises are retired but their history stays viewable ("Earlier exercises" on
  Progress); plank, biceps curl, goblet squat and Bulgarian split squat carried
  over with their history.
- Guided session flow (11 slots, weight stepping on the ladder, rest timer,
  plank countdown, form cues, finish/split into parts).
- Double-progression engine (auto level-up, stall detection + bridge coaching,
  start-weight self-correction, plank time progression).
- Per-set "last time" (gap-filled — never blank).
- Progress charts + history; bodyweight / protein / sleep logging.
- Exercise swaps (slot-based single-dumbbell variations, independent progress).
- One-tap share backup + weekly reminder + "last backed up".
- Light, token-driven design (`DESIGN.md`), app-shell layout.
- **Effort / reps-in-reserve (RIR) logging + effort-aware coaching.**
- **Per-muscle weekly volume tracker.**
- **Insights tab in Progress** — "Needs attention" urgency feed (week-target
  slipping/tight, 4+ day training gap, stalled lifts, muscles 10+ days
  untrained) + motivation: all-time tiles (workouts, kg lifted, PRs, best week
  streak), 4-week momentum deltas, top est.-1RM strength gains. Visualised with
  a 10-week weekly-volume column chart (emphasis on the current week),
  all-time muscle-balance bars, and per-lift est-1RM sparklines; big totals
  compact-formatted (1,284 / 12.4k / 1.2M).
- **Home-screen hero** — week streak (consecutive weeks hitting the plan's
  training-day target) + segmented week-progress bar + a one-tap "Start <next
  planned day>" button (offers catch-up days when you're behind).
- **Personal records** — rep PRs (most ever at a weight), estimated-1RM PRs
  (Epley), and longest-hold PRs, detected at session commit against prior
  history only (first session sets a quiet baseline). Celebrated in the
  summary, stamped on the session (trophy count in History), and an
  "all-time best" row on the exercise page.
- **Legs (opt-in module)** — simple single-dumbbell leg work you can schedule as
  its own day: goblet squat, Romanian deadlift, reverse lunge, standing calf raise
  (each with a single-dumbbell alternative — Bulgarian split squat, single-leg RDL,
  step-up, single-leg calf raise). A first-class muscle group (own colour, tracked
  in volume / balance / insights) but kept out of the default upper-body session,
  so it's an addition, not a change. Handy for runners adding strength work.
- **Weekly plan / split routine** — a Mon–Sun calendar of muscle-group days
  (rest/to-do/in-progress/done), tap any day to train or edit it (toggle groups,
  swap/add/remove exercises), with a per-muscle frequency hint. Splitting a day
  shows it as "in progress," not a new entry; one workout open at a time.

## Backlog (prioritized)

### Next, in order (from the 2026-12 plan)
1. **Re-tune the stuck and strength rules on a real backup** — they were set on
   made-up data.
2. **Check on a real iPhone** — rest sound and silent switch, lock, VoiceOver.
3. **Bodyweight, protein and sleep as context** when a lift is stuck.
4. **Offer a lighter week when it is needed**, not only on a fixed week.

### From the "20 lb of muscle" video (training-only)
- **Training style: Volume vs Intensity** — a setting that reshapes the routine:
  Volume = 3–4 sets stop ~2–3 short; Intensity = 1–2 sets to failure. Drives set
  count + the effort target. (Subsumes "add a 4th set / adjust sets per exercise".)
- **Experience level (beginner / intermediate / advanced)** — tunes volume
  targets, progression aggressiveness, and how often to nudge a variation swap.
- **Lagging-muscle insight** — flag the slowest-progressing muscle and suggest the
  legit dumbbell levers (add a set there, or swap to a fresh variation).

### Coaching / intelligence
- **Deload & reassessment coaching** — detect multi-lift stalls → suggest a lighter
  week; nudge a variation swap / rep-range change at the 8–12 week mark.
- **Guided warm-up** at session start (the spec's ~5 min).
- **Schedule awareness** — "trained yesterday — rest builds muscle" / "it's been 5
  days", plus a simple M/W/F view.

### Motivation
- **PRs, streaks & weekly recap** — personal records, training streak, weekly digest
  (could become the body of the backup email).

### Data safety
- **Automatic weekly backup** — hands-off to email (3rd-party service) or Google
  Drive (your own cloud). One-tap reminder already shipped.

### Polish
- **First-run calibration** wizard (bodyweight + dial in starting weights).

### Not feasible / out of scope
- Apple Health sync (needs a native app).
- True scheduled push reminders (needs a server).

## Hevy gap analysis (2026-07, analysis only)

Compared Iron Ladder against Hevy's advertised feature set and independent
reviews. Two structural takeaways:

1. **Iron Ladder's edge is coaching.** Reviewers consistently note Hevy "logs
   what you do but doesn't tell you what to do next" (no periodization or
   auto-regulation). Our double-progression engine, stall/bridge coaching,
   RIR-aware effort notes, and start-weight self-correction are the
   differentiator — deepen these rather than dilute them.
2. **Hevy's edge is logging polish + motivation loops.** The gaps worth
   closing are almost all cheap analytics/UX wins on data we already store.

Adoptable (prioritized):
- **Tier 1 — cheap, high impact**
  - ~~Live PR detection + celebration~~ → shipped (see above).
  - Estimated 1RM trend chart per exercise (Epley), alongside volume/top-set
    (the per-set 1RM math now exists in records.ts).
  - Warm-up set calculator: % of working weight snapped DOWN to ladder rungs
    (e.g. 50% × 8 before the first exercise) — the spec's warm-up, made concrete.
  - Per-exercise session notes ("felt strong", "elbow niggle") shown as
    last-time context next time.
  - Supersets: pair adjacent small-muscle slots (forearms, abs) to shorten
    sessions; a session-flow grouping, no engine change.
- **Tier 2 — medium**
  - Monthly report / year-in-review recap (extends the planned weekly recap).
  - Body measurements beyond weight (arms/chest/waist) on the History screen.
  - Custom exercises (user-defined name/muscle/rep-range → joins a slot).
  - Muscle-distribution trend (4-week volume history, not just current week).
- **Not adoptable in a PWA / by design**
  - Apple Watch app, home-screen widgets, Live Activities (native-only APIs).
  - Social feed, leaderboards, routine sharing, coach marketplace (single-user
    app by design).

  - Exercise video library (hosting out of scope; form cues + could link out).

## App review + Hevy comparison (2026-11)

From reading the code, running the app on a real backup (35 sessions) and
comparing with Hevy's logging screen. Coaching is still the edge; the gaps
were in logging polish — per-set weight, set rows above the fold, a finish
nudge, editing history, a workout clock, faster effort logging, notes,
warm-ups, plates, richer history, a 1RM chart, a crash screen and failed-save
warnings. **All shipped** (see the top of this file).

Still open from that comparison: custom exercises, body measurements beyond
weight, logged warm-up / drop set *types* (a drop set is logged as a lighter
set; warm-ups are a checklist), and a year-in-review.
