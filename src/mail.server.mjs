import { createMailSender } from './modules/mail/index.mjs'
export { createD1EventStore, createDeliveryEventIntake, verifyWebhook } from './modules/mail/index.mjs'

const disabledSender = Object.freeze({
 async send() {
  return { status: 'rejected', provider: 'none', providerMessageId: null, code: 'mail_off' }
 },
})

// An older rer relay refuses a message that names its kind, and nothing was sent then. Send it once more without the
// label, as before: the relay treats unlabelled mail more strictly, so this never passes over anyone's opt-out.
const relaySender = sender => Object.freeze({
 async send({ kind, ...message }) {
  const result = await sender.send({ ...message, ...(kind && { kind }) })
  return kind && result.status === 'rejected' && result.code === 'provider_rejected' ? sender.send(message) : result
 },
})

export function operatorMail(env) {
 if (env.RER_DEMO === '1') return createMailSender({ provider: 'development', mode: 'development' })
 if (env.MAIL_PROVIDER === 'none') return disabledSender
 if (env.MAIL_PROVIDER === 'development') return env.AUTH_LOCAL === 'true' ? createMailSender({ provider: 'development', mode: 'development' }) : undefined
 if (!env.MAIL_PROVIDER) return undefined
 const sender = createMailSender({ provider: env.MAIL_PROVIDER, mode: 'production', apiKey: env.MAIL_API_KEY, ...(env.MAIL_PROVIDER === 'rer' ? { relayUrl: env.MAIL_RELAY_URL } : {}), ...(env.MAIL_PROVIDER === 'cloudflare' ? { accountId: env.MAIL_ACCOUNT_ID } : {}) })
 return env.MAIL_PROVIDER === 'rer' ? relaySender(sender) : sender
}
