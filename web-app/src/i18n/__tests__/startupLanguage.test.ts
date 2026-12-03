import { beforeEach, describe, expect, it, vi } from 'vitest'

describe('Jan startup language', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.resetModules()
  })

  it('starts in German and translates the setup and main navigation', async () => {
    const { default: i18n } = await import('../setup')
    expect(i18n.language).toBe('de-DE')
    expect(i18n.t('setup:startSetup')).toBe('Los geht’s')
    expect(i18n.t('setup:stepCounter', { current: 1, total: 3 })).toBe('Schritt 1 von 3')
    expect(i18n.t('common:settings')).toBe('Einstellungen')
    expect(i18n.t('common:newChat')).toBe('Neuer Chat')
  })

  it('upgrades the old English default to German', async () => {
    localStorage.setItem('setting-general', JSON.stringify({
      version: 0,
      state: { currentLanguage: 'en' },
    }))
    const { default: i18n } = await import('../setup')
    expect(i18n.language).toBe('de-DE')
  })

  it('migrates the persisted default language while retaining other settings', async () => {
    localStorage.setItem('setting-general', JSON.stringify({
      version: 0,
      state: { currentLanguage: 'en', spellCheckChatInput: false },
    }))
    const { useGeneralSetting } = await import('@/hooks/useGeneralSetting')
    await useGeneralSetting.persist.rehydrate()
    expect(useGeneralSetting.getState()).toMatchObject({
      currentLanguage: 'de-DE',
      spellCheckChatInput: false,
    })
  })

  it('honors an explicit language choice saved by the new version', async () => {
    const { default: i18n } = await import('../setup')
    i18n.changeLanguage('en')
    vi.resetModules()
    const { default: restartedI18n } = await import('../setup')
    expect(restartedI18n.language).toBe('en')
    expect(restartedI18n.t('common:settings')).toBe('Settings')
  })
})
