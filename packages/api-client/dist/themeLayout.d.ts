export declare const WEB_NAV_VALUES: readonly ['sidebar', 'topbar', 'dock', 'rail', 'header', 'drawer'];
export type WebNav = (typeof WEB_NAV_VALUES)[number];
export interface ThemeLayout {
    webNav: WebNav;
    mobileTabBar: 'bottom' | 'top' | 'floating';
    webShortcutsColumn: boolean;
    webComposerCard: boolean;
}
export declare const THEME_LAYOUT_KEYS: readonly ['webNav', 'mobileTabBar', 'webShortcutsColumn', 'webComposerCard'];
export declare const FLAT_LAYOUT: ThemeLayout;
export declare const STYLE_LAYOUT_DEFAULTS: Record<string, ThemeLayout>;
export declare function resolveThemeLayout(style: string | null | undefined, layout?: unknown): ThemeLayout;
