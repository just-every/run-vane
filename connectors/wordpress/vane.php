<?php
/**
 * Plugin Name: Vane Analytics
 * Description: Install Vane site analytics and track the WooCommerce funnel.
 * Version: 0.1.0
 * Requires at least: 6.5
 * Requires PHP: 7.4
 * License: MIT
 * Text Domain: vane-analytics
 */

namespace Vane\WordPress;

defined('ABSPATH') || exit;

function settings(): array {
    return wp_parse_args(get_option('vane_analytics', []), [
        'tracker' => '', 'site' => '', 'dashboard' => '', 'exclude_admins' => true, 'count_signals' => false,
    ]);
}

function url(string $value, string $path_pattern): string {
    $parts = wp_parse_url($value);
    if (!$parts || empty($parts['host']) || !preg_match($path_pattern, $parts['path'] ?? '')
        || array_intersect(['user', 'pass', 'query', 'fragment'], array_keys($parts))) {
        return '';
    }
    $loopback = in_array($parts['host'], ['localhost', '127.0.0.1', '[::1]'], true);
    if (($parts['scheme'] ?? '') !== 'https' && !($loopback && ($parts['scheme'] ?? '') === 'http')) {
        return '';
    }
    return esc_url_raw($value, ['https', 'http']);
}

function sanitize_settings($input): array {
    $tracker = trim((string) ($input['tracker'] ?? ''));
    $site = trim((string) ($input['site'] ?? ''));
    $dashboard = trim((string) ($input['dashboard'] ?? ''));
    $valid_tracker = url($tracker, '~^/(?:vane\.js|[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+)*/script\.js)$~D');
    $valid_dashboard = url($dashboard, '~^/app/sites/' . preg_quote($site, '~') . '$~D');
    if (($tracker !== '' || $site !== '' || $dashboard !== '')
        && (!$valid_tracker || !preg_match('/^[a-zA-Z0-9_-]{1,80}$/D', $site) || !$valid_dashboard)) {
        add_settings_error('vane_analytics', 'connection', __('Copy the tracker URL, site token and dashboard URL from the same Vane site. Clear all three to disconnect.', 'vane-analytics'));
        return settings();
    }
    return [
        'tracker' => $valid_tracker, 'site' => $site, 'dashboard' => $valid_dashboard,
        'exclude_admins' => !empty($input['exclude_admins']), 'count_signals' => !empty($input['count_signals']),
    ];
}

add_action('admin_init', function () {
    register_setting('vane_analytics', 'vane_analytics', ['sanitize_callback' => __NAMESPACE__ . '\\sanitize_settings']);
});
add_action('admin_menu', function () {
    add_options_page('Vane Analytics', 'Vane Analytics', 'manage_options', 'vane-analytics', __NAMESPACE__ . '\\settings_page');
});

function settings_page(): void {
    if (!current_user_can('manage_options')) {
        return;
    }
    $config = settings();
    ?>
    <div class="wrap">
        <h1>Vane Analytics</h1>
        <p><?php esc_html_e('In Vane, open your site’s Settings and copy the values under WordPress and WooCommerce. Enable any automatic events you want in Vane’s Collection settings.', 'vane-analytics'); ?></p>
        <form method="post" action="options.php">
            <?php settings_fields('vane_analytics'); ?>
            <table class="form-table" role="presentation">
                <?php foreach (['tracker' => 'Tracker URL', 'site' => 'Site token', 'dashboard' => 'Dashboard URL'] as $key => $label) : ?>
                    <tr>
                        <th scope="row"><label for="vane-<?php echo esc_attr($key); ?>"><?php echo esc_html($label); ?></label></th>
                        <td><input class="regular-text" id="vane-<?php echo esc_attr($key); ?>" name="vane_analytics[<?php echo esc_attr($key); ?>]" value="<?php echo esc_attr($config[$key]); ?>" type="<?php echo $key === 'site' ? 'text' : 'url'; ?>"></td>
                    </tr>
                <?php endforeach; ?>
                <tr><th scope="row"><?php esc_html_e('Privacy', 'vane-analytics'); ?></th><td>
                    <label><input type="checkbox" name="vane_analytics[exclude_admins]" value="1" <?php checked($config['exclude_admins']); ?>> <?php esc_html_e('Exclude logged-in administrators', 'vane-analytics'); ?></label><br>
                    <label><input type="checkbox" name="vane_analytics[count_signals]" value="1" <?php checked($config['count_signals']); ?>> <?php esc_html_e('Enable the Vane privacy-signal counter if enabled on this site in Vane', 'vane-analytics'); ?></label>
                </td></tr>
            </table>
            <?php submit_button(); ?>
        </form>
        <?php if ($config['dashboard']) : ?>
            <p><a href="<?php echo esc_url($config['dashboard']); ?>"><?php esc_html_e('Open Vane dashboard', 'vane-analytics'); ?></a></p>
        <?php endif; ?>
    </div>
    <?php
}

add_action('wp_dashboard_setup', function () {
    if (!current_user_can('manage_options')) {
        return;
    }
    wp_add_dashboard_widget('vane_analytics', 'Vane Analytics', function () {
        $dashboard = settings()['dashboard'];
        printf('<p><a href="%s">%s</a></p>',
            esc_url($dashboard ?: admin_url('options-general.php?page=vane-analytics')),
            esc_html($dashboard ? __('Open Vane dashboard', 'vane-analytics') : __('Connect this site to Vane', 'vane-analytics'))
        );
    });
});

function print_calls(array $calls): void {
    wp_print_inline_script_tag(
        'window.vane=window.vane||function(){(window.vane.q=window.vane.q||[]).push(arguments)};'
        . '(' . wp_json_encode($calls, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) . ').forEach(call=>window.vane(...call));'
    );
}

function enabled(array $config): bool {
    return $config['tracker'] && $config['site'] && !($config['exclude_admins'] && current_user_can('manage_options'));
}

require_once __DIR__ . '/woocommerce.php';

add_action('wp_head', function () {
    $config = settings();
    if (!enabled($config)) {
        return;
    }
    if (is_404()) {
        echo '<meta name="vane-404">' . "\n";
    }
    $attributes = ['src' => $config['tracker'], 'data-site' => $config['site'], 'defer' => true, 'referrerpolicy' => 'origin'];
    $path = wp_parse_url($config['tracker'], PHP_URL_PATH);
    if (substr($path, -10) === '/script.js') {
        $attributes['data-api'] = substr($path, 0, -10);
    }
    if ($config['count_signals']) {
        $attributes['data-count-signals'] = true;
    }
    if (function_exists('WC') && store_visible()) {
        $receipt_path = receipt_path();
        if ($receipt_path !== null) {
            $attributes['data-manual'] = true;
        }
        // The receipt's pageview uses a fixed path without its order number or key.
        $calls = $receipt_path === null ? [] : [['pageview', ['url' => $receipt_path]]];
        print_calls(array_merge($calls, ecommerce_calls()));
        if (!isset($attributes['data-manual'])) {
            wp_print_script_tag([
                'src' => plugins_url('cart.js', __FILE__), 'defer' => true,
                'data-cart-events' => \WC_AJAX::get_endpoint('vane_cart_events'),
            ]);
        }
    }
    wp_print_script_tag($attributes);
}, 20);
