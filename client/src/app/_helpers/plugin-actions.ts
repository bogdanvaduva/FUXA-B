// bSCADA: spec 029 (ADR-005): the Install / Update action of a plugin card on the Plugins page

/** the plugin group of the report chart image (chart.js + chartjs-node-canvas, installed and updated together) */
export const CHART_REPORT_GROUP = 'chart-report';

interface PluginState {
    current?: string;
    dinamic?: boolean;
    outdated?: boolean;
    working?: boolean;
}

/** installed at an older major version than the server's list: the card offers Update */
export function pluginNeedsUpdate(plugin: PluginState): boolean {
    return !!plugin?.current?.length && !!plugin.outdated;
}

/** the Install / Update button is enabled: a dynamic plugin not installed, or installed and outdated */
export function pluginInstallEnabled(plugin: PluginState): boolean {
    if (!plugin || plugin.working || !plugin.dinamic) {
        return false;
    }
    return !plugin.current?.length || pluginNeedsUpdate(plugin);
}
