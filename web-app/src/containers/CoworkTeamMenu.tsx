import { useEffect, useState } from 'react'
import { IconUsers } from '@tabler/icons-react'
import { getLoadedModels } from '@janhq/tauri-plugin-llamacpp-api'
import type { modelInfo } from '@janhq/core'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useServiceHub } from '@/hooks/useServiceHub'
import type { SystemUsage } from '@/hooks/useHardware'
import { useTranslation } from '@/i18n'
import {
  coworkTeamModels,
  emptyCoworkTeam,
  estimateCoworkTeamWeights,
  planCoworkTeam,
  type CoworkTeam,
  type CoworkTeamMember,
} from '@/lib/coworkTeam'
import { getModelDisplayName } from '@/lib/utils'

type Props = {
  lead?: ThreadModel
  team?: CoworkTeam
  onChange: (team: CoworkTeam) => void
  onOpenWorkspace?: () => void
  running?: boolean
}

export function CoworkTeamMenu({ lead, team, onChange, onOpenWorkspace, running }: Props) {
  const { t } = useTranslation()
  const provider = useModelProvider((state) => state.providers.find((entry) => entry.provider === 'llamacpp'))
  const hub = useServiceHub()
  const [open, setOpen] = useState(false)
  const openBesideComposer = useMediaQuery('(min-width: 760px)')
  const [usage, setUsage] = useState<SystemUsage | null>(null)
  const [models, setModels] = useState<modelInfo[]>([])
  const [loaded, setLoaded] = useState<string[] | null>(null)
  const config = team ?? emptyCoworkTeam()
  const plan = planCoworkTeam(config, lead?.id ?? '', provider)
  const eligible = coworkTeamModels(provider)
  const usableLead = lead?.provider === 'llamacpp' && eligible.some((model) => model.id === lead.id)
  const extraBytes = usableLead && loaded ? estimateCoworkTeamWeights(plan.modelIds, models, loaded) : null
  const ram = usage?.total_memory ?? 0
  const used = Math.max(0, usage?.used_memory ?? 0)
  const estimate = extraBytes === null ? null : used + extraBytes / 1024 ** 2
  const fmt = (mib: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(mib / 1024)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const refresh = () => {
      void hub.hardware().getSystemUsage().then((next) => {
        if (!cancelled) setUsage(next)
      }).catch(() => { if (!cancelled) setUsage(null) })
      void getLoadedModels().then((next) => {
        if (!cancelled) setLoaded(next)
      }).catch(() => { if (!cancelled) setLoaded(null) })
    }
    void hub.models().fetchModels().then((list) => {
      if (!cancelled) setModels(list)
    }).catch(() => { if (!cancelled) setModels([]) })
    refresh()
    const timer = setInterval(refresh, 3000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [open, hub, provider?.models])

  function updateMember(index: number, patch: Partial<CoworkTeamMember>) {
    onChange({
      ...config,
      members: config.members.map((member, slot) => slot === index ? { ...member, ...patch } : member),
    })
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="icon-xs"
          aria-label={t('agent-team:title')} title={t('agent-team:title')}
          className={plan.members.length ? 'text-primary' : 'text-muted-foreground'}>
          <IconUsers size={18} />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align={openBesideComposer ? 'end' : 'start'}
        side={openBesideComposer ? 'right' : 'top'}
        sideOffset={8}
        collisionPadding={20}
        aria-label={t('agent-team:title')}
        className="flex max-h-[min(25rem,70dvh,var(--radix-popover-content-available-height,70dvh))] w-[min(25rem,calc(100vw-2.5rem))] max-w-[var(--radix-popover-content-available-width)] flex-col overflow-y-auto p-0"
      >
        <div className="shrink-0 border-b px-3 py-2">
          <h2 className="text-sm font-semibold">{t('agent-team:title')}</h2>
          <section className="mt-1 space-y-0.5 text-xs" aria-label={t('agent-team:memory')}>
            <div className="flex flex-wrap justify-between gap-1">
              <span className="font-medium">{t('agent-team:memory')}</span>
              <span>{ram ? t('agent-team:memoryLive', { used: fmt(used), free: fmt(Math.max(0, ram - used)), total: fmt(ram) }) : t('agent-team:memoryUnavailable')}</span>
            </div>
            {ram > 0 && <progress className="h-1.5 w-full accent-[var(--primary)]" max={ram} value={used} aria-label={t('agent-team:memory')} />}
            {ram > 0 && estimate !== null && <p className={estimate > ram ? 'text-destructive' : 'text-muted-foreground'}>
              {estimate > ram
                ? t('agent-team:memoryShort', { missing: fmt(estimate - ram) })
                : t('agent-team:memoryEstimate', { free: fmt(ram - estimate) })}
            </p>}
          </section>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2">
          {!usableLead && <p className="mb-3 text-xs text-muted-foreground">{t('agent-team:localLead')}</p>}
          {running && <p className="mb-3 text-xs text-muted-foreground">{t('agent-team:nextRun')}</p>}
          {plan.members.length > 0 && usableLead && plan.modelLimit > 0 && plan.modelIds.length > plan.modelLimit
            && <p className="mb-2 text-xs text-destructive">{t('agent-team:modelLimit', { count: plan.modelIds.length })}</p>}
          {plan.requiredSlots > 1 && plan.parallel < plan.requiredSlots
            && <p className="mb-2 text-xs text-destructive">{t('agent-team:slotLimit', { count: plan.requiredSlots })}</p>}
          <div className="rounded-lg border p-2">
            <div className="flex flex-wrap justify-between gap-1">
              <span className="text-sm font-medium">{t('agent-team:lead')}</span>
              <span className="text-xs text-muted-foreground">{lead?.id}</span>
            </div>
            <Input className="mt-1 h-7 text-xs md:text-xs" aria-label={t('agent-team:leadTask')}
              maxLength={400} placeholder={t('agent-team:leadTask')}
              value={config.leadTask} onChange={(event) => onChange({ ...config, leadTask: event.target.value })} />
          </div>
          <div className="mt-1.5 space-y-1.5">
            {config.members.map((member, index) => {
              const row = t('agent-team:member', { number: index + 1 })
              return (
                <fieldset key={index} aria-label={row} className="space-y-1 rounded-lg border p-2">
                  <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
                    <span className="whitespace-nowrap text-xs font-medium">{row}</span>
                    <select className="h-7 min-w-0 w-full rounded-md border bg-background px-1 text-xs"
                      aria-label={`${row} · ${t('agent-team:model')}`}
                      value={member.modelId} onChange={(event) => updateMember(index, { modelId: event.target.value })}>
                      <option value="">{t('agent-team:shared')}</option>
                      {member.modelId && !eligible.some((model) => model.id === member.modelId) && (
                        <option value={member.modelId}>{t('agent-team:missingModel', { model: member.modelId })}</option>
                      )}
                      {eligible.map((model) => <option key={model.id} value={model.id}>{getModelDisplayName(model)}</option>)}
                    </select>
                    <Switch aria-label={row} checked={member.enabled}
                      onCheckedChange={(enabled) => updateMember(index, { enabled })} />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Input className="h-7 text-xs md:text-xs" aria-label={`${row} · ${t('agent-team:role')}`}
                      placeholder={t('agent-team:role')} maxLength={60}
                      value={member.name} onChange={(event) => updateMember(index, { name: event.target.value })} />
                    <Input className="h-7 text-xs md:text-xs" aria-label={`${row} · ${t('agent-team:task')}`}
                      placeholder={t('agent-team:task')} maxLength={400}
                      value={member.task} onChange={(event) => updateMember(index, { task: event.target.value })} />
                  </div>
                </fieldset>
              )
            })}
          </div>
        </div>
        {onOpenWorkspace && (
          <div className="shrink-0 border-t px-3 py-2">
            <Button className="h-auto min-h-7 whitespace-normal py-1 text-xs" type="button" disabled={!usableLead}
              onClick={() => { setOpen(false); onOpenWorkspace() }}>{t('agent-team:openWorkspace')}</Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
