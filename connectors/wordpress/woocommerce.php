<?php

namespace Vane\WordPress;

defined('ABSPATH') || exit;

function store_visible(): bool {
    return get_option('woocommerce_coming_soon') !== 'yes';
}

/** Product metadata only. Cart, order and customer fields never become analytics properties. */
function product_line($product, int $quantity, ?float $price = null, string $order_name = '', int $fallback_id = 0): ?array {
    if ((!$product && !$fallback_id) || $quantity < 1 || $quantity > 10000) {
        return null;
    }
    $id = $product ? $product->get_id() : $fallback_id;
    $sku = $product ? $product->get_sku() : '';
    $name = $product ? $product->get_name() : $order_name;
    $price = $price ?? (float) wc_get_price_excluding_tax($product);
    $line = ['sku' => $sku ?: 'woo-' . $id, 'name' => $name, 'quantity' => $quantity, 'price' => $price];
    if ($product) {
        $categories = get_the_terms($product->get_parent_id() ?: $id, 'product_cat');
        if (is_array($categories)) {
            $line['category'] = $categories[0]->name;
        }
    }
    foreach (['sku' => 64, 'name' => 100, 'category' => 100] as $field => $limit) {
        if (isset($line[$field])) {
            $line[$field] = wp_html_excerpt(sanitize_text_field($line[$field]), $limit, '');
        }
    }
    return $line;
}

function cart_events(): array {
    $session = WC()->session;
    if (!$session || !$session->has_session()) {
        return [];
    }
    $events = $session->get('vane_cart_events', []);
    $session->__unset('vane_cart_events');
    return $events;
}

add_action('woocommerce_add_to_cart', function ($cart_key, $product_id, $quantity, $variation_id) {
    if (!store_visible() || !enabled(settings()) || !WC()->session) {
        return;
    }
    $line = product_line(wc_get_product($variation_id ?: $product_id), (int) $quantity);
    if ($line) {
        $pending = WC()->session->get('vane_cart_events', []);
        $pending[] = ['Add to cart', ['items' => [$line], 'currency' => get_woocommerce_currency(), 'eventId' => wp_generate_uuid4()]];
        WC()->session->set('vane_cart_events', array_slice($pending, -20));
    }
}, 20, 4);

add_action('wc_ajax_vane_cart_events', function () {
    $origin = wp_parse_url(home_url());
    $home = $origin['scheme'] . '://' . $origin['host'] . (isset($origin['port']) ? ':' . $origin['port'] : '');
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' || ($_SERVER['HTTP_ORIGIN'] ?? '') !== $home) {
        wp_send_json([], 403);
    }
    wp_send_json(store_visible() && enabled(settings()) ? cart_events() : []);
});

function receipt_path(): ?string {
    if (!is_order_received_page()) {
        return null;
    }
    $checkout = wp_parse_url(wc_get_checkout_url(), PHP_URL_PATH) ?: '/';
    return trailingslashit($checkout) . 'order-received/';
}

function purchase_lines($order): array {
    $items = [];
    $allocated = [];
    $scale = 10 ** wc_get_price_decimals();
    foreach ($order->get_items() as $item) {
        $quantity = $item->get_quantity();
        $total = (float) $item->get_total();
        $line = product_line($item->get_product(), $quantity, $total / max(1, $quantity),
            $item->get_name(), $item->get_variation_id() ?: $item->get_product_id());
        if (!$line) {
            return [];
        }
        $items[] = $line;

        // Use two unit prices when a discounted line cannot divide evenly into minor units.
        $minor = (int) round($total * $scale);
        $remainder = $minor % $quantity;
        $unit_price = intdiv($minor, $quantity);
        $allocated[] = array_replace($line, ['quantity' => $quantity - $remainder, 'price' => $unit_price / $scale]);
        if ($remainder > 0) {
            $allocated[] = array_replace($line, ['quantity' => $remainder, 'price' => ($unit_price + 1) / $scale]);
        }
    }
    // Keep every product when splitting would exceed the collector's line limit.
    return count($allocated) <= 50 ? $allocated : $items;
}

// WooCommerce runs this hook after authorizing receipt details in both checkout types.
add_action('woocommerce_thankyou', function ($order_id) {
    if (!store_visible() || !is_order_received_page() || !enabled(settings())) {
        return;
    }
    $order = wc_get_order($order_id);
    if (!$order || !$order->has_status(['processing', 'completed', 'on-hold'])) {
        return;
    }
    $items = purchase_lines($order);
    if (!$items || count($items) > 50) {
        return;
    }
    // Use the order key locally to derive the same opaque UUID on every receipt view.
    $hash = hash_hmac('sha256', 'vane-woocommerce-purchase:' . $order->get_id(), $order->get_order_key());
    $id = substr($hash, 0, 8) . '-' . substr($hash, 8, 4) . '-4' . substr($hash, 13, 3)
        . '-8' . substr($hash, 17, 3) . '-' . substr($hash, 20, 12);
    print_calls([['Purchase', ['items' => $items, 'currency' => $order->get_currency(), 'eventId' => $id]]]);
});

function ecommerce_calls(): array {
    $calls = cart_events();
    if (is_product()) {
        $line = product_line(wc_get_product(get_queried_object_id()), 1);
        if ($line) {
            $calls[] = ['Product view', ['items' => [$line], 'currency' => get_woocommerce_currency()]];
        }
    }
    return $calls;
}

// After the checkout renders, WooCommerce has loaded and calculated the cart.
add_action('wp_footer', function () {
    if (!function_exists('WC') || !store_visible() || !enabled(settings())
        || !(is_page(wc_get_page_id('checkout')) || is_checkout())
        || is_order_received_page() || is_checkout_pay_page() || !WC()->cart) {
        return;
    }
    $items = [];
    foreach (WC()->cart->get_cart() as $item) {
        $line = product_line($item['data'], (int) $item['quantity']);
        if (!$line) {
            return;
        }
        $items[] = $line;
    }
    if ($items && count($items) <= 50) {
        print_calls([['Begin checkout', ['items' => $items, 'currency' => get_woocommerce_currency()]]]);
    }
}, 5);
