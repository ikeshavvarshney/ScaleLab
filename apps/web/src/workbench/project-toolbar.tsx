import { useRef } from 'react'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Braces,
  Check,
  CircleHelp,
  Moon,
  Redo2,
  Sun,
  Undo2,
} from 'lucide-react'
import { importScenario, limits, type Scenario } from '@scalelab/schema'
import { downloadJson, IconButton } from './ui'

export function ProjectToolbar({
  scenario,
  status,
  theme,
  canUndo,
  canRedo,
  undo,
  redo,
  rename,
  openProject,
  editJson,
  toggleTheme,
  openHelp,
  notify,
}: {
  scenario: Scenario
  status: string
  theme: 'dark' | 'light'
  canUndo: boolean
  canRedo: boolean
  undo: () => void
  redo: () => void
  rename: (name: string) => void
  openProject: (scenario: Scenario) => void
  editJson: () => void
  toggleTheme: () => void
  openHelp: () => void
  notify: (message: string) => void
}) {
  const file = useRef<HTMLInputElement>(null)
  const projectFileName = `${
    scenario.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'scenario'
  }.json`
  return (
    <header className="topbar">
      <a className="brand" href="#" aria-label="ScaleLab home">
        <img src="/favicon.svg" width="31" height="31" alt="" />
        <strong>ScaleLab</strong>
      </a>
      <span className="top-divider" />
      <div className="project-title">
        <input
          aria-label="Project name"
          key={scenario.name}
          defaultValue={scenario.name}
          maxLength={96}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
          onBlur={(event) => {
            const name = event.currentTarget.value.trim()
            if (name && name !== scenario.name) rename(name)
            else event.currentTarget.value = scenario.name
          }}
        />
      </div>
      <span className="save-status" title={status}>
        <Check size={13} />
        {status}
      </span>
      <div className="top-actions">
        <IconButton label="Undo" onClick={undo} disabled={!canUndo}>
          <Undo2 size={17} />
        </IconButton>
        <IconButton label="Redo" onClick={redo} disabled={!canRedo}>
          <Redo2 size={17} />
        </IconButton>
        <span className="top-divider" />
        <IconButton label="Import scenario" onClick={() => file.current?.click()}>
          <ArrowUpFromLine size={17} />
        </IconButton>
        <IconButton label="Export scenario" onClick={() => downloadJson(scenario, projectFileName)}>
          <ArrowDownToLine size={17} />
        </IconButton>
        <IconButton label="Scenario JSON" onClick={editJson}>
          <Braces size={17} />
        </IconButton>
        <IconButton
          label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          onClick={toggleTheme}
        >
          {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
        </IconButton>
        <IconButton label="Help" onClick={openHelp}>
          <CircleHelp size={17} />
        </IconButton>
      </div>
      <input
        hidden
        ref={file}
        aria-label="Import scenario file"
        type="file"
        accept=".json,application/json"
        onChange={async (event) => {
          const input = event.currentTarget
          const uploaded = input.files?.[0]
          input.value = ''
          if (!uploaded) return
          try {
            if (uploaded.size > limits.bytes) throw new Error(`Scenario exceeds ${limits.bytes} bytes`)
            openProject(importScenario(await uploaded.text()))
            notify('Scenario imported.')
          } catch (error) {
            notify(error instanceof Error ? error.message : String(error))
          }
        }}
      />
    </header>
  )
}
