import { describe, expect, it } from 'vitest'
import { decodeSession, encodeSession, MAX_TICKS } from '../src/game/codec.js'
import type { RecEvent } from '../src/game/codec.js'
import { attractProgram } from '../src/game/scripts.js'
import { ELEM_COUNT } from '../src/sim/elements.js'

describe('session codec', () => {
  it('roundtrips a mixed event stream', async () => {
    const events: RecEvent[] = [
      { tick: 0, elem: 2, x: 100, y: 50, r: 7, stroke: true },
      { tick: 1, elem: 2, x: 104, y: 55, r: 7, stroke: false },
      { tick: 1, elem: 2, x: 110, y: 61, r: 7, stroke: false },
      { tick: 30, elem: 9, x: 600, y: 320, r: 24, stroke: true }, // big jump + elem change
      { tick: 31, elem: 9, x: 473, y: 100, r: 24, stroke: false }, // >127 delta forces full-xy
      { tick: 500, elem: 0, x: 10, y: 10, r: 3, stroke: true },
    ]
    const rec = { seed: 0xdeadbeef, finalTick: 600, finalHash: 0x12345678, events }
    const decoded = await decodeSession((await encodeSession(rec))!)
    expect(decoded).not.toBeNull()
    expect(decoded!.seed).toBe(rec.seed)
    expect(decoded!.finalTick).toBe(rec.finalTick)
    expect(decoded!.finalHash).toBe(rec.finalHash)
    expect(decoded!.events).toEqual(events)
  })

  it('roundtrips a whole scripted program compactly', async () => {
    const prog = attractProgram()
    const rec = { seed: 7, finalTick: prog.ticks, finalHash: 1, events: prog.events }
    const payload = (await encodeSession(rec))!
    expect(payload.length).toBeLessThan(8 * 1024)
    const decoded = await decodeSession(payload)
    expect(decoded!.events).toEqual(prog.events)
  })

  it('makes no payload for a session that it could not read back', async () => {
    let state = 1
    const next = (below: number): number => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0
      return Math.floor((state / 2 ** 32) * below)
    }
    const events: RecEvent[] = Array.from({ length: 40_000 }, (_, tick) => ({
      tick,
      elem: next(ELEM_COUNT),
      x: next(640),
      y: next(360),
      r: next(25),
      stroke: true,
    }))
    const size = (n: number) => ({ seed: 1, finalTick: n, finalHash: 0, events: events.slice(0, n) })
    expect(await encodeSession(size(40_000))).toBeNull()
    expect(await encodeSession({ ...size(1), finalTick: MAX_TICKS + 1 })).toBeNull()

    const fits = await encodeSession(size(2_000))
    expect((await decodeSession(fits!))!.events).toEqual(events.slice(0, 2_000))
  })

  it('rejects garbage and truncated payloads', async () => {
    expect(await decodeSession('!!!not-base64url!!!')).toBeNull()
    expect(await decodeSession('AAAA')).toBeNull()
    const good = (await encodeSession({ seed: 1, finalTick: 10, finalHash: 2, events: [] }))!
    expect(await decodeSession(good.slice(0, Math.max(1, good.length - 6)))).toBeNull()
  })

  it('rejects an out-of-range element id (attacker-controlled payload)', async () => {
    const evil = { seed: 1, finalTick: 5, finalHash: 0, events: [{ tick: 0, elem: 99, x: 10, y: 10, r: 4, stroke: true }] }
    expect(await decodeSession((await encodeSession(evil))!)).toBeNull()
  })
})
