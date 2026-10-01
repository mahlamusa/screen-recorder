import { describe, expect, it } from 'vitest'
import { comboFromEvent } from './Shortcuts'

const key = (props) => ({ ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...props })

describe('comboFromEvent', () => {
  it('builds the shortcut string the global-shortcut plugin expects', () => {
    expect(comboFromEvent(key({ key: 'r', code: 'KeyR', ctrlKey: true, altKey: true }))).toBe('Ctrl+Alt+R')
    expect(comboFromEvent(key({ key: '5', code: 'Digit5', shiftKey: true, metaKey: true }))).toBe('Shift+Super+5')
    expect(comboFromEvent(key({ key: 'PrintScreen', code: 'PrintScreen' }))).toBe('PrintScreen')
    expect(comboFromEvent(key({ key: 'F9', code: 'F9', ctrlKey: true }))).toBe('Ctrl+F9')
  })

  it('uses the physical key, so layouts and Shift do not change the letter', () => {
    expect(comboFromEvent(key({ key: 'Å', code: 'KeyA', shiftKey: true, altKey: true }))).toBe('Alt+Shift+A')
  })

  it('waits while only modifiers are held', () => {
    expect(comboFromEvent(key({ key: 'Control', code: 'ControlLeft', ctrlKey: true }))).toBeNull()
    expect(comboFromEvent(key({ key: 'Shift', code: 'ShiftLeft', shiftKey: true }))).toBeNull()
  })
})
