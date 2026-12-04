import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'

import { CoworkTeamMenu } from '../CoworkTeamMenu'
import { emptyCoworkTeam } from '@/lib/coworkTeam'
import { TranslationContext } from '@/i18n/context'
import i18n from '@/i18n/setup'

vi.mock('@janhq/tauri-plugin-llamacpp-api', () => ({
  getLoadedModels: async () => ['lead'],
}))

vi.mock('@/hooks/useModelProvider', () => {
  const state = {
    providers: [{
      provider: 'llamacpp',
      active: true,
      settings: [
        { key: 'models_max', controller_props: { value: 5 } },
        { key: 'parallel', controller_props: { value: 5 } },
      ],
      models: [
        { id: 'lead', name: 'Leitungsmodell', capabilities: ['tools'] },
        { id: 'new-local', name: 'Neues lokales Modell', capabilities: ['tools'] },
        { id: 'embedding', name: 'MiniLM', embedding: true },
      ],
    }],
  }
  return { useModelProvider: (selector: (value: typeof state) => unknown) => selector(state) }
})

vi.mock('@/hooks/useServiceHub', () => {
  const hub = {
    hardware: () => ({ getSystemUsage: async () => ({ total_memory: 16 * 1024, used_memory: 8 * 1024 }) }),
    models: () => ({ fetchModels: async () => [{ id: 'new-local', sizeBytes: 2 * 1024 ** 3 }] }),
  }
  return { useServiceHub: () => hub }
})

function MenuFixture() {
  const [team, setTeam] = useState(emptyCoworkTeam)
  return (
    <TranslationContext.Provider value={{ t: i18n.t, i18n }}>
      <CoworkTeamMenu lead={{ id: 'lead', provider: 'llamacpp' }} team={team} onChange={setTeam} />
    </TranslationContext.Provider>
  )
}

it('opens editable roles, finds new local models and updates free RAM without counting the model twice', async () => {
  i18n.changeLanguage('de-DE')
  render(<MenuFixture />)
  fireEvent.click(screen.getByRole('button', { name: 'Agenten' }))
  expect(screen.getAllByRole('switch')).toHaveLength(4)
  expect(screen.queryByRole('option', { name: 'MiniLM' })).toBeNull()
  expect(await screen.findByText('8 GB belegt · 8 GB frei · 16 GB gesamt')).toBeTruthy()

  const first = within(screen.getByRole('group', { name: 'Agent 1' }))
  fireEvent.change(first.getByRole('textbox', { name: 'Agent 1 · Rolle' }), { target: { value: 'Programmierer' } })
  expect((first.getByRole('textbox', { name: 'Agent 1 · Rolle' }) as HTMLInputElement).value).toBe('Programmierer')
  for (const number of [1, 2]) {
    const row = within(screen.getByRole('group', { name: `Agent ${number}` }))
    fireEvent.change(row.getByRole('combobox'), { target: { value: 'new-local' } })
    fireEvent.click(row.getByRole('switch'))
    expect(await screen.findByText(/^Nach Laden der Gewichte ca. 6 GB frei/)).toBeTruthy()
  }
})
