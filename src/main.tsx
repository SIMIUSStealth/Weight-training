import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/bricolage-grotesque'
import App from './App'
import { whenIdle } from './store/useStore'
import { ErrorBoundary } from './ui/ErrorBoundary'
import './index.css'

// A new deploy installs in the background on launch and takes over this page
// (autoUpdate), but the page itself is still the old build until it reloads —
// so reload once when that happens. Not on the very first install, when there
// was no previous version to replace. If you are in the middle of something it
// waits until you're done; the next launch is the new build either way.
if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
  let reloaded = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded) return
    reloaded = true
    whenIdle(() => window.location.reload())
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
