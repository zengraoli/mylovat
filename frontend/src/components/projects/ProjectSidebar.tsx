import { Folder, Home, ImagePlus, PanelLeftClose, PanelLeftOpen, Plus } from 'lucide-react'
import { Link, NavLink } from 'react-router-dom'
import Logo from '@/components/Logo'
import { useProjects } from './ProjectsContext'
import SettingsDialog from './SettingsDialog'

export default function ProjectSidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const { projects, creating, createBlank } = useProjects()
  const recent = projects.slice(0, 5)
  const navClass = ({ isActive }: { isActive: boolean }) => `flex h-10 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm ${isActive ? 'bg-accent text-primary' : 'text-muted-foreground hover:bg-panel2 hover:text-foreground'}`

  return (
    <aside className={`${collapsed ? 'w-16' : 'w-56'} flex h-full shrink-0 flex-col border-r border-border bg-panel transition-[width] duration-150`}>
      <div className={`flex h-16 items-center ${collapsed ? 'justify-center' : 'justify-between px-4'}`}>
        <Link to="/" aria-label="mylovart 首页" title="首页" className="min-w-0">
          {collapsed ? <div className="flex size-7 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">m</div> : <Logo size={28} />}
        </Link>
        {!collapsed && <button aria-label="收起导航" title="收起导航" onClick={onToggle} className="cursor-pointer rounded p-1 text-dim hover:bg-card hover:text-foreground"><PanelLeftClose className="size-3.5" /></button>}
      </div>
      <div className="px-3">
        <button
          onClick={() => void createBlank()}
          disabled={creating}
          title="新建项目"
          className={`flex h-11 w-full cursor-pointer items-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground hover:brightness-105 disabled:opacity-50 ${collapsed ? 'justify-center' : 'gap-2 px-3'}`}
        >
          <Plus className="size-4" />{!collapsed && (creating ? '创建中…' : '新建项目')}
        </button>
        {collapsed && <button aria-label="展开导航" title="展开导航" onClick={onToggle} className="mt-2 flex w-full cursor-pointer justify-center rounded p-1 text-dim hover:bg-card hover:text-foreground"><PanelLeftOpen className="size-3.5" /></button>}
      </div>
      <nav className="mt-5 space-y-1 px-3" aria-label="项目导航">
        <NavLink to="/" end className={navClass} title="首页"><Home className="size-4 shrink-0" />{!collapsed && '首页'}</NavLink>
        <NavLink to="/projects" className={navClass} title="项目"><Folder className="size-4 shrink-0" />{!collapsed && '项目'}</NavLink>
      </nav>
      {!collapsed && (
        <div className="mt-8 min-h-0 flex-1 overflow-y-auto px-3">
          <p className="mb-2 px-2 text-[11px] text-dim">最近项目</p>
          {recent.map((project) => (
            <Link key={project.id} to={`/project/${project.id}`} title={project.name} className="group flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 text-xs text-muted-foreground hover:bg-panel2 hover:text-foreground">
              <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded bg-panel2">
                {project.thumbnail_url ? <img src={project.thumbnail_url} alt="" className="size-full object-cover" /> : <ImagePlus className="size-3.5 text-dim" />}
              </span>
              <span className="truncate">{project.name}</span>
            </Link>
          ))}
        </div>
      )}
      <div className={`mt-auto border-t border-border py-3 ${collapsed ? 'px-2 text-center' : 'px-3'}`}>
        <SettingsDialog collapsed={collapsed} />
        <p className={`mt-2 text-[11px] text-dim ${collapsed ? 'text-center' : 'px-3'}`}>{collapsed ? 'v0.6' : '本地工作区 · v0.6'}</p>
      </div>
    </aside>
  )
}
