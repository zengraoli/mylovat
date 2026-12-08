import { useState } from 'react'
import { Outlet } from 'react-router-dom'
import ProjectSidebar from './ProjectSidebar'
import { ProjectsProvider } from './ProjectsContext'

export default function ProjectsLayout() {
  const [collapsed, setCollapsed] = useState(() => window.innerWidth < 768)
  return (
    <ProjectsProvider>
      <div className="flex h-full min-w-0">
        <ProjectSidebar collapsed={collapsed} onToggle={() => setCollapsed((value) => !value)} />
        <main className="min-w-0 flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>
    </ProjectsProvider>
  )
}
