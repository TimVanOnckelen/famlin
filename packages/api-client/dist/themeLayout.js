"use strict";
// Theme layouts (issue #542, server feature `themeLayouts`). A file of its own
// with no imports, so the backend's test can pin its copy of the defaults
// against this one without pulling in the HTTP client.
Object.defineProperty(exports, "__esModule", { value: true });
exports.STYLE_LAYOUT_DEFAULTS = exports.FLAT_LAYOUT = exports.THEME_LAYOUT_KEYS = void 0;
exports.resolveThemeLayout = resolveThemeLayout;
exports.THEME_LAYOUT_KEYS = ['webNav', 'mobileTabBar', 'webShortcutsColumn', 'webComposerCard'];
exports.FLAT_LAYOUT = {
    webNav: 'sidebar',
    mobileTabBar: 'bottom',
    webShortcutsColumn: false,
    webComposerCard: false,
};
// Each style's layout when a theme sets none. Keep in step with the
// backend's copy in backend/src/services/themes.ts (pinned by a test).
exports.STYLE_LAYOUT_DEFAULTS = {
    flat: exports.FLAT_LAYOUT,
    social: { webNav: 'topbar', mobileTabBar: 'top', webShortcutsColumn: true, webComposerCard: true },
    bevel: exports.FLAT_LAYOUT,
    glass: { ...exports.FLAT_LAYOUT, mobileTabBar: 'floating' },
    glossy: exports.FLAT_LAYOUT,
};
const LAYOUT_VALUES = {
    webNav: ['sidebar', 'topbar'],
    mobileTabBar: ['bottom', 'top', 'floating'],
    webShortcutsColumn: [true, false],
    webComposerCard: [true, false],
};
// The full layout to draw: the style's defaults (flat's for a style this
// client doesn't know) overridden by every valid value in `layout`. Unknown
// keys and values a newer server might send are ignored.
function resolveThemeLayout(style, layout) {
    const base = (style && exports.STYLE_LAYOUT_DEFAULTS[style]) || exports.FLAT_LAYOUT;
    const result = { ...base };
    if (layout && typeof layout === 'object') {
        const source = layout;
        for (const key of exports.THEME_LAYOUT_KEYS) {
            const value = source[key];
            if (LAYOUT_VALUES[key].includes(value)) {
                ;
                result[key] = value;
            }
        }
    }
    return result;
}
