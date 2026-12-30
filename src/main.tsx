import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/onest'
import '@fontsource-variable/literata'
import { App } from './App'
import { AuthProvider } from './auth/AuthProvider'
import { installNativeInputGuards } from './pwa/native-shell'
import { installPressFeedback } from './ds/press'
import { syncDocumentLocale } from './i18n'
import './styles.css'
import './ds/ds.css'
import './ds/bento.css'

syncDocumentLocale()
installNativeInputGuards()
installPressFeedback()

async function boot() {
  if (import.meta.env.DEV) {
    const { maybeSeedDevDemo } = await import('./dev/demo-seed')
    await maybeSeedDevDemo()
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <AuthProvider>
        <App />
      </AuthProvider>
    </StrictMode>,
  )
}

void boot()
