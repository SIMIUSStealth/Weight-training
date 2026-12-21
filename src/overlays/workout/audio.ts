// Rest / hold alerts: a short beep and a vibration, both best-effort.

// One shared AudioContext for the app's lifetime — iOS Safari caps live
// contexts (~4), so creating one per beep permanently kills audio mid-workout.
let sharedAudioCtx: AudioContext | null = null

function audioCtx(): AudioContext {
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
  sharedAudioCtx ??= new Ctx()
  void sharedAudioCtx.resume() // iOS auto-suspends idle contexts
  return sharedAudioCtx
}

/**
 * Call inside the tap that starts a rest or a hold: iOS only lets a page make
 * a sound later if its audio was started by a tap.
 */
export function primeAudio() {
  try {
    const ctx = audioCtx()
    const silent = ctx.createBufferSource()
    silent.buffer = ctx.createBuffer(1, 1, 22050)
    silent.connect(ctx.destination)
    silent.start()
  } catch {
    /* ignore */
  }
}

/**
 * Sound now or not at all: on audio the phone has suspended, a tone would wait
 * for the next tap and play then, long after the rest it was for.
 */
export function beep(freq = 880, dur = 0.45) {
  try {
    const ctx = sharedAudioCtx
    if (ctx?.state !== 'running') return
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.connect(g)
    g.connect(ctx.destination)
    o.type = 'sine'
    o.frequency.value = freq
    g.gain.setValueAtTime(0.0001, ctx.currentTime)
    g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + 0.02)
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur)
    o.start()
    o.stop(ctx.currentTime + dur + 0.02)
  } catch {
    /* ignore */
  }
}

export function vibrate(ms: number) {
  try {
    navigator.vibrate?.(ms)
  } catch {
    /* ignore */
  }
}
