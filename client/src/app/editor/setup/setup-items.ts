/**
 * Setup dock data model.
 *
 * Every destination of the old Setup dialog is still here, with the same route
 * or dialog action underneath. Only the grouping, order and labels changed:
 *  - Design   : what changes how the project looks
 *  - Connect  : devices and external systems
 *  - Automate : logic that runs with the project
 *  - Access   : who can do what
 *  - System   : server, storage and maintenance
 */

export type SetupGroupId = 'design' | 'connect' | 'automate' | 'access' | 'system';

export interface SetupGroup {
    id: SetupGroupId;
    /** Material icon name used in the navigation rail */
    icon: string;
    /** i18n key of the rail label and group header */
    labelKey: string;
    /** i18n key of the group description shown when the group is selected */
    descKey: string;
}

export interface SetupItem {
    id: string;
    group: SetupGroupId;
    /** Material icon name, or a registered svgIcon when `svg` is true */
    icon: string;
    svg?: boolean;
    titleKey: string;
    descKey: string;
    /** Search synonyms that are not part of the visible title/description */
    keywords: string;
    /** Page destination, closed dock and routes exactly as before */
    route?: string;
    /** Dialog handled by SetupComponent, keeps the dock open behind it */
    dialog?: SetupDialogId;
    /** Dynamic badge source */
    badge?: 'views' | 'devices';
    /** Disabled while the app runs as a client of a server */
    clientOnly?: boolean;
}

export type SetupDialogId =
    | 'layout'
    | 'line-charts'
    | 'bar-charts'
    | 'repeater-data'
    | 'settings'
    | 'frontend-scripts';

export const SETUP_GROUPS: SetupGroup[] = [
    { id: 'design', icon: 'palette', labelKey: 'setup.group-design', descKey: 'setup.group-design-desc' },
    { id: 'connect', icon: 'lan', labelKey: 'setup.group-connect', descKey: 'setup.group-connect-desc' },
    { id: 'automate', icon: 'bolt', labelKey: 'setup.group-automate', descKey: 'setup.group-automate-desc' },
    { id: 'access', icon: 'lock', labelKey: 'setup.group-access', descKey: 'setup.group-access-desc' },
    { id: 'system', icon: 'settings', labelKey: 'setup.group-system', descKey: 'setup.group-system-desc' },
];

export const SETUP_ITEMS: SetupItem[] = [
    // ---------------------------------------------------------------- design
    {
        id: 'views', group: 'design', icon: 'view_module', badge: 'views',
        titleKey: 'dlg.setup-views', descKey: 'setup.desc-views',
        keywords: 'view page screen dashboard layout editor',
        route: '/editor',
    },
    {
        id: 'layout', group: 'design', icon: 'dashboard',
        titleKey: 'dlg.setup-layout', descKey: 'setup.desc-layout',
        keywords: 'menu header navbar navigation runtime',
        dialog: 'layout',
    },
    {
        id: 'line-charts', group: 'design', icon: 'show_chart',
        titleKey: 'dlg.setup-line-charts', descKey: 'setup.desc-line-charts',
        keywords: 'chart graph trend axis time series',
        dialog: 'line-charts',
    },
    {
        id: 'bar-charts', group: 'design', icon: 'bar_chart',
        titleKey: 'setup.item-bar-pie-charts', descKey: 'setup.desc-bar-charts',
        keywords: 'chart graph bar pie piechart',
        dialog: 'bar-charts',
    },
    {
        id: 'locations', group: 'design', icon: 'location_on',
        titleKey: 'dlg.setup-maps-locations', descKey: 'setup.desc-locations',
        keywords: 'map location marker gps position',
        route: '/mapsLocations',
    },
    {
        id: 'ar-markers', group: 'design', icon: 'view_in_ar',
        titleKey: 'dlg.setup-ar-markers', descKey: 'setup.desc-ar-markers',
        keywords: 'augmented reality ar anchor marker',
        route: '/arMarkers',
    },
    {
        id: 'repeater-data', group: 'design', icon: 'repeat_on',
        titleKey: 'dlg.setup-repeater-data', descKey: 'setup.desc-repeater-data',
        keywords: 'repeater json csv sql template list data source',
        dialog: 'repeater-data',
    },

    // --------------------------------------------------------------- connect
    {
        id: 'connections', group: 'connect', icon: 'lan', badge: 'devices',
        titleKey: 'dlg.setup-connections', descKey: 'setup.desc-connections',
        keywords: 'device plc modbus opc ua s7 mqtt bacnet snmp odbc redis api protocol',
        route: '/device',
    },
    {
        id: 'apikeys', group: 'connect', icon: 'vpn_key',
        titleKey: 'dlg.setup-apikeys', descKey: 'setup.desc-apikeys',
        keywords: 'api token key integration rest programmatic',
        route: '/apikeys',
    },

    // -------------------------------------------------------------- automate
    {
        id: 'alarms', group: 'automate', icon: 'warning_amber', clientOnly: true,
        titleKey: 'dlg.setup-alarms', descKey: 'setup.desc-alarms',
        keywords: 'alarm message threshold warning history events',
        route: '/messages',
    },
    {
        id: 'notifications', group: 'automate', icon: 'notifications_none', clientOnly: true,
        titleKey: 'dlg.setup-notifications', descKey: 'setup.desc-notifications',
        keywords: 'notification email webhook telegram chat sms delivery',
        route: '/notifications',
    },
    {
        id: 'scripts', group: 'automate', icon: 'code', clientOnly: true,
        titleKey: 'dlg.setup-scripts', descKey: 'setup.desc-scripts',
        keywords: 'script javascript server automation cron schedule',
        route: '/scripts',
    },
    {
        id: 'node-red', group: 'automate', icon: 'nodered-flows', svg: true,
        titleKey: 'dlg.setup-node-red-flows', descKey: 'setup.desc-node-red',
        keywords: 'node red nodered flow visual integration',
        route: '/flows',
    },
    {
        id: 'reports', group: 'automate', icon: 'content_paste', clientOnly: true,
        titleKey: 'dlg.setup-reports', descKey: 'setup.desc-reports',
        keywords: 'report pdf schedule shift print',
        route: '/reports',
    },
    {
        id: 'recipes', group: 'automate', icon: 'receipt',
        titleKey: 'dlg.setup-recipes', descKey: 'setup.desc-recipes',
        keywords: 'recipe parameter batch changeover',
        route: '/recipes',
    },

    // ---------------------------------------------------------------- access
    {
        id: 'users', group: 'access', icon: 'people', clientOnly: true,
        titleKey: 'dlg.setup-users', descKey: 'setup.desc-users',
        keywords: 'user account login sso oidc group authentication',
        route: '/users',
    },
    {
        id: 'roles', group: 'access', icon: 'groups', clientOnly: true,
        titleKey: 'dlg.setup-user-roles', descKey: 'setup.desc-roles',
        keywords: 'role permission group project access authorization',
        route: '/userRoles',
    },
    {
        id: 'frontend-scripts', group: 'access', icon: 'lock_open',
        titleKey: 'dlg.setup-client-access', descKey: 'setup.desc-frontend-scripts',
        keywords: 'client frontend script javascript widget view sandbox',
        dialog: 'frontend-scripts',
    },

    // ---------------------------------------------------------------- system
    {
        id: 'settings', group: 'system', icon: 'settings',
        titleKey: 'dlg.setup-settings', descKey: 'setup.desc-settings',
        keywords: 'setting storage postgres postgresql sqlite database backup security auth port server',
        dialog: 'settings',
    },
    {
        id: 'language', group: 'system', icon: 'language', clientOnly: true,
        titleKey: 'dlg.setup-language', descKey: 'setup.desc-language',
        keywords: 'language translation i18n locale text',
        route: '/language',
    },
    {
        id: 'plugins', group: 'system', icon: 'extension', clientOnly: true,
        titleKey: 'dlg.setup-plugins', descKey: 'setup.desc-plugins',
        keywords: 'plugin extension module addon',
        route: '/plugins',
    },
    {
        id: 'logs', group: 'system', icon: 'assignment', clientOnly: true,
        titleKey: 'dlg.setup-logs', descKey: 'setup.desc-logs',
        keywords: 'log audit error debug trace runtime',
        route: '/logs',
    },
];
