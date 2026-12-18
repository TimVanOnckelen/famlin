export interface NavLink {
    id: string;
    label: string;
    url: string;
    icon: string;
    openIn: 'browser' | 'app';
}
export declare function fetchNavLinks(): Promise<NavLink[]>;
