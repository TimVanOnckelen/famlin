import { type ThemeLayout } from './themeLayout';
export type { ThemeLayout, WebNav } from './themeLayout';
export { STYLE_LAYOUT_DEFAULTS, THEME_LAYOUT_KEYS, WEB_NAV_VALUES, resolveThemeLayout } from './themeLayout';
export declare const DEFAULT_UI_THEME = "famlin";
export interface ThemeAuthor {
    name: string;
    github?: string;
}
export declare function themeAuthorUrl(author: ThemeAuthor | undefined): string | null;
export type ThemePlatform = 'web' | 'mobile';
export type ThemeMinClient = Record<ThemePlatform, number>;
export interface ThemeOption {
    id: string;
    style: string;
    minClient: ThemeMinClient;
    hasDark: boolean;
    source?: 'builtin' | 'catalog';
    version?: number;
    packageVersion?: string;
    cssUrl?: string;
    author?: ThemeAuthor;
    layout?: Partial<ThemeLayout>;
}
export interface ThemeTokens {
    id: string;
    style: string;
    colors: Record<string, string>;
    dark: Record<string, string> | null;
    radii: Record<string, number>;
    elevation: Record<string, {
        y: number;
        opacity: number;
        radius: number;
        elevation: number;
    }>;
}
export interface ServerThemes {
    default: string;
    offered: ThemeOption[];
}
export interface ThemeScreenshot {
    n: number;
    alt: Record<string, string>;
    device?: 'desktop' | 'mobile';
}
export interface ThemeSummary extends ThemeOption {
    version: number;
    tokens?: ThemeTokens;
    screenshots?: ThemeScreenshot[];
    name: Record<string, string>;
    description: Record<string, string>;
    tags: string[];
}
export interface ThemeCatalog {
    default: string;
    offered: ThemeSummary[];
}
export declare function themeScreenshotUrl(themeId: string, n: number, version: number): string;
export declare function screenshotsFor(screenshots: ThemeScreenshot[] | undefined, platform: ThemePlatform): ThemeScreenshot[];
export declare function fetchThemes(): Promise<ThemeCatalog>;
export interface ResolvedTheme {
    id: string;
    style: string;
    hasDark: boolean;
    fellBack: boolean;
    cssUrl?: string;
    community?: boolean;
    layout: ThemeLayout;
}
export declare function resolveUiTheme(options: {
    themes: ServerThemes | null | undefined;
    userTheme: string | null | undefined;
    platform: ThemePlatform;
    level: number;
}): ResolvedTheme;
export declare function isCommunityTheme(theme: {
    source?: string;
} | null | undefined): boolean;
export declare function localizedThemeText(text: Record<string, string>, language: string): string;
