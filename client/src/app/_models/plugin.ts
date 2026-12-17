export class Plugin {
    name: string;
    type: PluginType | PluginGroupType;
    version: string;
    current: string;
    status: string;
    pkg: boolean;
    dinamic: boolean;
    group: string;
    canRemove: boolean;
    /** version recorded in the project store list, '' when not listed (spec 018) */
    recorded?: string;
    /** last failed installation from the project store list on this server (spec 018) */
    installError?: string;
    /** installed at an older major version than the server's list: the Plugins page offers Update (spec 029) */
    outdated?: boolean;
}

export enum PluginType {
    OPCUA = 'OPCUA',
    BACnet = 'BACnet',
    Modbus = 'Modbus',
    Raspberry = 'Raspberry',
    SiemensS7 = 'SiemensS7',
    EthernetIP = 'EthernetIP',
    GenericEthernetIP = 'GenericEthernetIP',
    OmronEthernetIP = 'OmronEthernetIP',
    MELSEC = 'MELSEC',
    REDIS = 'REDIS',
    SNMP = 'SNMP'
}

export enum PluginGroupType {
    Chart = 'Chart',
    Service = 'Service'
}
