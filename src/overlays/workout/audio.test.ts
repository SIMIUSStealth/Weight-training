import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** An AudioContext that counts the tones it was given, in a state we set. */
class FakeContext {
  static last: FakeContext | undefined
  state = 'suspended'
  currentTime = 0
  destination = {}
  tones = 0
  constructor() {
    FakeContext.last = this
  }
  resume() {
    return Promise.resolve()
  }
  createBuffer = () => ({})
  createBufferSource = () => ({ connect() {}, start() {} })
  createGain = () => ({
    connect() {},
    gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
  })
  createOscillator = () => ({
    connect() {},
    frequency: {},
    start: () => void (this.tones += 1),
    stop() {},
  })
}

describe('beep', () => {
  beforeEach(() => {
    vi.resetModules()
    FakeContext.last = undefined
    vi.stubGlobal('window', { AudioContext: FakeContext })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('sounds only on audio that is running at that moment, never later', async () => {
    const { beep, primeAudio } = await import('./audio')
    beep()
    expect(FakeContext.last).toBeUndefined() // no tap has started any audio
    primeAudio()
    const ctx = FakeContext.last!
    beep()
    expect(ctx.tones).toBe(0) // suspended: it would wait for the next tap
    ctx.state = 'running'
    beep()
    expect(ctx.tones).toBe(1)
  })
})
