import { useEffect, useState, type RefObject } from 'react'
import { parseScenario, type Scenario } from '@scalelab/schema'
import { projects } from './store'

export function useDraft(
  storage: RefObject<boolean | null>,
  validated: Scenario | undefined,
  restore: (scenario: Scenario) => void,
  notify: (message: string) => void,
) {
  const [available, setAvailable] = useState<boolean | null>(null)
  const [savedDraft, setSavedDraft] = useState<Scenario>()

  useEffect(() => {
    if (storage.current !== null) {
      setAvailable(storage.current)
      return
    }
    let active = true
    async function load() {
      try {
        const project = await projects.load()
        if (!active) return
        if (project) {
          try {
            restore(parseScenario(project.scenario))
          } catch {
            notify('The saved draft is invalid. The built-in example is available.')
          }
        }
        storage.current = true
        setAvailable(true)
      } catch {
        if (!active) return
        storage.current = false
        setAvailable(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [notify, restore, storage])

  useEffect(() => {
    if (!available || !validated) return
    let current = true
    const timer = setTimeout(() => {
      projects
        .save(validated)
        .then(() => {
          if (current) setSavedDraft(validated)
        })
        .catch(() => {
          if (!current) return
          storage.current = false
          setAvailable(false)
        })
    }, 350)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [available, storage, validated])

  if (available === null) return 'Loading draft'
  if (!available) return 'Local storage unavailable'
  if (!validated) return 'Draft has validation errors'
  // Only the exact revision acknowledged by IndexedDB can be shown as saved.
  return savedDraft === validated ? 'Saved locally' : 'Saving draft'
}
