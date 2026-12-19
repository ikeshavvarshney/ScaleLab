import Dexie, { type EntityTable } from 'dexie'
import { create } from 'zustand'
import type { Scenario } from '@scalelab/schema'
import { example } from '../../../scenarios/catalog'

export interface SavedProject {
  id: string
  name: string
  scenario: Scenario
  updated: number
}

const database = new Dexie('scalelab') as Dexie & { projects: EntityTable<SavedProject, 'id'> }
database.version(1).stores({ projects: 'id, updated' })
const draftId = 'current-draft'

export const projects = {
  load: () => database.projects.get(draftId),
  list: async () =>
    (await database.projects.orderBy('updated').reverse().toArray()).filter(
      (project) => project.id !== draftId,
    ),
  save: (scenario: Scenario, id = draftId) =>
    database.projects.put({ id, name: scenario.name, scenario, updated: Date.now() }),
  remove: (id: string) => database.projects.delete(id),
}

interface Editor {
  scenario: Scenario
  past: Scenario[]
  future: Scenario[]
  edit: (update: (scenario: Scenario) => Scenario) => void
  undo: () => void
  redo: () => void
  open: (scenario: Scenario) => void
}

export const useEditor = create<Editor>((set) => ({
  scenario: example(),
  past: [],
  future: [],
  edit: (update) =>
    set(({ scenario, past }) => {
      const next = update(scenario)
      if (next === scenario) return {}
      return { scenario: next, past: [...past.slice(-39), scenario], future: [] }
    }),
  undo: () =>
    set(({ scenario, past, future }) =>
      past.length
        ? { scenario: past[past.length - 1], past: past.slice(0, -1), future: [scenario, ...future] }
        : {},
    ),
  redo: () =>
    set(({ scenario, past, future }) =>
      future.length ? { scenario: future[0], past: [...past, scenario], future: future.slice(1) } : {},
    ),
  open: (scenario) => set({ scenario, past: [], future: [] }),
}))
