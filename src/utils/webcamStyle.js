// Webcam frame styling shared by the main-window preview and the on-screen
// webcam window, so what you see in the preview is what gets recorded.

export function webcamShapeClass(shape) {
  switch (shape) {
    case 'circle': return 'rounded-full'
    case 'rectangle': return 'rounded-xl'
    default: return 'rounded-lg'
  }
}

export function hexToRgba(hex, alpha) {
  const h = hex.replace('#', '')
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export function webcamBorder(color, opacityPercent) {
  return `4px solid ${hexToRgba(color, opacityPercent / 100)}`
}
