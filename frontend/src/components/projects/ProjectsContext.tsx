import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '@/api'
import type { Project } from '@/types'

interface ProjectsValue {
  projects: Project[]
  loading: boolean
  creating: boolean
  error: string
  refresh: () => Promise<void>
  createBlank: () => Promise<void>
}

const ProjectsContext = createContext<ProjectsValue | null>(null)

export function ProjectsProvider({ children }: { children: React.ReactNode }) {
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')
  const creatingRef = useRef(false)
  const navigate = useNavigate()

  const refresh = useCallback(async () => {
    try {
      setProjects(await api.listProjects())
      setError('')
    } catch (error: any) {
      setError(error?.message || '项目加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const createBlank = useCallback(async () => {
    if (creatingRef.current) return
    creatingRef.current = true
    setCreating(true)
    setError('')
    try {
      const project = await api.createProject('未命名项目')
      navigate(`/project/${project.id}`)
    } catch (error: any) {
      setError(error?.message || '项目创建失败')
      creatingRef.current = false
      setCreating(false)
    }
  }, [navigate])

  return <ProjectsContext.Provider value={{ projects, loading, creating, error, refresh, createBlank }}>{children}</ProjectsContext.Provider>
}

export function useProjects() {
  const value = useContext(ProjectsContext)
  if (!value) throw new Error('useProjects 必须在 ProjectsProvider 中使用')
  return value
}
