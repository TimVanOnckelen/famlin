"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_UI_THEME = exports.resolveThemeLayout = exports.WEB_NAV_VALUES = exports.THEME_LAYOUT_KEYS = exports.STYLE_LAYOUT_DEFAULTS = void 0;
exports.themeAuthorUrl = themeAuthorUrl;
exports.themeScreenshotUrl = themeScreenshotUrl;
exports.screenshotsFor = screenshotsFor;
exports.fetchThemes = fetchThemes;
exports.resolveUiTheme = resolveUiTheme;
exports.isCommunityTheme = isCommunityTheme;
exports.localizedThemeText = localizedThemeText;
const client_1 = require("./client");
const themeLayout_1 = require("./themeLayout");
var themeLayout_2 = require("./themeLayout");
Object.defineProperty(exports, "STYLE_LAYOUT_DEFAULTS", { enumerable: true, get: function () { return themeLayout_2.STYLE_LAYOUT_DEFAULTS; } });
Object.defineProperty(exports, "THEME_LAYOUT_KEYS", { enumerable: true, get: function () { return themeLayout_2.THEME_LAYOUT_KEYS; } });
Object.defineProperty(exports, "WEB_NAV_VALUES", { enumerable: true, get: function () { return themeLayout_2.WEB_NAV_VALUES; } });
Object.defineProperty(exports, "resolveThemeLayout", { enumerable: true, get: function () { return themeLayout_2.resolveThemeLayout; } });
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
// The image URL of a theme's screenshot, for an <img>/<Image> source: like
// getUploadUrl() it carries the media token, since those can't send headers.
// `version` (the theme's revision) changes the URL when the theme is updated.
function themeScreenshotUrl(themeId, n, version) {
    const token = (0, client_1.getCurrentMediaToken)();
    const path = `/api/themes/${encodeURIComponent(themeId)}/screenshots/${n}?v=${version}`;
    return `${(0, client_1.getCurrentServerUrl)() ?? ''}${path}${token ? `&token=${encodeURIComponent(token)}` : ''}`;
}
// A theme's screenshots for one platform: the ones of that platform's own
// device first (phone shots on mobile, desktop shots on web), then the rest,
// each group in the author's order.
function screenshotsFor(screenshots, platform) {
    const own = platform === 'mobile' ? 'mobile' : 'desktop';
    const list = screenshots ?? [];
    return [...list.filter((s) => s.device === own), ...list.filter((s) => s.device !== own)];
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
    layout: { ...themeLayout_1.FLAT_LAYOUT },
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
        return { ...FAMLIN, layout: { ...themeLayout_1.FLAT_LAYOUT }, fellBack };
    const community = chosen.source === 'catalog';
    return {
        id: chosen.id,
        style: chosen.style,
        hasDark: chosen.hasDark,
        fellBack,
        layout: (0, themeLayout_1.resolveThemeLayout)(chosen.style, chosen.layout),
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
