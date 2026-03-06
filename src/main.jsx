import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import WebcamOverlayWindow from './WebcamOverlayWindow.jsx'
import CountdownWindow from './CountdownWindow.jsx'
import RegionSelectorWindow from './RegionSelectorWindow.jsx'
import ScreenshotEditorWindow from './ScreenshotEditorWindow.jsx'
import VideoEditorWindow from './VideoEditorWindow.jsx'

// Check which window is loading
const urlParams = new URLSearchParams(window.location.search)
const windowLabel = urlParams.get('window') || 'main'

const AppComponent =
  windowLabel === 'webcam-overlay'    ? WebcamOverlayWindow :
  windowLabel === 'countdown'         ? CountdownWindow :
  windowLabel === 'region-selector'   ? RegionSelectorWindow :
  windowLabel === 'screenshot-editor' ? ScreenshotEditorWindow :
  windowLabel === 'video-editor'      ? VideoEditorWindow :
  App

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <AppComponent />
  </StrictMode>,
)
