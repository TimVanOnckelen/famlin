export declare const DEFAULT_UI_THEME = "famlin";
export type ThemePlatform = 'web' | 'mobile';
export type ThemeMinClient = Record<ThemePlatform, number>;
export interface ThemeOption {
    id: string;
    style: string;
    minClient: ThemeMinClient;
    hasDark: boolean;
}
export interface ServerThemes {
    default: string;
    offered: ThemeOption[];
}
export interface ThemeSummary extends ThemeOption {
    version: number;
    name: Record<string, string>;
    description: Record<string, string>;
    tags: string[];
}
export interface ThemeCatalog {
    default: string;
    offered: ThemeSummary[];
}
export declare function fetchThemes(): Promise<ThemeCatalog>;
export interface ResolvedTheme {
    id: string;
    style: string;
    hasDark: boolean;
    fellBack: boolean;
}
export declare function resolveUiTheme(options: {
    themes: ServerThemes | null | undefined;
    userTheme: string | null | undefined;
    platform: ThemePlatform;
    level: number;
}): ResolvedTheme;
export declare function localizedThemeText(text: Record<string, string>, language: string): string;
