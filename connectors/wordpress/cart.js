(() => {
  const endpoint = document.currentScript.dataset.cartEvents
  let requested = false
  let loading = false

  async function collectCartEvents() {
    requested = true
    if (loading) return
    loading = true
    try {
      while (requested) {
        requested = false
        const response = await fetch(endpoint, { method: 'POST', mode: 'same-origin' })
        if (response.ok) {
          const events = await response.json()
          events.forEach(event => window.vane(...event))
        }
      }
    } catch {
      // Analytics should never interrupt WooCommerce.
    } finally {
      loading = false
    }
  }

  document.body.addEventListener('wc-blocks_added_to_cart', collectCartEvents)
  if (window.jQuery) window.jQuery(document.body).on('added_to_cart', collectCartEvents)
})()
