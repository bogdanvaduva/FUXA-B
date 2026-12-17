import { Component, Inject, OnInit } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';

import { ProjectService } from '../../_services/project.service';
import { ReportDataService } from '../../_services/report-data.service';
import { RepeaterData, RepeaterDataLine, RepeaterUtils } from '../../_models/repeater';
import { REPORT_MIN_REFRESH_SEC, REPORT_SOURCE_TYPE, ReportSource, ReportValueColumn } from '../../_models/report-source';
import { REPORT_PALETTE, cleanReportSource, columnsOf } from '../../_helpers/report-rows';
import { Utils } from '../../_helpers/utils';

/**
 * bSCADA: the data source of a Line chart or of a Bar & Pie chart (spec 028, design §2.7): the tags of its lines
 * (as before) or the rows of a Repeater data line (axis column, series column, value columns)
 */
@Component({
    selector: 'app-report-source',
    templateUrl: './report-source.component.html',
    styleUrls: ['./report-source.component.scss']
})
export class ReportSourceComponent implements OnInit {

    kind: 'tags' | 'repeater' = 'tags';
    repeaters: RepeaterData[] = [];
    form: ReportSource;
    columns: string[] = [];
    params: string[] = [];
    loading = false;
    loadError = '';
    loadCount: number = null;
    errors: string[] = [];
    defaultColor = Utils.defaultColor;
    yaxisList = [1, 2, 3, 4];
    minRefresh = REPORT_MIN_REFRESH_SEC;

    constructor(
        public dialogRef: MatDialogRef<ReportSourceComponent>,
        @Inject(MAT_DIALOG_DATA) public data: ReportSourceData,
        private projectService: ProjectService,
        private reportDataService: ReportDataService) {
    }

    ngOnInit() {
        this.repeaters = this.projectService.getRepeaters() || [];
        if (this.data?.source) {
            this.kind = 'repeater';
            this.form = JSON.parse(JSON.stringify(this.data.source));
        } else {
            this.form = <ReportSource>{ type: REPORT_SOURCE_TYPE, repeater: '', line: '', axis: '', values: [] };
            this.onAddValue();
        }
    }

    get lines(): RepeaterDataLine[] {
        return this.repeaters.find(repeater => repeater.id === this.form.repeater)?.lines || [];
    }

    get line(): RepeaterDataLine {
        return this.lines.find(line => line.id === this.form.line) || null;
    }

    /** 'db', 'server' (URL loaded by the server) or 'url' (loaded by the browser) */
    lineType(line: RepeaterDataLine): string {
        if (!line) {
            return '';
        }
        return RepeaterUtils.isDb(line) ? 'db' : RepeaterUtils.isServerUrl(line) ? 'server' : 'url';
    }

    onRepeaterChanged() {
        this.form.line = this.lines.length === 1 ? this.lines[0].id : '';
        this.onLineChanged();
    }

    onLineChanged() {
        this.columns = [];
        this.params = [];
        this.loadError = '';
        this.loadCount = null;
    }

    /** the columns of the line's rows for the last 24 h, and the parameters of its SQL */
    onLoadColumns() {
        const line = this.line;
        if (!line) {
            return;
        }
        this.onLineChanged();
        this.loading = true;
        if (RepeaterUtils.isDb(line)) {
            RepeaterUtils.testSql(line.daq, line.sql, true).subscribe(result => {
                this.loading = false;
                this.loadCount = result?.count ?? 0;
                this.params = result?.params || [];
                this.columns = columnsOf(result?.rows);
            }, err => {
                this.loading = false;
                this.loadError = err?.error?.message || err?.message || String(err);
            });
            return;
        }
        const to = Date.now();
        this.reportDataService.load(this.form, to - 24 * 3600 * 1000, to, null).subscribe(result => {
            this.loading = false;
            if (result.error) {
                this.loadError = result.error;
                return;
            }
            this.loadCount = result.count;
            this.columns = columnsOf(result.rows);
        });
    }

    onAddValue() {
        const used = this.form.values.map(v => v.color);
        const color = REPORT_PALETTE.find(c => !used.includes(c)) || REPORT_PALETTE[0];
        this.form.values.push(<ReportValueColumn>{ column: '', label: '', color, fill: this.data?.chart ? undefined : color, yaxis: 1 });
    }

    onRemoveValue(index: number) {
        this.form.values.splice(index, 1);
    }

    onNoClick(): void {
        this.dialogRef.close();
    }

    onOkClick(): void {
        if (this.kind === 'tags') {
            this.dialogRef.close(<ReportSourceResult>{ source: null });
            return;
        }
        const clean = cleanReportSource(this.form, !!this.data?.chart);
        this.errors = clean.errors;
        if (!this.errors.length) {
            this.dialogRef.close(<ReportSourceResult>{ source: clean.source });
        }
    }
}

export interface ReportSourceData {
    /** the source of the definition (absent: tags) */
    source?: ReportSource;
    /** a Line chart (y-axis per value column), else a Bar & Pie chart */
    chart: boolean;
    /** opened from a pie: the hint says a pie draws only the first value column */
    pie?: boolean;
    name?: string;
}

export interface ReportSourceResult {
    /** null: the tags of the lines (no source) */
    source: ReportSource | null;
}
