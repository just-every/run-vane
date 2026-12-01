import overrides from './customization.json'
import type { RetentionChoice } from './retention'

interface Customization {
  sitesIntro?: string
  sitesDescription?: string
  reportDescription?: string
  defaultSiteTimeZone?: string
  newSiteRetention?: RetentionChoice
  siteCategory?: {
    label: string
    options: string[]
  }
}

// This file is edition source. Vane's generic checkout ships an empty profile.
export const customization = overrides as Customization
export const categoryLabel = customization.siteCategory?.label ?? 'Site category'
