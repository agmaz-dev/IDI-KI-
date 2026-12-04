import type { modelInfo } from '@janhq/core'
import type { SubagentDefinition } from './coworkSubagentRegistry'

export const COWORK_TEAM_SIZE = 4

export type CoworkTeamMember = {
  enabled: boolean
  name: string
  task: string
  modelId: string
}

export type CoworkTeam = {
  leadTask: string
  members: CoworkTeamMember[]
}

export function emptyCoworkTeam(): CoworkTeam {
  return {
    leadTask: '',
    members: Array.from({ length: COWORK_TEAM_SIZE }, () => ({
      enabled: false, name: '', task: '', modelId: '',
    })),
  }
}

export function coworkTeamModels(provider?: ProviderObject): Model[] {
  return provider?.active
    ? provider.models.filter((model) => !model.embedding && model.capabilities?.includes('tools'))
    : []
}

export function planCoworkTeam(team: CoworkTeam, leadId: string, provider?: ProviderObject) {
  const available = new Set(coworkTeamModels(provider).map((model) => model.id))
  const slots = new Map<string, number>([[leadId, 1]])
  const members = team.members.slice(0, COWORK_TEAM_SIZE).flatMap((member, index) => {
    if (!member.enabled) return []
    const modelId = member.modelId || leadId
    const slot = slots.get(modelId) ?? 0
    slots.set(modelId, slot + 1)
    return [{
      key: `agent-${index + 1}`,
      name: member.name.trim() || `Agent ${index + 1}`,
      task: member.task.trim(),
      modelId,
      slot,
    }]
  })
  const modelLimit = Number(provider?.settings.find((setting) => setting.key === 'models_max')?.controller_props.value ?? 1)
  const parallel = Number(provider?.settings.find((setting) => setting.key === 'parallel')?.controller_props.value ?? 0)
  return {
    members,
    modelIds: [...slots.keys()],
    unavailable: [...slots.keys()].filter((id) => !available.has(id)),
    requiredSlots: Math.max(...slots.values()),
    parallel,
    modelLimit,
  }
}

export function coworkTeamDefinitions(
  plan: ReturnType<typeof planCoworkTeam>
): SubagentDefinition[] {
  return plan.members.map((member) => ({
    name: member.key,
    description: member.name,
    system_prompt: [
      `Deine Rolle heißt ${member.name}.`,
      member.task ? `Dein Aufgabenbereich: ${member.task}` : '',
      'Bearbeite den konkreten Auftrag der Leitung. Prüfe Abhängigkeiten über Dateigrenzen hinweg.',
      'Melde der Leitung geänderte Dateien, Auswirkungen auf andere Teile, ausgeführte Prüfungen und offene Punkte.',
      'Wenn eine andere Rolle dieselbe Datei bearbeitet, melde den Konflikt. Koordiniere die Änderung über die Leitung.',
    ].filter(Boolean).join('\n'),
    allowed_tools: null,
    model: member.modelId,
  }))
}

export function estimateCoworkTeamWeights(ids: string[], models: modelInfo[], loaded: string[]) {
  const sizes = new Map(models.map((model) => [model.id, model.sizeBytes]))
  const unloaded = [...new Set(ids)].filter((id) => !loaded.includes(id))
  if (unloaded.some((id) => !sizes.get(id))) return null
  return unloaded.reduce((total, id) => total + (sizes.get(id) ?? 0), 0)
}

/** Treat equivalent relative paths and macOS case/normalization aliases as one edit. */
export function teamWriteKey(root: string | null, path: unknown): string | null {
  if (!root || typeof path !== 'string' || !path.trim() || path.includes('\\')) return null
  const parts: string[] = []
  const absolute = path.startsWith('/') ? path : `${root}/${path}`
  for (const part of absolute.split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part.normalize('NFC').toLowerCase())
  }
  return '/' + parts.join('/')
}
