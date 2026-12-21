import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AnalysisCommand,
  Comparison,
  IncidentReport,
  PairedTrace,
  Reduction,
  WorkerUpdate,
} from '../simulation/protocol'

export function useAnalysis() {
  const worker = useRef<Worker>(null)
  const [comparison, setComparison] = useState<Comparison>()
  const [pairedTrace, setPairedTrace] = useState<PairedTrace>()
  const [incidentReport, setIncidentReport] = useState<IncidentReport>()
  const [minimized, setMinimized] = useState<Reduction>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const terminate = useCallback(() => {
    worker.current?.terminate()
    worker.current = null
  }, [])
  useEffect(() => terminate, [terminate])

  const cancel = useCallback(() => {
    terminate()
    setBusy(false)
    setError('')
  }, [terminate])

  const clearComparison = useCallback(() => {
    setComparison(undefined)
    setPairedTrace(undefined)
  }, [])

  const clearResults = useCallback(() => {
    cancel()
    clearComparison()
    setIncidentReport(undefined)
    setMinimized(undefined)
  }, [cancel, clearComparison])

  const run = (command: AnalysisCommand) => {
    terminate()
    if (command.type === 'compare') clearComparison()
    if (command.type === 'compare-request') setPairedTrace(undefined)
    if (command.type === 'incident-report') setIncidentReport(undefined)
    if (command.type === 'minimize') setMinimized(undefined)
    setBusy(true)
    setError('')

    const instance = new Worker(new URL('../simulation/simulation.worker.ts', import.meta.url), {
      type: 'module',
    })
    worker.current = instance
    const done = () => {
      terminate()
      setBusy(false)
    }
    instance.onmessage = ({ data }: MessageEvent<WorkerUpdate>) => {
      if (worker.current !== instance) return
      switch (data.type) {
        case 'comparison':
          setComparison(data)
          break
        case 'compared-request':
          setPairedTrace(data.result)
          break
        case 'incident-reported':
          setIncidentReport(data.report)
          break
        case 'minimized':
          setMinimized(data)
          break
        case 'error':
          setError(data.message)
          break
        default:
          return
      }
      done()
    }
    instance.onerror = () => {
      if (worker.current !== instance) return
      setError('The analysis worker failed. Try the run again.')
      done()
    }
    instance.postMessage(command)
  }

  return {
    comparison,
    pairedTrace,
    incidentReport,
    minimized,
    busy,
    error,
    setError,
    run,
    cancel,
    clearResults,
    clearComparison,
    clearReduction: setMinimized,
  }
}
