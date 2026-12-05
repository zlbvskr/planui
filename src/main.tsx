import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { AuthProvider } from './auth/AuthProvider'
import { initAppServiceWorker } from './pwa/sw'
import { installNativeZoomGuards } from './pwa/native-shell'
import { installPressFeedback } from './ds/press'
import { syncDocumentLocale } from './i18n'
import './styles.css'
import './ds/ds.css'

syncDocumentLocale()
initAppServiceWorker()
installNativeZoomGuards()
installPressFeedback()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </StrictMode>,
)
