import { describe, expect, it } from 'vitest'
import { DEFAULT_STYLE, PRESETS, animationAt, styleOf, titleCentre, wrapLines } from './textStyle'

const title = (patch) => ({ text: 'Hi', start: 1, end: 3, ...DEFAULT_STYLE, animDuration: 0.5, ...patch })

describe('caption animations (as the export draws them)', () => {
  it('is fully shown between the animations', () => {
    expect(animationAt(title({ animIn: 'pop', animOut: 'slide-up' }), 2)).toEqual({ alpha: 1, dx: 0, dy: 0, scale: 1, reveal: 1 })
  })

  it('fades in and out linearly', () => {
    expect(animationAt(title({ animIn: 'fade', animOut: 'fade' }), 1.25).alpha).toBeCloseTo(0.5)
    expect(animationAt(title({ animIn: 'fade', animOut: 'fade' }), 2.75).alpha).toBeCloseTo(0.5)
    expect(animationAt(title({ animIn: 'none', animOut: 'none' }), 1).alpha).toBe(1)
  })

  it('slides with an ease-out by 8% (up/down) or 10% (sideways) of the frame', () => {
    const a = animationAt(title({ animIn: 'slide-up', animOut: 'none' }), 1)
    expect(a).toMatchObject({ alpha: 0, dy: 0.08 })
    // half-way, the ease-out has done 7/8 of the move: (1-0.5)^3 left
    expect(animationAt(title({ animIn: 'slide-left', animOut: 'none' }), 1.25).dx).toBeCloseTo(0.1 * 0.125)
    expect(animationAt(title({ animIn: 'none', animOut: 'slide-right' }), 2.75).dx).toBeCloseTo(-0.1 * 0.125)
  })

  it('pops from half size and reveals left to right', () => {
    expect(animationAt(title({ animIn: 'pop', animOut: 'none' }), 1).scale).toBe(0.5)
    expect(animationAt(title({ animIn: 'pop', animOut: 'none' }), 1.25).scale).toBeCloseTo(1 - 0.5 * 0.125)
    const r = animationAt(title({ animIn: 'reveal', animOut: 'none' }), 1.25)
    expect(r).toMatchObject({ alpha: 1, reveal: 0.5 })
  })

  it('keeps the animations within half of a short caption', () => {
    expect(animationAt(title({ end: 1.4, animIn: 'fade' }), 1.1).alpha).toBeCloseTo(0.5)
  })
})

describe('caption style', () => {
  it('fills in the defaults', () => {
    expect(styleOf({ text: 'x', color: '#ff0000' })).toMatchObject({ color: '#ff0000', font: 'sans', box: true })
  })

  it('wraps words to the width and keeps line breaks', () => {
    const ctx = { measureText: (s) => ({ width: s.length * 10 }) }
    expect(wrapLines(ctx, 'one two three four', 90)).toEqual(['one two', 'three', 'four'])
    expect(wrapLines(ctx, '  keep\nmy   breaks ', 200)).toEqual(['keep', 'my breaks'])
  })
})

describe('caption placement', () => {
  it('keeps a caption inside the frame', () => {
    const t = { text: 'x', x: 0.98, y: 0.02 }
    expect(titleCentre(t, 1000, 500, { width: 200, height: 100 })).toEqual({ x: 900, y: 50 })
    expect(titleCentre({ ...t, x: 0.5, y: 0.5 }, 1000, 500, { width: 200, height: 100 })).toEqual({ x: 500, y: 250 })
    // wider than the frame: centred
    expect(titleCentre(t, 1000, 500, { width: 1200, height: 100 }).x).toBe(500)
  })

  it('has presets that change the look but never move the caption', () => {
    for (const p of PRESETS) {
      expect(p.style).not.toHaveProperty('x')
      expect(p.style).not.toHaveProperty('y')
    }
  })
})
