/**
 * Live values of the tags shown in the device list. They are kept apart from the project's Tag objects:
 * written into the tags they were saved with the project, and a stale value with its old timestamp was
 * shown again after a restart as if it were live.
 */

export interface TagLiveValue {
    value: any;
    timestamp: any;
    quality: any;
    error: any;
}

const LIVE_COLUMNS = ['value', 'timestamp', 'quality', 'warning'];

/**
 * Value used to sort a column of the device list: the live columns from the live values, the others from the tag
 */
export function tagSortValue(tag: any, column: string, live: Record<string, TagLiveValue>): any {
    if (LIVE_COLUMNS.includes(column)) {
        const current = tag ? live[tag.id] : undefined;
        const field = column === 'warning' ? 'error' : column;
        const value = current ? current[field] : undefined;
        return value === undefined || value === null ? '' : value;
    }
    const value = tag ? tag[column] : undefined;
    return value === undefined || value === null ? '' : value;
}
