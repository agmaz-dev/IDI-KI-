import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { ModelSettingFields } from '../ModelSetting'
import i18n from '@/i18n/setup'
import { TranslationContext } from '@/i18n/context'
import { modelSettings } from '@/lib/predefined'

vi.mock('@/hooks/useServiceHub', () => {
  const hub = {
    models: () => ({ getMtpInfo: async () => ({ mtp_layers: 0 }) }),
  }
  return { useServiceHub: () => hub, getServiceHub: () => hub }
})

it('renders persisted model settings, sampling descriptions and input hints in German', () => {
  i18n.changeLanguage('de-DE')
  const model = {
    id: 'local-model',
    model: 'local-model',
    name: 'Lokales Modell',
    settings: Object.fromEntries(
      Object.values(modelSettings).map((setting) => [setting.key, setting])
    ),
  } as Model
  const provider = { provider: 'llamacpp', settings: [], models: [model] } as ProviderObject

  render(
    <TranslationContext.Provider value={{ t: i18n.t, i18n }}>
      <ModelSettingFields model={model} provider={provider} />
    </TranslationContext.Provider>
  )

  for (const label of [
    'MoE-Schichten im CPU-Speicher',
    'Dichte FFN-Schichten im CPU-Speicher',
    'GPU-Zwischenspeicher für MoE-Experten (MiB)',
    'Tensorpuffertyp überschreiben',
    'KV-Auslagerung deaktivieren',
    'Stapelgröße',
    'Temperatur',
    'Wiederholungsstrafe',
  ]) {
    expect(screen.getByText(label)).toBeInTheDocument()
  }
  expect(screen.getByPlaceholderText('Z. B. layers\\.\\d+\\.ffn_.*=CPU')).toBeInTheDocument()
  expect(screen.queryByText('Override Tensor Buffer Type')).not.toBeInTheDocument()
})
