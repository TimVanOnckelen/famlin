export type MapProvider = 'openstreetmap' | 'custom' | 'off';
export interface MapConfig {
    provider: MapProvider;
    tileUrl: string | null;
    attribution: string | null;
    geocodingUrl: string | null;
}
export declare const DEFAULT_MAP_CONFIG: MapConfig;
export declare function fetchMapConfig(): Promise<MapConfig>;
export declare function openStreetMapLink(config: MapConfig, latitude: number, longitude: number): string | null;
