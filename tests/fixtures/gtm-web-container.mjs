// Model the GTM web APIs used by the template. GTM supplies the resolved
// Data Layer Variables to each tag invocation.
export function gtmWebContainer(globals, runTag, loadScript, allowedPrefix, analytics) {
  const listeners = []
  const scripts = new Map()
  const apis = {
    addConsentListener(type, listener) {
      if (type !== 'analytics_storage') throw Error('Unexpected consent type')
      listeners.push(listener)
    },
    callInWindow: (key, ...args) => globals[key]?.(...args),
    copyFromWindow: key => globals[key] && { ...globals[key] },
    getType: value => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value,
    injectScript(url, success, failure, token) {
      if (!apis.queryPermission('inject_script', url)) throw Error('Script URL denied')
      if (!scripts.has(token)) scripts.set(token, loadScript(url))
      scripts.get(token).then(success, failure)
    },
    isConsentGranted(type) {
      if (type !== 'analytics_storage') throw Error('Unexpected consent type')
      return analytics !== false
    },
    makeNumber: value => Number(value),
    parseUrl(value) {
      try { return new URL(value) } catch { return undefined }
    },
    queryPermission: (type, url) => type === 'inject_script' && url.startsWith(allowedPrefix),
    setInWindow(key, value, overwrite) {
      if (Object.hasOwn(globals, key) && !overwrite) return false
      globals[key] = { ...value }
      return true
    },
  }
  const require = name => {
    if (!Object.hasOwn(apis, name)) throw Error('Unexpected GTM API ' + name)
    return apis[name]
  }
  return {
    setConsent(granted) {
      const changed = granted !== analytics
      analytics = granted
      if (changed) listeners.forEach(listener => listener('analytics_storage', granted))
    },
    fire: data => new Promise(resolve => runTag(require, {
      ...data, gtmOnSuccess: () => resolve(true), gtmOnFailure: () => resolve(false),
    })),
  }
}

export function purchaseFixture(container, settings) {
  window.dataLayer = []
  const push = window.dataLayer.push.bind(window.dataLayer)
  window.dataLayer.push = function (...entries) {
    const size = push(...entries)
    for (const entry of entries) {
      if (entry.event !== 'purchase') continue
      // These are the two Version 2 Data Layer Variables configured in the guide.
      window.purchaseResult = container.fire({
        ...settings,
        tagMode: 'event',
        eventName: 'Purchase',
        properties: [
          { name: 'currency', value: entry.ecommerce?.currency },
          { name: 'order_value', value: entry.ecommerce?.value },
        ],
        revenueAmount: entry.ecommerce?.value,
        revenueCurrency: entry.ecommerce?.currency,
      })
    }
    return size
  }
  window.setAnalyticsConsent = container.setConsent
  window.installResult = container.fire({ ...settings, tagMode: 'install' })
  window.purchase = (value, event = 'purchase') => {
    const previous = window.purchaseResult
    window.dataLayer.push({ event, ecommerce: { currency: 'USD', value, coupon: 'internal-only' } })
    return window.purchaseResult === previous ? undefined : window.purchaseResult
  }
}
