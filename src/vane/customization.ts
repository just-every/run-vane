import config from './customization.json'

interface Customization {
  sitesDescription?: string
  reportDescription?: string
  defaultSiteTimeZone?: string
  siteCategory?: { label: string; options: string[] }
}

export const customization: Customization = config
