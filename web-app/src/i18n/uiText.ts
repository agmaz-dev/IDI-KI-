import i18n from './setup'
import german from './uiText.de-DE.json'

const labels: Readonly<Record<string, string>> = german

/** Localizes literal presentation text while leaving model parameters and tool values untouched. */
export function uiText(source: string, values?: Record<string, unknown>): string {
  const translated =
    i18n.language === 'de-DE' && Object.prototype.hasOwnProperty.call(labels, source)
      ? labels[source]
      : source

  if (!values) return translated
  return translated.replace(/\{\{(\w+)\}\}/g, (placeholder, key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : placeholder
  )
}
