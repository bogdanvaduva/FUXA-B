/**
 * The 'device-values' message of the server (docs/specs/021-horizontal-scaling, ADR-006):
 * { id, values: [...] } for one device, or { batch: [{ id, values: [...] }] } for all the devices
 * of a grouping window (sent to the clients that connect with the query vb=1).
 */

export interface DeviceTagValue {
    id: string;
    value: any;
    timestamp: any;
    quality: any;
}

/** The query flag that asks the server for batched messages */
export const DEVICE_VALUES_BATCH_QUERY = 'vb';

/**
 * The tag values of a message, in the order they were sent
 */
export function deviceValuesOf(message: any): DeviceTagValue[] {
    if (!message) {
        return [];
    }
    if (Array.isArray(message.batch)) {
        const result: DeviceTagValue[] = [];
        for (const device of message.batch) {
            if (device && Array.isArray(device.values)) {
                result.push(...device.values);
            }
        }
        return result;
    }
    return Array.isArray(message.values) ? message.values : [];
}
