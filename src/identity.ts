// This edition's identity: what its installed Lobby and its run site say.
// Setup saves the seed branding in src/branding.json. A downstream
// src/vane.profile.json can supply the installed identity and copy.
import type { EditionIdentity } from './base/identity'
import { branding, installedTheme, profile } from './vane/profile'
import site from '../deploy-site.json'

export const identity: EditionIdentity = {
  product: branding.name,
  deployment: branding.name,
  purpose: profile.branding?.purpose ?? '{deployment} measures website visits, sources, campaigns and goals in your own account.',
  tagline: 'Cookie-free website analytics with explicit collection settings and portable history.',
  signInPath: '/signin',
  // The run site `rer deploy --site` publishes (deploy-site.json).
  runSite: `https://${site.domain}`,
  // An installed instance serves the Lobby at /.
  installedHome: 'lobby',
  theme: installedTheme,
  mark: '/brand/mark.svg',
  band: '/brand/band.svg',
  fonts: '/fonts/fonts.css',
  accentColor: branding.primaryColor,
}
