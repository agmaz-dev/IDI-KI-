export const DEFAULT_LANGUAGE: Language = 'de-DE'
export const LANGUAGE_SETTINGS_VERSION = 1

export function migrateLanguage(language?: Language, version?: number): Language {
  if (!language || (language === 'en' && (version ?? 0) < LANGUAGE_SETTINGS_VERSION)) {
    return DEFAULT_LANGUAGE
  }
  return language
}
