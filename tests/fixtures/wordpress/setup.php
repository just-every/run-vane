<?php
/**
 * Seed a disposable WordPress container for the test browser.
 */

chdir('/var/www/html');
if ($argv[1] === 'install') {
    define('WP_INSTALLING', true);
    require 'wp-load.php';
    require 'wp-admin/includes/upgrade.php';
    wp_install('Fern Shop', 'fern-admin', 'owner@example.test', false, '', getenv('VANE_TEST_ADMIN_PASSWORD'));
    update_option('home', $argv[2]);
    update_option('siteurl', $argv[2]);
    exit;
}

require 'wp-load.php';
require_once 'wp-admin/includes/plugin.php';
wp_set_current_user(get_user_by('login', 'fern-admin')->ID);

$result = activate_plugin('woocommerce/woocommerce.php');
if (is_wp_error($result)) {
    throw new RuntimeException($result->get_error_message());
}
update_option('permalink_structure', '/%postname%/');
update_option('woocommerce_currency', 'USD');
update_option('woocommerce_coming_soon', 'no');
update_option('woocommerce_allowed_countries', 'specific');
update_option('woocommerce_specific_allowed_countries', ['US']);
update_option('woocommerce_default_country', 'US:CA');
update_option('woocommerce_calc_taxes', 'no');
update_option('woocommerce_enable_guest_checkout', 'yes');
update_option('woocommerce_cod_settings', ['enabled' => 'yes', 'enable_for_virtual' => 'yes']);
WC_Install::create_pages();
if ($argv[2] === 'classic') {
    foreach (['cart', 'checkout'] as $page) {
        wp_update_post([
            'ID' => wc_get_page_id($page),
            'post_content' => '[woocommerce_' . $page . ']',
        ]);
    }
}
wp_insert_post([
    'post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Admin check',
    'post_name' => 'admin-check', 'post_content' => 'A page for the administrator exclusion check.',
]);
wp_insert_post([
    'post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Automatic events',
    'post_name' => 'automatic-events',
    'post_content' => '<a href="https://docs.example.test/help?secret=test">External link</a>'
        . '<a href="/manual.pdf">Download manual</a>'
        . '<form id="vane-fixture-form" action="/automatic-events/"><button>Send form</button></form>',
]);
$category = wp_insert_term('Shirts', 'product_cat');
$product = new WC_Product_Simple();
$product->set_name('Fern Tee');
$product->set_slug('fern-tee');
$product->set_sku('FERN-TEE');
$product->set_regular_price('24.50');
$product->set_virtual(true);
$product->set_category_ids([$category['term_id']]);
$product->save();

$coupon = new WC_Coupon();
$coupon->set_code('one-cent');
$coupon->set_discount_type('fixed_cart');
$coupon->set_amount('0.01');
$coupon->save();
