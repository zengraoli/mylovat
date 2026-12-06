import { Route, Routes } from 'react-router-dom'
import ProjectsPage from './pages/ProjectsPage'
import CanvasPage from './pages/CanvasPage'
import Toasts from './components/Toasts'

export default function App() {
  return (
    <div className="h-screen w-screen overflow-hidden bg-background text-foreground">
      <Routes>
        <Route path="/" element={<ProjectsPage />} />
        <Route path="/project/:id" element={<CanvasPage />} />
      </Routes>
      <Toasts />
    </div>
  )
}
