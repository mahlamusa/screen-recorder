import { describe, expect, it } from 'vitest'
import { DEFAULT_BACKGROUND, GRADIENTS, coverRect, gradientFor, gradientLine, updateMaskAlpha } from './backgroundEffects'

describe('mask alpha', () => {
  it('maps confidence to a smooth 0–255 ramp', () => {
    const alpha = new Float32Array(4)
    updateMaskAlpha(new Float32Array([0, 0.25, 0.5, 1]), alpha, { keep: 0 })
    expect(Array.from(alpha)).toEqual([0, 0, 127.5, 255])
  })

  it('blends with the previous frame to avoid flicker', () => {
    const alpha = new Float32Array([255])
    updateMaskAlpha(new Float32Array([0]), alpha, { keep: 0.4 })
    expect(alpha[0]).toBeCloseTo(102, 0)
    updateMaskAlpha(new Float32Array([0]), alpha, { keep: 0.4 })
    expect(alpha[0]).toBeLessThan(50)
  })
})

describe('background geometry', () => {
  it('covers the frame without stretching', () => {
    // A square image behind a 16:9 frame: crop top and bottom
    expect(coverRect(1000, 1000, 1600, 900)).toEqual({ x: 0, y: 218.75, w: 1000, h: 562.5 })
    // A wide image behind a 4:3 frame: crop the sides
    const r = coverRect(1920, 1080, 640, 480)
    expect(r.h).toBe(1080)
    expect(r.w).toBe(1440)
    expect(r.x).toBe(240)
  })

  it('runs a 90° gradient left to right and 180° top to bottom, like CSS', () => {
    expect(gradientLine(90, 200, 100).map((v) => Math.round(v) + 0)).toEqual([0, 50, 200, 50])
    expect(gradientLine(180, 200, 100).map((v) => Math.round(v) + 0)).toEqual([100, 0, 100, 100])
  })

  it('uses the chosen preset or the custom colours', () => {
    expect(gradientFor({ ...DEFAULT_BACKGROUND, gradient: 'sunset' }).colors).toEqual(GRADIENTS.find((g) => g.id === 'sunset').colors)
    expect(gradientFor({ ...DEFAULT_BACKGROUND, gradient: 'custom', customColors: ['#000000', '#ffffff'] }).colors).toEqual(['#000000', '#ffffff'])
    expect(gradientFor({ ...DEFAULT_BACKGROUND, gradient: 'gone' }).colors).toEqual(GRADIENTS[0].colors)
  })
})
