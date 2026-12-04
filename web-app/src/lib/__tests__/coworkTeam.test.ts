import { describe, expect, it } from 'vitest'
import type { modelInfo } from '@janhq/core'
import {
  coworkTeamDefinitions,
  emptyCoworkTeam,
  estimateCoworkTeamWeights,
  planCoworkTeam,
  teamWriteKey,
} from '../coworkTeam'

describe('local Cowork team', () => {
  function provider(ids: string[]) {
    return {
      provider: 'llamacpp',
      active: true,
      models: ids.map((id) => ({ id, capabilities: ['tools'] })),
      settings: [
        { key: 'models_max', controller_props: { value: 5 } },
        { key: 'parallel', controller_props: { value: 5 } },
      ],
    } as ProviderObject
  }

  it('reserves the lead slot and four independent slots on one shared model', () => {
    const team = emptyCoworkTeam()
    for (const member of team.members) member.enabled = true
    const plan = planCoworkTeam(team, 'qwen', provider(['qwen']))
    expect(plan.modelIds).toEqual(['qwen'])
    expect(plan.members.map(({ slot }) => slot)).toEqual([1, 2, 3, 4])
    expect(plan.requiredSlots).toBe(5)
  })

  it('can run five loaded models with a single slot per model', () => {
    const team = emptyCoworkTeam()
    const ids = ['lead', 'one', 'two', 'three', 'four']
    team.members.forEach((member, index) => {
      Object.assign(member, { enabled: true, modelId: ids[index + 1] })
    })
    const plan = planCoworkTeam(team, 'lead', provider(ids))
    expect(plan.modelIds).toEqual(ids)
    expect(plan.members.every((member) => member.slot === 0)).toBe(true)
    expect(plan.requiredSlots).toBe(1)
  })

  it('includes only enabled roles and identifies a removed local model', () => {
    const team = emptyCoworkTeam()
    team.members[1] = { enabled: true, name: 'Programmierer', task: 'Navigation', modelId: 'missing' }
    const plan = planCoworkTeam(team, 'lead', provider(['lead']))
    expect(plan.unavailable).toEqual(['missing'])
    expect(coworkTeamDefinitions(plan)).toMatchObject([{ name: 'agent-2', description: 'Programmierer' }])
  })

  it('counts unique unloaded model weights and reports unknown sizes', () => {
    const models = [{ id: 'a', sizeBytes: 500 }, { id: 'b', sizeBytes: 100 }] as modelInfo[]
    expect(estimateCoworkTeamWeights(['a', 'b', 'b'], models, ['a'])).toBe(100)
    expect(estimateCoworkTeamWeights(['a', 'unknown'], models, ['a'])).toBeNull()
  })

  it('recognizes aliases of the same workspace path', () => {
    expect(teamWriteKey('/project', './src/../Menu.ts')).toBe(teamWriteKey('/project', '/project/menu.ts'))
    expect(teamWriteKey(null, 'src/menu.ts')).toBeNull()
  })
})
