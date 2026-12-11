import { createRoot } from 'react-dom/client'
import '@fontsource-variable/overpass'
import '@fontsource/overpass-mono'
import '@fontsource/cascadia-mono'
import './index.css'
import { App } from './App.tsx'
import { applyFont, applyTheme, savedFont, savedTheme } from './ui.tsx'

applyTheme(savedTheme())
applyFont(savedFont())
createRoot(document.getElementById('root')!).render(<App />)
