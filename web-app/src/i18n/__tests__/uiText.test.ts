import { afterEach, describe, expect, it } from 'vitest'
import i18n from '../setup'
import { uiText } from '../uiText'

afterEach(() => {
  i18n.changeLanguage('de-DE')
})

describe('previously hard-coded Jan labels', () => {
  it('uses the German catalog across several screens', () => {
    i18n.changeLanguage('de-DE')
    expect(uiText('Toggle Sidebar')).toBe('Seitenleiste ein- oder ausblenden')
    expect(uiText('Import Model')).toBe('Modell importieren')
    expect(uiText('Controls response randomness.')).toMatch(/wie stark|Zufall|variieren/)
    expect(uiText('Security Settings')).not.toBe('Security Settings')
    expect(i18n.t('chat:controls.addFiles')).toBe('Dokumente oder Dateien hinzufügen')
    expect(i18n.t('chat:controls.reasoningAuto')).toBe('Der Denkmodus folgt der Voreinstellung des Modells.')
    expect(i18n.t('common:samplerFields.repeat_penalty.title')).toBe('Wiederholungsstrafe')

  })

  it('translates generated messages while preserving file names', () => {
    i18n.changeLanguage('de-DE')
    expect(uiText('Failed to ingest {{name}}', { name: 'Report.pdf' }))
      .toBe('Report.pdf konnte nicht verarbeitet werden.')
  })

  it('uses the original label when English is selected', () => {
    i18n.changeLanguage('en')
    expect(uiText('Import Model')).toBe('Import Model')
  })
})
