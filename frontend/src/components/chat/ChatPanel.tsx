import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Globe, Loader2, MessageSquareText, Pencil, RefreshCw, Sparkles } from 'lucide-react'
import { api } from '@/api'
import { defaultImageSettings, useStore } from '@/store'
import type { Message } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import Composer from './Composer'
import ConversationAssetThumbnail from './ConversationAssetThumbnail'

export function ProcessLine({ msg, projectId }: { msg: Message; projectId?: string }) {
  const currentProjectId = useStore((state) => state.project?.id)
  const resolvedProjectId = projectId || currentProjectId || ''
  const c = msg.content
  const [open, setOpen] = useState(Boolean(msg._live && c.summary))
  useEffect(() => {
    if (c.pkind === 'thinking' && c.summary && msg._live) setOpen(true)
  }, [msg.id, msg._live, c.pkind, c.summary])
  if (c.pkind === 'thinking') {
    return (
      <div className="text-xs">
        <button
          className="flex cursor-pointer items-center gap-2 text-muted-foreground hover:text-foreground disabled:cursor-default"
          disabled={!c.summary}
          onClick={() => setOpen((value) => !value)}
          aria-expanded={c.summary ? open : undefined}
        >
          {c.status === 'running' ? <Loader2 className="size-3 animate-spin text-primary" /> : <Sparkles className="size-3 text-dim" />}
          {c.status === 'running' ? '思考中…' : '思考完成'}
          {c.summary && (open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />)}
        </button>
        {open && c.summary && <p className="ml-5 mt-2 whitespace-pre-wrap border-l border-border pl-3 text-xs leading-5 text-muted-foreground">{c.summary}</p>}
      </div>
    )
  }
  if (c.pkind === 'search') {
    return (
      <div className="text-xs">
        <button
          className="flex cursor-pointer items-center gap-2 text-muted-foreground hover:text-foreground disabled:cursor-default"
          onClick={() => c.status === 'done' && setOpen(!open)}
          disabled={c.status !== 'done'}
        >
          {c.status === 'running' ? <Loader2 className="size-3 animate-spin text-primary" /> : <Globe className="size-3 text-primary" />}
          {c.status === 'running' ? '正在联网搜索' : c.text}
          {c.status === 'done' && (open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />)}
        </button>
        {open && (
          <div className="ml-5 mt-1.5 space-y-1">
            {(c.sources || []).map((s, i) => (
              <a key={i} href={s.url} target="_blank" rel="noreferrer" className="block truncate text-primary/80 hover:text-primary">
                {s.title || s.url} <span className="text-dim">· {s.site}</span>
              </a>
            ))}
          </div>
        )}
      </div>
    )
  }
  // generate
  return (
    <div className="text-xs text-muted-foreground">
      <div className="flex items-center gap-2">
        {c.status === 'running' && <Loader2 className="size-3 animate-spin text-primary" />}
        {c.text || '正在生成图片'}
      </div>
      <div className="mt-1.5 flex gap-1.5">
        {c.status === 'running' &&
          (c.item_ids || []).map((id) => <div key={id} className="size-12 animate-pulse rounded bg-panel2" />)}
        {c.status !== 'running' && resolvedProjectId &&
          (c.asset_ids || []).map((id) => <ConversationAssetThumbnail key={id} projectId={resolvedProjectId} assetId={id} name="Agent 生成图片" />)}
      </div>
    </div>
  )
}

function QuestionCard({ msg, projectId }: { msg: Message; projectId: string }) {
  const toast = useStore((s) => s.toast)
  const questions = msg.content.questions || []
  const [page, setPage] = useState(0)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [custom, setCustom] = useState('')
  const [busy, setBusy] = useState(false)
  const answered = msg.content.status === 'answered'
  const q = questions[page]
  if (!q) return null

  const submit = async (skipped: boolean) => {
    setBusy(true)
    try {
      const list = questions.map((qu) => ({ question: qu.question, answer: answers[qu.question] || '' }))
      await api.answerQuestions(projectId, msg.id, list, skipped)
    } catch (e: any) {
      toast(e.message)
    } finally {
      setBusy(false)
    }
  }

  const allAnswered = questions.every((qu) => (answers[qu.question] || '').trim())

  return (
    <div className="rounded-lg border border-border bg-panel2 p-3">
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="font-medium text-foreground">{answered ? '已回答' : '需要确认一下'}</span>
        <span className="text-dim">
          {page + 1}/{questions.length}
        </span>
      </div>
      {answered ? (
        <div className="space-y-1.5 text-xs text-muted-foreground">
          {(msg.content.answers || []).map((a, i) => (
            <p key={i}>
              {a.question}：<span className="text-foreground">{a.answer || '你来定'}</span>
            </p>
          ))}
          {msg.content.skipped && <p className="text-dim">已跳过，由 Agent 决定</p>}
        </div>
      ) : (
        <>
          <p className="mb-2 text-sm">{q.question}</p>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {q.options.map((opt) => (
              <button
                key={opt}
                className={`cursor-pointer rounded-full border px-3 py-1 text-xs ${
                  answers[q.question] === opt ? 'border-[#4A6140] bg-[#2A3726] text-primary' : 'border-border bg-card text-muted-foreground'
                }`}
                onClick={() => setAnswers({ ...answers, [q.question]: opt })}
              >
                {opt}
              </button>
            ))}
          </div>
          <Input
            placeholder="自己填…"
            value={answers[q.question] !== undefined && !q.options.includes(answers[q.question]) ? answers[q.question] : custom}
            onChange={(e) => {
              setCustom(e.target.value)
              setAnswers({ ...answers, [q.question]: e.target.value })
            }}
          />
          <div className="mt-3 flex items-center justify-between">
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => submit(true)}>
              跳过
            </Button>
            <div className="flex gap-1.5">
              {page > 0 && (
                <Button variant="secondary" size="sm" onClick={() => setPage(page - 1)}>
                  上一题
                </Button>
              )}
              {page < questions.length - 1 ? (
                <Button variant="secondary" size="sm" onClick={() => setPage(page + 1)}>
                  下一题
                </Button>
              ) : (
                <Button size="sm" disabled={!allAnswered || busy} onClick={() => submit(false)}>
                  提交
                </Button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function SampleCard({ msg, projectId }: { msg: Message; projectId: string }) {
  const toast = useStore((s) => s.toast)
  const accepted = msg.content.status === 'accepted'
  return (
    <div className="rounded-lg border border-border bg-panel2 p-3">
      <p className="mb-2 text-sm">信息还不够明确，先按这些假设出一版示例？</p>
      <ul className="mb-3 list-inside list-disc space-y-1 text-xs text-muted-foreground">
        {(msg.content.assumptions || []).map((a, i) => (
          <li key={i}>{a}</li>
        ))}
      </ul>
      <Button size="sm" disabled={accepted} onClick={() => api.acceptSample(projectId, msg.id).catch((e) => toast(e.message))}>
        <Sparkles /> {accepted ? '已确认出示例' : '出示例'}
      </Button>
      <span className="ml-2 text-xs text-dim">也可以继续补充信息</span>
    </div>
  )
}

function RejectionCard({ msg }: { msg: Message }) {
  const setDraft = useStore((s) => s.setDraft)
  const activePageId = useStore((s) => s.activePageId)
  const toast = useStore((s) => s.toast)
  const settings = useStore((s) => s.project?.image_settings || defaultImageSettings(s.capabilities))
  return (
    <div className="rounded-lg border border-[#6A3944] bg-[#352328] p-3">
      <p className="mb-2 text-sm text-[#FFB1B1]">{msg.content.text}</p>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => {
          if (!msg.content.prompt) return
          setDraft({
            x: 0,
            y: 0,
            width: 1024,
            height: 1024,
            page_id: activePageId || undefined,
            ...settings,
            prompt: msg.content.prompt,
            ratio: 'auto',
            size: 'auto',
            quality: 'auto',
            n: 1,
            reference_asset_ids: [],
          })
          toast('提示词已填回出图面板，请在画布上调整', 'success')
        }}
      >
        <Pencil /> 编辑提示词
      </Button>
    </div>
  )
}

function ErrorMessage({ msg, projectId }: { msg: Message; projectId: string }) {
  const messages = useStore((s) => s.messages)
  const activePageId = useStore((s) => s.activePageId)
  const toast = useStore((s) => s.toast)
  const lastUser = [...messages].reverse().find((m) => m.role === 'user' && m.kind === 'text')
  return (
    <div className="flex items-center gap-2 rounded-lg border border-[#6A3944] bg-[#352328] p-3 text-xs text-[#FFB1B1]">
      <span className="flex-1">{msg.content.text}</span>
      {lastUser && (
        <Button variant="secondary" size="sm" onClick={() => api.retryAgent(projectId, activePageId || undefined).catch((e) => toast(e.message))}>
          <RefreshCw /> 重试
        </Button>
      )}
    </div>
  )
}

function MessageRow({ msg, projectId }: { msg: Message; projectId: string }) {
  const references = useStore((s) => s.references)
  if (msg.kind === 'process') return <ProcessLine msg={msg} projectId={projectId} />
  if (msg.kind === 'questions') return <QuestionCard msg={msg} projectId={projectId} />
  if (msg.kind === 'sample') return <SampleCard msg={msg} projectId={projectId} />
  if (msg.kind === 'rejection') return <RejectionCard msg={msg} />
  if (msg.kind === 'error') return <ErrorMessage msg={msg} projectId={projectId} />
  if (msg.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[90%] rounded-lg rounded-br-sm bg-[#2B3826] px-3 py-2 text-sm">
          {msg.content.annotation && (
            <div className="mb-1.5 flex items-center gap-1.5 rounded bg-black/15 p-1 text-xs">
              <img src={`/api/assets/${msg.content.annotation.source_asset_id}/file`} alt="标注原图" className="size-9 rounded object-cover" />
              <MessageSquareText className="size-3.5 text-primary" />图片标注·{msg.content.annotation.comment_count} 条说明
            </div>
          )}
          {(msg.content.refs || []).length > 0 && (
            <div className="mb-1.5 flex flex-wrap gap-1">
              {(msg.content.refs || []).map((id) => {
                const reference = references.find((ref) => ref.asset_id === id)
                return (
                  <span key={id} title={reference?.note || reference?.name}>
                    <ConversationAssetThumbnail projectId={projectId} assetId={id} name={reference?.name || '用户参考图片'} />
                  </span>
                )
              })}
            </div>
          )}
          <p className="whitespace-pre-wrap">{msg.content.text}</p>
        </div>
      </div>
    )
  }
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-dim">mylovart Agent</p>
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">{msg.content.text}</p>
    </div>
  )
}

export default function ChatPanel({ projectId }: { projectId: string }) {
  const messages = useStore((s) => s.messages)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages.length, messages[messages.length - 1]?.content])

  return (
    <>
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {messages.length === 0 ? (
          <div className="mt-10 space-y-4">
            <div className="flex items-center gap-2 text-primary">
              <Sparkles className="size-4" />
              <span className="text-sm font-medium">从一句需求开始</span>
            </div>
            {['帮我设计一张咖啡店开业海报', '画一只橘猫，水彩风格，直接出图', '先搜一下苏州博物馆，再画一张明信片'].map((t) => (
              <p key={t} className="rounded-lg border border-border bg-panel2 px-3 py-2 text-xs text-muted-foreground">
                {t}
              </p>
            ))}
            <p className="text-xs text-dim">选中画布上的图片后，可以直接说「把背景换成夜晚」。需求不清楚时我会先问你，一次最多 3 个问题。</p>
          </div>
        ) : (
          messages.map((m) => <MessageRow key={m.id} msg={m} projectId={projectId} />)
        )}
        <div ref={bottomRef} />
      </div>
      <Composer projectId={projectId} />
    </>
  )
}
