import { useEffect } from 'react'
import { useAppStore } from './store/appStore'
import { TitleBar } from './components/ui/TitleBar'
import { MainCapture } from './components/MainCapture'
import { CountdownOverlay } from './components/CountdownOverlay'
import { Settings } from './components/Settings'
import { ensureDefaultDirectories } from './utils/fs'
import { useSettingsLoader } from './hooks/useSettingsLoader'

function App() {
  const activeView = useAppStore((state) => state.activeView)
  const theme = useAppStore((state) => state.theme)

  // Load settings on app start
  useSettingsLoader()

  // Initialize directories on app start
  useEffect(() => {
    ensureDefaultDirectories().catch(err => {
      console.error('Failed to initialize directories:', err)
    })
  }, [])

  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark')
    } else {
      document.documentElement.classList.remove('dark')
    }
  }, [theme])

  return (
    <div className="h-screen flex flex-col bg-background-light dark:bg-background-dark font-display text-slate-900 dark:text-slate-100 overflow-hidden">
      <TitleBar />
      <div className="flex-1 overflow-hidden">
        {activeView === 'main' && <MainCapture />}
        {activeView === 'settings' && <Settings />}
        {activeView === 'countdown' && <CountdownOverlay />}
      </div>
    </div>
  )
}

export default App
