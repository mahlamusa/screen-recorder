import { describe, expect, it } from 'vitest'
import { cameraProblem } from './cameras'

const cam = (name, accessible = true, device = '/dev/video0') => ({ name, accessible, device })

describe('cameraProblem', () => {
  it('is fine when the web view found a camera', () => {
    expect(cameraProblem({ found: 2, systemCameras: [] })).toBeNull()
  })

  it('says when access was refused, even if a nameless camera is listed', () => {
    expect(cameraProblem({ found: 1, systemCameras: [cam('A')], permissionError: 'NotAllowedError' }).message).toMatch(/refused/)
  })

  it('says when the camera is busy', () => {
    expect(cameraProblem({ found: 0, systemCameras: [cam('A')], permissionError: 'NotReadableError' }).message).toMatch(/in use/)
  })

  it('says when Linux sees no camera at all', () => {
    expect(cameraProblem({ found: 0, systemCameras: [] }).hint).toMatch(/privacy switch|BIOS/)
  })

  it('points at the video group when the devices are not readable', () => {
    const p = cameraProblem({ found: 0, systemCameras: [cam('Integrated Camera', false), cam('USB Webcam', false, '/dev/video2')] })
    expect(p.message).toMatch(/"Integrated Camera" and "USB Webcam".*permission to use them/)
    expect(p.hint).toMatch(/usermod -aG video/)
    expect(p.hint).toMatch(/\/dev\/video2/)
  })

  it('points at the GStreamer plugins when Linux can open the camera but the app cannot', () => {
    const p = cameraProblem({ found: 0, systemCameras: [cam('Integrated Camera')] })
    expect(p.message).toMatch(/video engine can't open it/)
    expect(p.hint).toMatch(/gstreamer1.0-plugins-good/)
  })
})
