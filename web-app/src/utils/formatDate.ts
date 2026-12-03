type FormatDateOptions = {
  includeTime?: boolean
}

export const formatDate = (
  date: string | number | Date,
  options?: FormatDateOptions
): string => {
  const includeTime = options?.includeTime ?? true
  const locale =
    (typeof document !== 'undefined' && document.documentElement.lang) || 'en-US'

  // Base options shared across both modes
  const base: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    day: 'numeric',
  }

  if (includeTime) {
    // Time mode: short month + time, using local timezone
    return new Date(date).toLocaleString(locale, {
      ...base,
      month: 'short',
      hour: 'numeric',
      minute: 'numeric',
    })
  }

  // Date-only mode: long month, using local timezone
  return new Date(date).toLocaleDateString(locale, {
    ...base,
    month: 'long',
  })
}
