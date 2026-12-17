import { Component, Output, EventEmitter, inject } from '@angular/core';
import { GraphSource, GraphRangeType, GraphDateGroupType } from '../../../../_models/graph';
import { ChartOptions, GridLineOptions, ChartType } from 'chart.js';
import { DaqQuery, IDateRange } from '../../../../_models/hmi';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { Subject, interval } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ChartRangeConverter, ChartRangeType } from '../../../../_models/chart';
import { REPORT_MIN_REFRESH_SEC, ReportSource } from '../../../../_models/report-source';
import { ReportDataService } from '../../../../_services/report-data.service';
import { DaterangeDialogComponent } from '../../../../gui-helpers/daterange-dialog/daterange-dialog.component';

@Component({
    template: ''
})
export class GraphBaseComponent {
    @Output() onReload: EventEmitter<DaqQuery> = new EventEmitter();

    id: string;
    isEditor: boolean;
    public static VerticalBarChartType: ChartType = 'bar';
    public static PieChartType: ChartType = 'pie';

    /** bSCADA: the Repeater data line the graph draws instead of its tags (spec 028) */
    report: ReportSource = null;
    reportItem: Record<string, any> = null;
    reportNote = '';
    reportNoteWarn = false;
    reportRangeTypes = ChartRangeType;
    reportRangeKey: string = null;
    reportRange: { from: number; to: number } = null;
    reloadActive = false;
    /** when the last load started (ms): the start triggers (options, refresh timer) load once */
    protected reportLoadedAt = 0;
    protected reportLoad$ = new Subject<void>();
    protected reportStop$ = new Subject<void>();
    protected reportDataService = inject(ReportDataService, { optional: true });
    protected dialog = inject(MatDialog, { optional: true });
    protected translateService = inject(TranslateService, { optional: true });

    init? (title: string, property: any, sources?: GraphSource[]): void;
    setOptions? (options: any): void;
    setValue?(sigid: string, timestamp: any, sigvalue: any): void;
    setValues?(sigsid: string[], sigsvalues: any): void;
    isOffline(): boolean { return false; }

    /**
     * bSCADA: draw the rows of a Repeater data line (spec 028): one bar (or slice) per row, for the period of the
     * toolbar. Call before setOptions; the graph loads its rows itself.
     * @param item the fields of the Repeater item or of the view, parameters of the line
     */
    setReport(source: ReportSource, item?: Record<string, any>) {
        this.report = source;
        this.reportItem = item || null;
        this.reportStop$.next();
        if (this.isEditor) {
            this.setReportDemo();
            return;
        }
        const seconds = Number(source.refreshSec) || 0;
        if (seconds > 0) {
            interval(Math.max(REPORT_MIN_REFRESH_SEC, seconds) * 1000).pipe(
                takeUntil(this.reportStop$)
            ).subscribe(() => this.loadReport());
        }
    }

    /** the label of the period of the toolbar */
    reportRangeLabel(): string {
        if (!this.reportRangeKey) {
            return 'report.range-custom';
        }
        return ChartRangeType[this.reportRangeKey] || this.reportRangeKey;
    }

    /** a period of the menu: the last hours up to now */
    onReportRange(key: string) {
        if (this.isEditor || !this.report) {
            return;
        }
        this.reportRangeKey = key;
        this.reportRange = null;
        this.loadReport();
    }

    /** a period chosen in the date range dialog */
    onReportDateRange() {
        if (this.isEditor || !this.report || !this.dialog) {
            return;
        }
        this.dialog.open(DaterangeDialogComponent, {
            panelClass: 'light-dialog-container'
        }).afterClosed().subscribe((dateRange: IDateRange) => {
            if (dateRange) {
                this.reportRangeKey = null;
                this.reportRange = { from: dateRange.start, to: dateRange.end };
                this.loadReport();
            }
        });
    }

    /** an automatic load (view start, options set): skipped when one started less than a second ago */
    requestReportLoad() {
        if (Date.now() - this.reportLoadedAt < 1000) {
            return;
        }
        this.loadReport();
    }

    /** load the rows of the line for the period; the figures drawn stay until the answer */
    loadReport(user?: boolean) {
        if (!this.report || this.isEditor || !this.reportDataService) {
            return;
        }
        this.reportLoadedAt = Date.now();
        const range = this.reportPeriod();
        this.reportLoad$.next();
        if (user) {
            this.reloadActive = true;
        }
        this.reportDataService.load(this.report, range.from, range.to, this.reportItem).pipe(
            takeUntil(this.reportLoad$),
            takeUntil(this.reportStop$)
        ).subscribe(result => {
            this.reloadActive = false;
            if (result.error) {
                this.setReportNote(this.reportErrorText(result.error), true);
                return;
            }
            const skipped = this.setReportRows(result.rows);
            const notes = [];
            if (result.cut) {
                notes.push(this.instant('report.note-cut', { value: result.count }));
            }
            if (skipped) {
                notes.push(this.instant('report.note-skipped', { value: skipped }));
            }
            this.setReportNote(notes.join('\n'), result.cut);
        });
    }

    /** the period of the next load: the chosen dates, else the menu period up to now (default: the last day) */
    reportPeriod(): { from: number; to: number } {
        if (this.reportRange) {
            return { ...this.reportRange };
        }
        if (!this.reportRangeKey) {
            this.reportRangeKey = this.initialReportRange();
        }
        const to = Date.now();
        return { from: to - ChartRangeConverter.ChartRangeToHours(<ChartRangeType>this.reportRangeKey) * 60 * 60 * 1000, to };
    }

    /** draw the rows, answer how many were left out (set by the bar and the pie) */
    protected setReportRows(rows: any[]): number {
        return 0;
    }

    /** sample figures in the editor (set by the bar and the pie) */
    protected setReportDemo() {
    }

    /** the period of the menu at start: the graph's last range when the menu has it, else the last day */
    protected initialReportRange(lastRange?: string): string {
        return (lastRange && ChartRangeType[lastRange]) ? lastRange : 'last1d';
    }

    protected stopReport() {
        this.reportLoad$.next();
        this.reportStop$.next();
        this.reportStop$.complete();
    }

    protected roundReport(value: number | null, decimals?: number): number | null {
        if (value === null || value === undefined || !Number.isFinite(decimals) || decimals < 0) {
            return value;
        }
        return Number(value.toFixed(decimals));
    }

    private setReportNote(text: string, warn: boolean) {
        this.reportNote = text || '';
        this.reportNoteWarn = !!text && warn;
    }

    private reportErrorText(error: string): string {
        const key = { 'not-allowed': 'report.error-not-allowed', 'timeout': 'report.error-timeout', 'not-found': 'report.error-not-found' }[error];
        return key ? this.instant(key) : error;
    }

    private instant(key: string, params?: any): string {
        return this.translateService ? this.translateService.instant(key, params) : key;
    }

    public static getGridLines(options: GraphOptions): GridLineOptions {
        let result = <GridLineOptions>{ display: options.gridLinesShow };
        if (options.gridLinesColor) {
            result.color = options.gridLinesColor;
            //result.zeroLineColor = options.gridLinesColor;
        }
        return result;
    }

    public static getTitle(options: GraphOptions, title: string): string | string[] {
        if (title) {
            options.plugins.title.text = title;
        }
        return options.plugins.title.text;
    }
}

export enum GraphThemeType {
    customise = 'customise',
    dark = 'dark',
    light = 'light'
}

export interface GraphOptions extends ChartOptions {
    panel?: { height: number; width: number };
    type?: ChartType;
    theme?: string;
    offline?: boolean;
    decimals?: number;
    lastRange?: GraphRangeType;
    dateGroup?: GraphDateGroupType;
    borderWidth?: number;
    gridLinesShow?: boolean;
    gridLinesColor?: string;
    plugins?: any;
    scales?: any;
    backgroundColor?: string;
}
