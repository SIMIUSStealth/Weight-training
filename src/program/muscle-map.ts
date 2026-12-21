// What each exercise trains, for counting weekly sets per muscle: 1 = the
// muscle it is for, 0.5 = a clear helper, anything else is left out. Half sets
// for helpers fitted the growth data best (Pelland 2026); it is a rule of
// thumb, so there are deliberately no finer steps.
//
// Every exercise in the app is listed, retired ones included — a test fails if
// one is missing.

import type { MuscleGroup } from './metrics'

export type MuscleShares = Partial<Record<MuscleGroup, 1 | 0.5>>

const PRESS: MuscleShares = { Chest: 1, Triceps: 0.5, Shoulders: 0.5 }
const TRICEPS_PRESS: MuscleShares = { Triceps: 1, Chest: 0.5 }
const OVERHEAD: MuscleShares = { Shoulders: 1, Triceps: 0.5 }
const PULL: MuscleShares = { Back: 1, Biceps: 0.5 }
const REAR_DELT: MuscleShares = { Shoulders: 1, Back: 0.5 }
const SQUAT: MuscleShares = { Quads: 1, Glutes: 0.5 }
const HINGE: MuscleShares = { Hamstrings: 1, Glutes: 0.5 }
const HIPS_AND_CORE: MuscleShares = { Core: 1, Hamstrings: 0.5, Glutes: 0.5 }

export const MUSCLE_SHARES: Record<string, MuscleShares> = {
  // Chest
  'bench-press': PRESS,
  'db-bench-press': PRESS,
  'incline-db-press': PRESS,
  'decline-db-press': PRESS,
  'machine-chest-press': PRESS,
  'push-up': PRESS,
  dip: PRESS,
  'low-to-high-cable-fly': { Chest: 1 },
  'high-to-low-cable-fly': { Chest: 1 },
  'floor-press': PRESS,
  'squeeze-press': PRESS,
  'chest-flye': { Chest: 1 },
  'dumbbell-pullover': { Chest: 1, Back: 0.5 },

  // Back (the traps count here: they have no group of their own)
  'pull-up': PULL,
  'lat-pulldown': PULL,
  'close-grip-lat-pulldown': PULL,
  'wide-grip-lat-pulldown': PULL,
  'cable-row': PULL,
  'machine-row': PULL,
  't-bar-row': PULL,
  'one-arm-db-row': PULL,
  'db-shrug': { Back: 1 },
  'barbell-shrug': { Back: 1 },

  // Shoulders
  'shoulder-press': OVERHEAD,
  'db-shoulder-press': OVERHEAD,
  'overhead-press': OVERHEAD,
  'arnold-press': OVERHEAD,
  'face-pull': REAR_DELT,
  'rear-delt-fly': REAR_DELT,
  'lateral-raise': { Shoulders: 1 },
  'front-raise': { Shoulders: 1 },

  // Arms
  'bench-dip': TRICEPS_PRESS,
  'machine-dip': TRICEPS_PRESS,
  'diamond-push-up': TRICEPS_PRESS,
  'cable-pushdown': { Triceps: 1 },
  'bar-pushdown': { Triceps: 1 },
  'overhead-cable-extension': { Triceps: 1 },
  'triceps-extension': { Triceps: 1 },
  'triceps-kickback': { Triceps: 1 },
  'single-arm-oh-ext': { Triceps: 1 },
  'biceps-curl': { Biceps: 1 },
  'concentration-curl': { Biceps: 1 },
  'zottman-curl': { Biceps: 1, Forearms: 0.5 },
  'hammer-curl': { Biceps: 1, Forearms: 0.5 },
  'reverse-curl': { Forearms: 1, Biceps: 0.5 },
  'wrist-curl': { Forearms: 1 },
  'reverse-wrist-curl': { Forearms: 1 },
  'behind-back-wrist-curl': { Forearms: 1 },

  // Legs
  'leg-press': SQUAT,
  'single-leg-leg-press': SQUAT,
  'back-squat': SQUAT,
  'goblet-squat': SQUAT,
  'bulgarian-split-squat': SQUAT,
  'reverse-lunge': SQUAT,
  'step-up': SQUAT,
  'leg-extension': { Quads: 1 },
  deadlift: HINGE,
  'db-rdl': HINGE,
  'barbell-rdl': HINGE,
  'romanian-deadlift': HINGE,
  'single-leg-rdl': HINGE,
  'hip-thrust': { Glutes: 1, Hamstrings: 0.5 },
  'hamstring-curl': { Hamstrings: 1 },
  'prone-leg-curl': { Hamstrings: 1 },
  'machine-calf-raise': { Calves: 1 },
  'calf-raise': { Calves: 1 },
  'single-leg-calf-raise': { Calves: 1 },

  // Core
  'back-extension': HIPS_AND_CORE,
  'machine-ab-crunch': { Core: 1 },
  'machine-ab-crunch-feet-anchored': { Core: 1 },
  'cable-crunch': { Core: 1 },
  'hanging-leg-raise': { Core: 1 },
  'ab-wheel-rollout': { Core: 1 },
  'pallof-press': { Core: 1 },
  plank: { Core: 1 },
  'side-plank': { Core: 1 },
  'hollow-hold': { Core: 1 },
  'weighted-crunch': { Core: 1 },
  'weighted-situp': { Core: 1 },
  'weighted-side-bend': { Core: 1 },
  'russian-twist': { Core: 1 },
  'wood-chop': { Core: 1 },
  'kb-plank-pull-through': { Core: 1 },
  'kb-halo': { Core: 1, Shoulders: 0.5 },
  'kb-around-the-world': { Core: 1 },
  'kb-shoveling': { Core: 1 },
  'kb-swing': HIPS_AND_CORE,
  'kb-iron-trident': { Core: 1 },
  'kb-situp-to-stand': { Core: 1, Quads: 0.5 },
}

/** What a set of an exercise counts toward (nothing for an unknown id). */
export function muscleShares(exerciseId: string): [MuscleGroup, number][] {
  return Object.entries(MUSCLE_SHARES[exerciseId] ?? {}) as [MuscleGroup, number][]
}
