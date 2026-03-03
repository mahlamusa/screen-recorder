import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import WebcamOverlayWindow from './WebcamOverlayWindow.jsx'

// Check which window is loading
const urlParams = new URLSearchParams(window.location.search)
const windowLabel = urlParams.get('window') || 'main'

const AppComponent = windowLabel === 'webcam-overlay' ? WebcamOverlayWindow : App

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <AppComponent />
  </StrictMode>,
)
