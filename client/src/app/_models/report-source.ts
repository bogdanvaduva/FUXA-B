/**
 * bSCADA: a Line chart or Bar & Pie chart fed by the rows of a Repeater data line (spec 028, data-model §1).
 * Stored as `source` of the chart / graph definition; absent = the tags of its lines (as before).
 */
export interface ReportSource {
    type: 'repeater';
    /** id of the Repeater data set */
    repeater: string;
    /** id of its line */
    line: string;
    /** column of the axis: a time for a Chart, a label for a Graph */
    axis: string;
    /** column whose values split the values into series */
    series?: string;
    /** the numeric columns drawn, at least one */
    values: ReportValueColumn[];
    /** reload every N seconds (0 / absent: no timer, else at least 10) */
    refreshSec?: number;
}

export interface ReportValueColumn {
    column: string;
    label?: string;
    color?: string;
    fill?: string;
    /** Chart only, 1-4 */
    yaxis?: number;
}

/** the answer of a load (data-model §6) */
export interface ReportRows {
    rows: any[];
    count: number;
    cut: boolean;
    /** 'not-allowed', 'timeout' or the message of the error */
    error?: string;
}

export const REPORT_SOURCE_TYPE = 'repeater';
export const REPORT_MIN_REFRESH_SEC = 10;
/** the rows a browser load keeps (URL lines loaded by the browser), as the server default */
export const REPORT_BROWSER_MAX_ROWS = 10000;

export function isReportSource(source: any): source is ReportSource {
    return !!source && source.type === REPORT_SOURCE_TYPE && typeof source.repeater === 'string' && typeof source.line === 'string'
        && Array.isArray(source.values) && source.values.length > 0;
}
