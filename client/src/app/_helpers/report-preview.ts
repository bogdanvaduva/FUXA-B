/**
 * bSCADA: the chart items of the report editor's preview (spec 029). Pure functions, no Angular: tested with
 * node (client/test/report-editor-preview.test.cjs). The notes have the style of the server's PDF
 * (server/runtime/jobs/report.js _getChartContent).
 */

/** answer of GET /api/resources/generateImage with notes=1 */
export interface ChartPreview {
    image: string | null;
    notes: string[];
}

/** the cache key of a chart item's preview: a Repeater data chart draws the rows of the item's period */
export function chartPreviewKey(item: { chart?: { id?: string }; range?: string }): string | null {
    return item?.chart?.id ? `${item.chart.id}|${item.range || ''}` : null;
}

/** the pdfmake content of a chart item: the image (if any) and a text line per note */
export function chartPreviewContent(item: { width?: number; height?: number; size?: number; align?: string },
                                    preview: ChartPreview | null | undefined): any[] {
    const content: any[] = [];
    if (!preview) {
        return content;
    }
    if (preview.image) {
        content.push({
            image: `data:image/png;base64,${preview.image}`,
            // if you specify both width and height - image will be stretched
            width: item.width || 500,
            height: item.height || 350,
        });
    }
    const fontSize = Math.max(6, (Number(item.size) || 14) - 2);
    (preview.notes || []).forEach(note => content.push({ text: note, style: [{ fontSize, color: '#aa3333', alignment: item.align || 'left' }] }));
    return content;
}

/** the report period of the items with a period (tables, alarms and charts) follows the report's scheduling */
export function applySchedulingRange(items: { type: string; range?: string }[], scheduling: string, types: string[]): void {
    (items || []).forEach(item => {
        if (types.includes(item.type)) {
            item.range = scheduling;
        }
    });
}

/** the data set and line names of a chart definition with Repeater data, for the chart item dialog */
export function chartSourceNames(chart: { source?: { type?: string; repeater?: string; line?: string } } | null | undefined,
                                 repeaters: { id: string; name?: string; lines?: { id: string; name?: string }[] }[]): { repeater: string; line: string } | null {
    const source = chart?.source;
    if (!source || source.type !== 'repeater') {
        return null;
    }
    const repeater = (repeaters || []).find(r => r.id === source.repeater);
    const line = repeater?.lines?.find(l => l.id === source.line);
    return { repeater: repeater?.name || source.repeater || '', line: line?.name || source.line || '' };
}
