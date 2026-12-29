import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router'
import { setStorageAdapter, setApiBaseUrl, setLanguageResolver } from '@famlin/api-client'
import { webLocalStorageAdapter } from './storageAdapter'
import App from './App'
import i18n from './i18n'
// Self-hosted Nunito (issue #132): bundled by Vite from @fontsource rather
// than loaded from Google Fonts, so no member's browser contacts a third
// party and air-gapped deployments render the right font.
import '@fontsource/nunito/400.css'
import '@fontsource/nunito/600.css'
import '@fontsource/nunito/700.css'
import '@fontsource/nunito/800.css'
import '@fontsource/nunito/900.css'
import './shared-ui.css'
import './index.css'
import './themes'
import { captureImmichSsoReturn } from './utils/immichSsoReturn'

// Before anything reads or stores the address.
captureImmichSsoReturn()
setStorageAdapter(webLocalStorageAdapter)
// Same-origin — the Vite dev server proxies /api to the backend (see
// vite.config.ts); a production build is served behind the same reverse
// proxy as the backend, so this holds there too.
setApiBaseUrl(window.location.origin)
// Backend error messages follow the UI language, not the browser's own
// Accept-Language (which ignores the in-app language picker).
setLanguageResolver(() => i18n.resolvedLanguage ?? i18n.language)

const queryClient = new QueryClient()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>
)
