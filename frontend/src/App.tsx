import { useEffect } from 'react'
import { Route, Routes } from 'react-router-dom'
import ProjectsPage from './pages/ProjectsPage'
import HomePage from './pages/HomePage'
import CanvasPage from './pages/CanvasPage'
import ProjectsLayout from './components/projects/ProjectsLayout'
import Toasts from './components/Toasts'
import { applyUiFontSize, readUiFontSize } from './lib/uiFont'

export default function App() {
  useEffect(() => { applyUiFontSize(readUiFontSize()) }, [])
  return (
    <div className="h-screen w-screen overflow-hidden bg-background text-foreground">
      <Routes>
        <Route element={<ProjectsLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/projects" element={<ProjectsPage />} />
        </Route>
        <Route path="/project/:id" element={<CanvasPage />} />
      </Routes>
      <Toasts />
    </div>
  )
}
