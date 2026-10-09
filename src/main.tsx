import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { installViewportSync } from './lib/viewport'
import './index.css'

installViewportSync()

function render() {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

if (import.meta.env.DEV && localStorage.getItem('pm.mock') === '1') {
  void import('./dev/mockProviders').then((m) => m.installMockProviders()).finally(render)
} else {
  render()
}
