import { useState } from 'react'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { General } from './General'
import { VideoQuality } from './VideoQuality'
import { Shortcuts } from './Shortcuts'
import { Storage } from './Storage'
import { Audio } from './Audio'
import { About } from './About'
import { VideoEditorSettings } from './VideoEditorSettings'

const pages = [
  { id: 'general', label: 'General', icon: 'settings' },
  { id: 'video', label: 'Video Quality', icon: 'videocam' },
  { id: 'shortcuts', label: 'Shortcuts', icon: 'keyboard' },
  { id: 'storage', label: 'Storage', icon: 'folder' },
  { id: 'audio', label: 'Audio', icon: 'mic' },
  { id: 'editor', label: 'Video Editor', icon: 'movie_edit' },
  { id: 'about', label: 'About', icon: 'info' },
]

export function Settings() {
  const [activePage, setActivePage] = useState('general')

  return (
    <div className="flex h-full overflow-hidden">
      {/* Sidebar */}
      <aside className="w-64 border-r border-slate-200 dark:border-slate-800 flex flex-col bg-background-dark/50">
        <div className="p-6">
          <h1 className="text-xl font-bold tracking-tight text-primary">ScreenCapture</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 uppercase tracking-widest font-semibold">
            Linux Tool v2.0
          </p>
        </div>

        <nav className="flex-1 px-4 space-y-1">
          {pages.map((page) => (
            <button
              key={page.id}
              onClick={() => setActivePage(page.id)}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${
                activePage === page.id
                  ? 'bg-primary text-white shadow-lg shadow-primary/20'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <MaterialSymbol icon={page.icon} />
              <span className="text-sm font-medium">{page.label}</span>
            </button>
          ))}
        </nav>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto bg-background-light dark:bg-background-dark">
        {activePage === 'general' && <General />}
        {activePage === 'video' && <VideoQuality />}
        {activePage === 'shortcuts' && <Shortcuts />}
        {activePage === 'storage' && <Storage />}
        {activePage === 'audio' && <Audio />}
        {activePage === 'editor' && <VideoEditorSettings />}
        {activePage === 'about' && <About />}
      </main>
    </div>
  )
}
