import { useEffect, useState } from 'react'
import { getVersion } from '@tauri-apps/api/app'
import { open as openUrl } from '@tauri-apps/plugin-shell'
import { MaterialSymbol } from '../ui/MaterialSymbol'
import { explainErrorShort } from '../../utils/errors'

const REPO_URL = 'https://github.com/mahlamusa/screen-recorder'

export function About() {
  const [version, setVersion] = useState(null)
  const [linkError, setLinkError] = useState(null)

  useEffect(() => {
    getVersion().then(setVersion).catch(() => setVersion('unknown'))
  }, [])

  const openLink = async (url) => {
    setLinkError(null)
    try {
      await openUrl(url)
    } catch (err) {
      setLinkError(`Couldn't open ${url} in your browser: ${explainErrorShort(err)} You can copy the address and open it manually.`)
    }
  }

  const contributors = [
    { name: 'Lindeni Mahlalela', role: 'Lead Developer', avatar: 'LM' },
  ]

  const links = [
    {
      title: 'Documentation',
      description: 'Learn how to use Linux Capture with detailed guides and tutorials.',
      icon: 'description',
      url: `${REPO_URL}#readme`,
    },
    {
      title: 'GitHub Repository',
      description: 'View source code, report issues, and contribute to the project.',
      icon: 'code',
      url: REPO_URL,
    },
    {
      title: 'Release Notes',
      description: 'See what\'s new in this version and previous updates.',
      icon: 'new_releases',
      url: `${REPO_URL}/releases`,
    },
    {
      title: 'Report a Bug',
      description: 'Found an issue? Let us know so we can fix it.',
      icon: 'bug_report',
      url: `${REPO_URL}/issues/new`,
    },
  ]

  return (
    <div className="p-8 max-w-4xl mx-auto">
      <div className="mb-10">
        <h2 className="text-4xl font-black text-slate-900 dark:text-slate-100 tracking-tight">About</h2>
        <p className="text-slate-500 dark:text-slate-400 mt-2">Information about Linux Capture and its creators.</p>
      </div>

      <div className="space-y-10">
        {/* App Info */}
        <section className="flex flex-col items-center text-center py-10">
          <div className="size-24 bg-primary rounded-2xl flex items-center justify-center text-white shadow-2xl shadow-primary/30 mb-6">
            <MaterialSymbol icon="videocam" className="text-5xl" />
          </div>
          <h3 className="text-3xl font-black text-slate-900 dark:text-slate-100 tracking-tight">Linux Capture</h3>
          <p className="text-slate-500 dark:text-slate-400 mt-2">Professional Screen Recording for Linux</p>

          <div className="mt-6 flex items-center gap-6">
            <div className="text-center">
              <div className="text-2xl font-bold text-accent">{version ? `v${version}` : '…'}</div>
              <div className="text-xs text-slate-500 uppercase tracking-widest mt-1">Version</div>
            </div>
          </div>

          <button
            onClick={() => openLink(`${REPO_URL}/releases/latest`)}
            title="Opens the latest release page in your browser"
            className="mt-6 flex items-center gap-2 px-5 py-2.5 bg-primary text-white rounded-lg font-medium text-sm hover:opacity-90 transition-opacity"
          >
            <MaterialSymbol icon="system_update_alt" className="text-lg" />
            Check for Updates
          </button>
          {linkError && <p className="mt-3 text-sm text-red-500 max-w-md">{linkError}</p>}
        </section>

        <hr className="border-slate-200 dark:border-slate-800" />

         {/* Contributors */}
        <section className="flex flex-col space-y-6 items-center text-center">
          <h3 className="text-xl font-bold tracking-tight">Contributors</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {contributors.map((contributor) => (
              <div
                key={contributor.name}
                className="p-5 rounded-xl bg-slate-200/50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 text-center"
              >
                <div className="size-16 mx-auto rounded-full bg-primary flex items-center justify-center text-white font-bold text-xl mb-3">
                  {contributor.avatar}
                </div>
                <h4 className="font-semibold">{contributor.name}</h4>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">{contributor.role}</p>
              </div>
            ))}
          </div>
        </section>

        <hr className="border-slate-200 dark:border-slate-800" />

        {/* Links */}
        <section className="space-y-6">
          <h3 className="text-xl font-bold tracking-tight">Resources</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {links.map((link) => (
              <a
                key={link.title}
                href={link.url}
                onClick={(e) => { e.preventDefault(); openLink(link.url) }}
                title={link.url}
                className="group p-5 rounded-xl bg-slate-200/50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 hover:border-accent/50 hover:bg-primary/5 transition-all"
              >
                <div className="flex items-start gap-4">
                  <div className="size-10 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
                    <MaterialSymbol icon={link.icon} className="text-accent" />
                  </div>
                  <div className="flex-1">
                    <h4 className="font-semibold group-hover:text-accent transition-colors">{link.title}</h4>
                    <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">{link.description}</p>
                  </div>
                  <MaterialSymbol icon="arrow_outward" className="text-slate-400 group-hover:text-accent transition-colors" />
                </div>
              </a>
            ))}
          </div>
        </section>

        <hr className="border-slate-200 dark:border-slate-800" />

       

        {/* License */}
        <section className="p-5 rounded-xl bg-slate-200/50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
          <div className="flex items-start gap-4">
            <MaterialSymbol icon="description" className="text-slate-400 text-2xl" />
            <div>
              <h4 className="font-semibold">License</h4>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                ScreenCapture (formerly Linux Capture) is released under the GNU General Public License v3.0. You are free to use, modify, and distribute this software under the terms of the license.
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}
