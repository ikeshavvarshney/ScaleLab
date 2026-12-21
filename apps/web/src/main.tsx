import { createRoot } from 'react-dom/client'
import { lazy, Suspense, useEffect, useRef, useSyncExternalStore } from 'react'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import '@xyflow/react/dist/style.css'
import './style.css'
import { Home } from './home/home'
import { readTheme } from './theme'

const Workbench = lazy(() => import('./workbench/app').then(({ App }) => ({ default: App })))
const getHash = () => window.location.hash
function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

function ScaleLab() {
  const hash = useSyncExternalStore(subscribe, getHash)
  const isWorkbench = hash === '#workbench'
  const draftStorage = useRef<boolean>(null)
  useEffect(() => {
    document.title = isWorkbench ? 'ScaleLab — Systems Workbench' : 'ScaleLab — Distributed Systems Simulator'
    if (hash === '#features') document.getElementById('features')?.scrollIntoView()
    else window.scrollTo(0, 0)
  }, [hash, isWorkbench])

  return isWorkbench ? (
    <Suspense
      fallback={
        <p className="workbench-loading" role="status">
          Loading workbench…
        </p>
      }
    >
      <Workbench draftStorage={draftStorage} />
    </Suspense>
  ) : (
    <Home />
  )
}

document.documentElement.dataset.theme = readTheme()
createRoot(document.getElementById('root')!).render(<ScaleLab />)
