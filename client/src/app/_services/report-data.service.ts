import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';

import { EndPointApi } from '../_helpers/endpointapi';
import { RepeaterDataLine, RepeaterUtils } from '../_models/repeater';
import { REPORT_BROWSER_MAX_ROWS, ReportRows, ReportSource } from '../_models/report-source';
import { itemParams, substituteUrl, urlValues } from '../_helpers/report-rows';
import { ProjectService } from './project.service';

/**
 * bSCADA: the rows of the Repeater data line of a Chart or Graph (spec 028, design §2.3).
 * DB lines and URL lines loaded by the server: POST /api/daq/repeater/rows (the server binds the period and the item
 * fields); URL lines loaded by the browser: the URL with the same values, loaded here.
 */
@Injectable({
    providedIn: 'root'
})
export class ReportDataService {

    constructor(private http: HttpClient,
        private projectService: ProjectService) {
    }

    /** the line of a source in the project (null if gone) */
    getLine(source: ReportSource): RepeaterDataLine | null {
        const repeater = this.projectService.getRepeater?.(source?.repeater);
        return repeater?.lines?.find(line => line.id === source.line) ?? null;
    }

    /**
     * Load the rows of the source for the period (ms) and the item (placeholder values '@name' or fields)
     */
    load(source: ReportSource, from: number, to: number, item?: Record<string, any> | null): Observable<ReportRows> {
        const line = this.getLine(source);
        if (!line) {
            return of(<ReportRows>{ rows: [], count: 0, cut: false, error: 'not-found' });
        }
        if (RepeaterUtils.isDb(line) || RepeaterUtils.isServerUrl(line)) {
            const body = { repeater: source.repeater, line: source.line, from, to, item: itemParams(item) };
            return this.http.post<ReportRows>(EndPointApi.getURL() + '/api/daq/repeater/rows', body).pipe(
                map(result => <ReportRows>{ rows: result?.rows || [], count: result?.count ?? (result?.rows || []).length, cut: !!result?.cut }),
                catchError(err => of(ReportDataService.errorRows(err)))
            );
        }
        const url = substituteUrl(line.url, urlValues(from, to, item || {}));
        return RepeaterUtils.getItems({ ...line, url }).pipe(
            map(items => ReportDataService.browserRows(items)),
            catchError(err => of(ReportDataService.errorRows(err)))
        );
    }

    /** the items of a URL line loaded by the browser, cut like the server does */
    static browserRows(items: any): ReportRows {
        const list = Array.isArray(items) ? items : [];
        const cut = list.length > REPORT_BROWSER_MAX_ROWS;
        const rows = cut ? list.slice(0, REPORT_BROWSER_MAX_ROWS) : list;
        return { rows, count: rows.length, cut };
    }

    /** an error answer as rows: 403 -> not-allowed, 504 -> timeout, else the message */
    static errorRows(err: any): ReportRows {
        const status = err?.status;
        const error = status === 403 ? 'not-allowed' : status === 504 ? 'timeout'
            : (err?.error?.message || err?.message || String(err || 'error'));
        return { rows: [], count: 0, cut: false, error };
    }
}
