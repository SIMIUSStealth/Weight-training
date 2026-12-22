# Product plan: usability and analytics (December 2026)

## The short version

Logging in Iron Ladder is already fast: one tap to start, three for a planned
three-set exercise, 32 for a full Session A with none wasted. Two things hold
the app back:

1. **It drops things mid-workout.** Leave the screen and you lose your place and
   your rest timer. One tap on Discard deletes every logged set.
2. **Some of its numbers mislead.** The arithmetic is right, but the definitions
   are not. Lifts that are progressing get called "stalled", and lifts that are
   stuck are never flagged. Someone on schedule is warned every week.

So the plan is: protect the log, then make the numbers honest, and only then add
anything new. All three releases below are built. `ROADMAP.md` has the summary.

## How we got here

Four parallel reviews: a UX audit of the running app, a recomputation of every
number on screen, a comparison with other strength apps, and a review of the
training research. Limits worth knowing:

- The audits used a **made-up 20-week history** (34 workouts), because real logs
  stay on the phone. Thresholds should be re-checked on a real backup.
- The competitor review is based on **search summaries, not pages read in full**.
  It shaped priorities; nothing here depends on it alone.
- Most studies were read as abstracts, and most tested young adults for 6–12 weeks.
- Everything ran in desktop Chromium emulating a phone. **Nothing has been tested
  on a real iPhone yet.**

## What we are aiming for

| Goal | Measure | Before | Target | Now |
|---|---|---|---|---|
| Never lose my place | Taps to get back to the right exercise after a reload | 2 taps + 1 scroll, timer gone | 0, timer intact | 0, timer intact (within 45 minutes of the last set; after that, one tap on Resume) |
| Never lose my work | One-tap ways to lose logged sets or an open workout | 2 | 0 | 0 (an untouched workout still closes in one tap) |
| Stay fast | Taps for a full Session A as planned | 32 | 32 or fewer | 31 |
| Easy to hit and read | Workout controls under 44 px | 31 of 42 | 0 | 0 |
| Honest warnings | False schedule alerts per week for someone on schedule | 2 days a week | 0 | 0 |
| Answer "am I stronger?" | Scrolling needed on Insights | about 970 px | First section after alerts | First section after alerts |

The app has no telemetry, by design, so these are checked by scripted runs and
by using it, not by tracking.

## Release 1: never lose my place

| # | Change | Why |
|---|---|---|
| 1.1 | Keep the current exercise and rest timer through minimise and reload; reopen a live workout on launch | Both were lost every time |
| 1.2 | "Rest over +0:45" stays up until the next set; sound unlocked by the tap that starts the rest | The end of rest showed for under a second; iPhones normally block sound that no tap started |
| 1.3 | Confirm Discard and Restore; Finish says how many sets are not logged | Each could lose or close a workout in one tap |
| 1.4 | Skipping the optional finisher leads to Finish, not Split; a leftover part never blocks the next day | Session B had no start button on Wednesday |
| 1.5 | After a load increase, pre-fill the reps expected at the new load | Ticking last week's reps logged work that wasn't done and set off more level-ups |
| 1.6 | 44 px touch areas, readable greys, labelled dialogs, usable at 320 px | 289 of 311 contrast failures came from one colour |
| 1.7 | Tap the exercise name to see its last five sessions | It took 7 taps and lost your place |

## Release 2: honest numbers

Four questions, each tied to a decision:

| Question | Metric | Decision it drives |
|---|---|---|
| Is this lift moving? | **Lift status.** Stuck = 5+ sessions at a load, no better rep total in the last 4, and 21+ days since the best | Push harder, ease off, or change the lift |
| Am I getting stronger? | **Strength trend.** Middle value of the last 3 sessions against 3 from about 12 weeks ago; under 5% counts as steady | Keep going or change something |
| Is each muscle getting enough? | **Weekly sets per muscle.** Average of the last 4 full weeks; helper muscles count half | Add or drop sets |
| Am I showing up? | **Workouts per week** against a goal you set | Fit the plan to your real week |

Also fixed: two trophies for one set, a split workout marking next week's day as
done, comparisons that changed with the time of day, and lifts shown as having
history they never had.

The kg-lifted totals and the popularity ranking stay, lower on the page. Total
weight is motivating, but it is not evidence of progress.

## Release 3: loads and data safety

Two items came forward from the backlog, and testing added the rest.

| Change | Why |
|---|---|
| A machine or cable exercise can have its own weight step and lightest weight | Real stacks don't share one step size |
| Deleting or correcting a workout takes back the level-up it earned | The heavier load used to stay |
| Effort choices 0, 1, 2, 3, 4+ | Three left is fine and six is too easy; "3+" hid the difference |
| Finishing saves everything in one step, with "Try again" | A failed save could delete the open workout |
| Backups include the open workout; damaged files are refused | Both could cost data |
| One live tab at a time | Two tabs overwrote each other's sets |

## Next, in order

1. **Re-tune on real data.** Import a real backup and check the stuck and strength rules against it. *Small.*
2. **Check on a real iPhone.** Rest sound, silent switch, screen lock, VoiceOver. *Small.*
3. **Bodyweight, protein and sleep as context.** Weekly averages, shown when a lift is stuck. *Medium.*
4. **Lighter week offered when it is needed**, rather than fixed at week 6. *Medium; weak evidence, so low priority.*

## Deliberately not doing

- **An overall strength or recovery score.** It hides which lift needs attention.
- **More questions per set.** Speed is what the app does best.
- **Rest alerts on a locked iPhone, Live Activities, Apple Health.** Web apps can't do these without a server or a native app. Keeping the screen awake is the workable answer.
- **Social features.** It is a single-user app by design.

## How it was tested

Unit tests run in two time zones. Separate testers, who had not written the code,
then tried to break the app in Chromium at 390 and 320 px. They recomputed every
number without the app's code, and compared the screens over 200 generated training
histories. Their findings were fixed and the fixes tested again.

**Known gap:** a plank target can stay too high after two corrections in a row: delete
the older of two workouts that raised it, then edit the newer one. Set it by hand.

## Risks

- **Fewer trophies and a slower stall warning** may feel like a step back. They are meant to mean more when they appear.
- **The cut-offs are judgement informed by research**, not proven lines. No study defines a plateau exactly.
- **The default goal is 2 workouts a week** when Session A or B is in the plan. Change it in Settings.
