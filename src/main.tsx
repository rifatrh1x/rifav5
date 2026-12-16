import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import { AuthProvider } from './context/AuthContext'
import './index.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, gcTime: 10 * 60_000, retry: 1, refetchOnWindowFocus: false },
  },
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
)

// Service worker: register manually so a new deploy takes over promptly.
// When the new worker claims the page, reload once to pick up the new
// shell/chunks instead of running the precached previous version
// (stale-shell blank pages after deploys, 2026-12-14).
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).then((reg) => {
      window.setInterval(() => { void reg.update().catch(() => undefined) }, 60 * 60 * 1000)
    }).catch(() => undefined)
    let refreshing = false
    // Clear the one-shot guard once this shell has settled, so a LATER
    // deploy in the same session can reload too (it was never cleared,
    // so only the first deploy per session ever took over).
    window.setTimeout(() => sessionStorage.removeItem('rifav_sw_reload'), 15_000)
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing || sessionStorage.getItem('rifav_sw_reload')) return
      refreshing = true
      sessionStorage.setItem('rifav_sw_reload', '1')
      window.location.reload()
    })
  })
}
