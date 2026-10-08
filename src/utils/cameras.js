// Why no camera is listed, from what the web view found and what Linux
// itself sees (/sys/class/video4linux, via the list_cameras command).

const names = (cameras) => cameras.map((c) => `"${c.name}"`).join(' and ')

/**
 * Returns null when cameras were found, else { message, hint }.
 * `permissionError` is the name of the error from getUserMedia, if any.
 */
export function cameraProblem({ found, systemCameras, permissionError }) {
  if (permissionError === 'NotAllowedError') {
    return {
      message: 'Camera access was refused',
      hint: 'If your desktop asked whether Linux Capture may use the camera, allow it. Otherwise check the camera privacy setting in your system settings, then click Refresh.',
    }
  }
  if (found > 0) return null
  if (permissionError === 'NotReadableError') {
    return {
      message: 'The camera is in use by another application',
      hint: 'Close other apps that use the camera (video calls, Cheese, OBS, a browser tab), then click Refresh.',
    }
  }
  if (!systemCameras) {
    return { message: 'No camera found', hint: 'Plug in a webcam (or switch on the built-in one), then click Refresh.' }
  }
  if (systemCameras.length === 0) {
    return {
      message: 'Linux does not see any camera',
      hint: 'Plug the webcam in again. For a built-in camera, check its privacy switch or Fn-key shortcut and that it is enabled in the BIOS/UEFI settings. Then click Refresh.',
    }
  }
  const blocked = systemCameras.filter((c) => !c.accessible)
  if (blocked.length === systemCameras.length) {
    return {
      message: `Linux sees ${names(systemCameras)}, but you don't have permission to use ${systemCameras.length > 1 ? 'them' : 'it'}`,
      hint: `Add yourself to the "video" group — run: sudo usermod -aG video $USER — then log out and back in. (${blocked.map((c) => c.device).join(', ')} must be readable.)`,
    }
  }
  return {
    message: `Linux sees ${names(systemCameras)}, but the app's video engine can't open ${systemCameras.length > 1 ? 'them' : 'it'}`,
    hint: 'Install the GStreamer camera plugins — run: sudo apt install gstreamer1.0-plugins-good gstreamer1.0-pipewire — then restart the app.',
  }
}
