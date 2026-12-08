"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.STYLE_LAYOUT_DEFAULTS = exports.THEME_LAYOUT_KEYS = exports.DEFAULT_UI_THEME = void 0;
exports.themeAuthorUrl = themeAuthorUrl;
exports.resolveThemeLayout = resolveThemeLayout;
exports.fetchThemes = fetchThemes;
exports.resolveUiTheme = resolveUiTheme;
exports.isCommunityTheme = isCommunityTheme;
exports.localizedThemeText = localizedThemeText;
const client_1 = require("./client");
// Opt-in member themes (issue #542, server feature `uiThemes`). A member's
// choice lives on their account (`User.uiTheme`, `null` = the server
// default); the admin decides which themes are offered and which one is the
// default. Every client resolves the theme to draw with resolveUiTheme(), so
// web and mobile fall back in exactly the same way.
// The theme that is today's Famlin look. Always offered, always drawable,
// and the last fallback everywhere — never renamed.
exports.DEFAULT_UI_THEME = 'famlin';
const GITHUB_LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
// The author's GitHub profile, or null when no (valid) login is given.
function themeAuthorUrl(author) {
    return author?.github && GITHUB_LOGIN_RE.test(author.github) ? `https://github.com/${author.github}` : null;
}
exports.THEME_LAYOUT_KEYS = ['webNav', 'mobileTabBar', 'webShortcutsColumn', 'webComposerCard'];
const FLAT_LAYOUT = {
    webNav: 'sidebar',
    mobileTabBar: 'bottom',
    webShortcutsColumn: false,
    webComposerCard: false,
};
// Each style's layout when a theme sets none. Keep in step with the
// backend's copy in backend/src/services/themes.ts (pinned by a test).
exports.STYLE_LAYOUT_DEFAULTS = {
    flat: FLAT_LAYOUT,
    social: { webNav: 'topbar', mobileTabBar: 'top', webShortcutsColumn: true, webComposerCard: true },
    bevel: FLAT_LAYOUT,
    glass: { ...FLAT_LAYOUT, mobileTabBar: 'floating' },
    glossy: FLAT_LAYOUT,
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
    const base = (style && exports.STYLE_LAYOUT_DEFAULTS[style]) || FLAT_LAYOUT;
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
// Only on servers that list `uiThemes`: check serverSupports() first.
async function fetchThemes() {
    // requires-feature: uiThemes
    const response = await client_1.api.get('/themes');
    return response.data;
}
const FAMLIN = {
    id: exports.DEFAULT_UI_THEME,
    style: 'flat',
    hasDark: false,
    fellBack: false,
    layout: { ...FLAT_LAYOUT },
};
// The theme to draw: the member's own choice if it is still offered and this
// client can draw it, otherwise the server default, otherwise `famlin`.
// `themes` is server-info's `themes` (absent on a server without the
// feature); `userTheme` is `User.uiTheme` (`null`/`undefined` when signed out
// or never chosen). Never rewrites anything: a removed theme just falls back.
function resolveUiTheme(options) {
    const { themes, userTheme, platform, level } = options;
    const pick = (id) => {
        if (!id)
            return null;
        const theme = themes?.offered.find((t) => t.id === id);
        if (!theme || (theme.minClient?.[platform] ?? Infinity) > level)
            return null;
        return theme;
    };
    const chosen = pick(userTheme) ?? pick(themes?.default);
    const fellBack = !!userTheme && chosen?.id !== userTheme && userTheme !== exports.DEFAULT_UI_THEME;
    if (!chosen)
        return { ...FAMLIN, layout: { ...FLAT_LAYOUT }, fellBack };
    const community = chosen.source === 'catalog';
    return {
        id: chosen.id,
        style: chosen.style,
        hasDark: chosen.hasDark,
        fellBack,
        layout: resolveThemeLayout(chosen.style, chosen.layout),
        ...(community ? { community: true, ...(chosen.cssUrl ? { cssUrl: chosen.cssUrl } : {}) } : {}),
    };
}
// True for a theme an admin installed from a catalog.
function isCommunityTheme(theme) {
    return theme?.source === 'catalog';
}
// A theme's name or description in `language`, matched like the apps'
// i18n: exact tag, then the primary subtag, then English.
function localizedThemeText(text, language) {
    if (text[language])
        return text[language];
    const primary = language.split('-')[0];
    const match = Object.keys(text).find((key) => key.split('-')[0] === primary);
    return (match && text[match]) || text.en || Object.values(text)[0] || '';
}
