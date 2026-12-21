import { useState } from 'react'
import { FolderOpen, Layers3, Plus, Save, ScanLine, Search, X } from 'lucide-react'
import type { ArchitectureNode, Scenario } from '@scalelab/schema'
import { example, exampleNames } from '@scalelab/scenarios'
import { componentDragPrefix, componentDragType, componentLibrary } from './canvas'
import { projects, type SavedProject } from './store'
import { Button, IconButton } from './ui'

type Pane = 'components' | 'examples' | 'projects'
const storageUnavailable = 'Local projects are unavailable. Export a JSON backup.'

export function WorkspaceLibrary({
  scenario,
  validScenario,
  add,
  openProject,
  notify,
}: {
  scenario: Scenario
  validScenario?: Scenario
  add: (type: ArchitectureNode['type']) => void
  openProject: (scenario: Scenario) => void
  notify: (message: string) => void
}) {
  const [pane, setPane] = useState<Pane>('components')
  const [search, setSearch] = useState('')
  const [saved, setSaved] = useState<SavedProject[]>([])

  const refreshProjects = () =>
    projects
      .list()
      .then(setSaved)
      .catch(() => notify(storageUnavailable))

  const saveNamed = async () => {
    if (!validScenario) return
    try {
      await projects.save(validScenario, crypto.randomUUID())
      notify('Project copy saved locally.')
      await refreshProjects()
    } catch {
      notify(storageUnavailable)
    }
  }

  return (
    <aside className="library pane">
      <div className="pane-heading">
        <Layers3 size={15} />
        <h2>Workspace</h2>
      </div>
      <div className="library-tabs" aria-label="Workspace navigation">
        <Button
          className={pane === 'components' ? 'active' : ''}
          onClick={() => setPane('components')}
          aria-pressed={pane === 'components'}
          aria-label="Build components"
        >
          <Layers3 size={14} /> <span>Build</span>
        </Button>
        <Button
          className={pane === 'examples' ? 'active' : ''}
          onClick={() => setPane('examples')}
          aria-pressed={pane === 'examples'}
          aria-label="Examples"
        >
          <ScanLine size={14} /> <span>Examples</span>
        </Button>
        <Button
          className={pane === 'projects' ? 'active' : ''}
          onClick={() => {
            setPane('projects')
            void refreshProjects()
          }}
          aria-pressed={pane === 'projects'}
          aria-label="Saved projects"
        >
          <FolderOpen size={14} /> <span>Saved</span>
        </Button>
      </div>
      {pane === 'components' && (
        <>
          <label className="search">
            <Search size={14} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Find a component"
              aria-label="Find a component"
            />
          </label>
          <h3>Components</h3>
          <div className="component-list">
            {(Object.entries(componentLibrary) as [ArchitectureNode['type'], typeof componentLibrary.app][])
              .filter(([, item]) => item.label.toLowerCase().includes(search.toLowerCase().trim()))
              .map(([type, item]) => (
                <button
                  type="button"
                  key={type}
                  draggable
                  onClick={() => add(type)}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(componentDragType, type)
                    // WebKit on Windows exposes only standard MIME types on the drop target.
                    event.dataTransfer.setData('text/plain', `${componentDragPrefix}${type}`)
                    event.dataTransfer.effectAllowed = 'copy'
                  }}
                >
                  <span className={`component-icon ${item.color}`}>
                    <item.icon size={15} />
                  </span>
                  <span>{item.label}</span>
                  <Plus size={13} className="add-icon" />
                </button>
              ))}
          </div>
          <h3>Examples</h3>
          <div className="example-list">
            {exampleNames.slice(0, 3).map((name, index) => (
              <button
                type="button"
                key={name}
                className={scenario.name === name ? 'active' : ''}
                onClick={() => openProject(example(index))}
              >
                <FolderOpen size={14} />
                {name}
              </button>
            ))}
          </div>
          <Button className="all-examples" onClick={() => setPane('examples')}>
            All examples
          </Button>
        </>
      )}
      {pane === 'examples' && (
        <>
          <h3>Built-in examples</h3>
          <div className="example-list">
            {exampleNames.map((name, index) => (
              <button
                key={name}
                type="button"
                className={scenario.name === name ? 'active' : ''}
                onClick={() => openProject(example(index))}
              >
                <FolderOpen size={14} />
                {name}
              </button>
            ))}
          </div>
          {(scenario.description || Boolean(scenario.experiments?.length)) && (
            <section className="scenario-guide" aria-labelledby="scenario-guide-title">
              <h3 id="scenario-guide-title">Scenario guide</h3>
              {scenario.description && <p>{scenario.description}</p>}
              {Boolean(scenario.experiments?.length) && (
                <ol>
                  {scenario.experiments?.map((experiment, index) => (
                    <li key={index}>{experiment}</li>
                  ))}
                </ol>
              )}
            </section>
          )}
        </>
      )}
      {pane === 'projects' && (
        <>
          <h3>Saved projects</h3>
          <Button className="save-project" onClick={() => void saveNamed()} disabled={!validScenario}>
            <Save size={14} />
            Save project copy
          </Button>
          <div className="project-list">
            {saved.map((project) => (
              <div key={project.id}>
                <button type="button" onClick={() => openProject(project.scenario)}>
                  <FolderOpen size={14} />
                  {project.name}
                </button>
                <IconButton
                  label={`Delete ${project.name}`}
                  onClick={() => {
                    void projects
                      .remove(project.id)
                      .then(refreshProjects)
                      .catch(() => notify('Unable to delete this project.'))
                  }}
                >
                  <X size={13} />
                </IconButton>
              </div>
            ))}
          </div>
          {!saved.length && (
            <p className="library-copy">Save a copy to keep an experiment alongside your current draft.</p>
          )}
        </>
      )}
      <div className="library-foot">
        <span className="status-dot healthy" />
        Local workspace
      </div>
    </aside>
  )
}
