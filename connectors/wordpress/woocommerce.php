<?php

namespace Vane\WordPress;

defined('ABSPATH') || exit;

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
    if (!enabled(settings()) || !WC()->session) {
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
    wp_send_json(enabled(settings()) ? cart_events() : []);
});

function receipt_path(): ?string {
    if (!is_order_received_page()) {
        return null;
    }
    $checkout = wp_parse_url(wc_get_checkout_url(), PHP_URL_PATH) ?: '/';
    return trailingslashit($checkout) . 'order-received/';
}

function purchase(): ?array {
    $order_id = absint(get_query_var('order-received'));
    $order = $order_id ? wc_get_order($order_id) : false;
    $key = isset($_GET['key']) && is_string($_GET['key']) ? wc_clean(wp_unslash($_GET['key'])) : '';
    if (!$order || !$key || !hash_equals($order->get_order_key(), $key)
        || !$order->has_status(['processing', 'completed', 'on-hold'])
        || ($order->get_customer_id() && $order->get_customer_id() !== get_current_user_id())) {
        return null;
    }
    $items = [];
    foreach ($order->get_items() as $item) {
        $quantity = $item->get_quantity();
        $line = product_line($item->get_product(), $quantity, (float) $item->get_total() / max(1, $quantity),
            $item->get_name(), $item->get_variation_id() ?: $item->get_product_id());
        if (!$line) {
            return null;
        }
        $items[] = $line;
    }
    if (!$items || count($items) > 50) {
        return null;
    }
    // Use the order key locally to derive the same opaque UUID on every receipt view.
    $hash = hash_hmac('sha256', 'vane-woocommerce-purchase:' . $order->get_id(), $key);
    $id = substr($hash, 0, 8) . '-' . substr($hash, 8, 4) . '-4' . substr($hash, 13, 3)
        . '-8' . substr($hash, 17, 3) . '-' . substr($hash, 20, 12);
    return ['Purchase', ['items' => $items, 'currency' => $order->get_currency(), 'eventId' => $id]];
}

function ecommerce_calls(): array {
    $calls = cart_events();
    if (is_order_received_page()) {
        $purchase = purchase();
        if ($purchase) {
            $calls[] = $purchase;
        }
    } elseif (is_product()) {
        $line = product_line(wc_get_product(get_queried_object_id()), 1);
        if ($line) {
            $calls[] = ['Product view', ['items' => [$line], 'currency' => get_woocommerce_currency()]];
        }
    } elseif (is_checkout() && !is_wc_endpoint_url() && WC()->cart) {
        $items = [];
        foreach (WC()->cart->get_cart() as $item) {
            $line = product_line($item['data'], (int) $item['quantity']);
            if (!$line) {
                return $calls;
            }
            $items[] = $line;
        }
        if ($items && count($items) <= 50) {
            $calls[] = ['Begin checkout', ['items' => $items, 'currency' => get_woocommerce_currency()]];
        }
    }
    return $calls;
}
