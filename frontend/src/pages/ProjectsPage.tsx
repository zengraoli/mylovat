import ProjectCard, { NewProjectCard } from '@/components/projects/ProjectCard'
import { useProjects } from '@/components/projects/ProjectsContext'
import { Button } from '@/components/ui/button'

export default function ProjectsPage() {
  const { projects, loading, error, refresh } = useProjects()
  return (
    <div className="mx-auto w-full max-w-[1600px] px-5 py-7 sm:px-8 lg:px-12">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">项目</h1>
          <p className="mt-1 text-sm text-muted-foreground">打开、重命名或删除你的设计项目。</p>
        </div>
        <span className="text-xs text-dim">最近更新</span>
      </header>
      {error && <div className="mt-5 flex items-center gap-3 text-sm text-destructive"><span>{error}</span><Button variant="ghost" size="sm" onClick={() => void refresh()}>重试</Button></div>}
      <div className="mt-8 grid grid-cols-1 gap-5 pb-10 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        <NewProjectCard />
        {!loading && projects.map((project) => <ProjectCard key={project.id} project={project} />)}
      </div>
    </div>
  )
}
