
import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { catchError, defer, finalize, from, map, Observable, of, switchMap, tap, throwError } from 'rxjs';

import { EndPointApi } from '../../_helpers/endpointapi';
import { RuntimeProject } from '../../_helpers/runtime-project';
import { revisionKey } from '../../_helpers/project-revisions';
import { ProjectData, ProjectDataCmdType, UploadFile } from '../../_models/project';
import { ResourceStorageService } from './resource-storage.service';
import { AlarmQuery, AlarmBaseType, AlarmsFilter } from '../../_models/alarm';
import { DaqQuery, View } from '../../_models/hmi';
import { CommanType } from '../command.service';
import { Report, ReportFile, ReportsQuery } from '../../_models/report';
import { ToastrService } from 'ngx-toastr';
import { TranslateService } from '@ngx-translate/core';
import { Role } from '../../_models/user';
import { ApiKey } from '../../_models/apikey';

@Injectable()
export class ResWebApiService implements ResourceStorageService {

    public endPointConfig = EndPointApi.getURL();
    public onRefreshProject!: () => boolean;
    /** revision of each project item the editor loaded: a save sends it (docs/specs/003-editing-together) */
    private revisions = new Map<string, string>();
    private conflictToastShown = false;
    /** bSCADA: the save of each project item still waiting for its answer, by revision key: the next save of the
     *  same item waits for it, so it is sent with the revision that save returned (otherwise two quick saves
     *  of a view both send the old revision and the second is refused as changed by another user) */
    private saving = new Map<string, Promise<void>>();

    constructor(
        private http: HttpClient,
        private translateService: TranslateService,
        private toastr: ToastrService) {
    }

    init(): boolean {
        return true;
    }

    getDemoProject(): Observable<any> {
        return this.http.get<any>('./assets/project.demo.fuxap', {});
    }

    getStorageProject(loadFull = false): Observable<any> {
        const params: { [key: string]: string } = (loadFull || EndPointApi.getAppPath().startsWith('/editor')) ? {} : { views: 'lazy' };
        const project = RuntimeProject.get();
        if (project) {
            params.projectId = project;
        }
        const request = this.http.get<any>(this.endPointConfig + '/api/project', { params });
        if (!EndPointApi.getAppPath().startsWith('/editor')) {
            return request;
        }
        // the editor saves with the revisions of what it loaded
        return request.pipe(switchMap(prj => this.loadRevisions().pipe(map(() => prj))));
    }

    /**
     * Load the revisions of the project items; an older server without revisions: no check
     */
    loadRevisions(): Observable<void> {
        // Skip-Error: a 401 here (not signed in yet) must not sign out and reload the project, which would load the
        // revisions again: an endless loop that uses up the API rate limit and then blocks the sign-in
        const headers = new HttpHeaders({ 'Skip-Error': 'true' });
        return this.http.get<{ revisions: { [key: string]: string } }>(this.endPointConfig + '/api/project/revisions', { headers }).pipe(
            map(result => {
                this.revisions = new Map(Object.entries(result?.revisions || {}));
                this.conflictToastShown = false;
            }),
            catchError(() => {
                this.revisions.clear();
                return of(undefined);
            })
        );
    }

    getStorageView(id: string): Observable<View> {
        const project = RuntimeProject.get();
        const options = project ? { params: { projectId: project } } : {};
        return this.http.get<View>(this.endPointConfig + `/api/project/view/${encodeURIComponent(id)}`, options);
    }

    getStorageViewVisibility(id: string): Observable<any> {
        const project = RuntimeProject.get();
        const options = project ? { params: { projectId: project } } : {};
        return this.http.get<any>(this.endPointConfig + `/api/project/view/${encodeURIComponent(id)}/visibility`, options);
    }

    setServerProject(prj: ProjectData) {
        // let header = new HttpHeaders();
        // header.append("Access-Control-Allow-Origin", "*");
        // header.append("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept");
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        // the whole project is replaced: the revisions of the editor are outdated
        return this.http.post<ProjectData>(this.endPointConfig + '/api/project', prj, { headers: header }).pipe(
            tap(() => {
                if (EndPointApi.getAppPath().startsWith('/editor')) {
                    this.loadRevisions().subscribe();
                }
            })
        );
    }

    setServerProjectData(cmd: ProjectDataCmdType, data: any) {
        const key = revisionKey(cmd, data);
        if (!key) {
            return this.postProjectData(cmd, data, key);
        }
        return defer(() => {
            const before = this.saving.get(key) || Promise.resolve();
            let release: () => void;
            const mine = new Promise<void>(resolve => release = resolve);
            const tail = before.then(() => mine);
            this.saving.set(key, tail);
            return from(before).pipe(
                switchMap(() => this.postProjectData(cmd, data, key)),
                finalize(() => {
                    release();
                    if (this.saving.get(key) === tail) {
                        this.saving.delete(key);
                    }
                })
            );
        });
    }

    /**
     * Send one save with the revision known when it is sent, and keep the revision of the answer
     */
    private postProjectData(cmd: ProjectDataCmdType, data: any, key: string | null) {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        let params: { cmd: ProjectDataCmdType; data: any; rev?: string } = { cmd: cmd, data: data };
        if (key && this.revisions.has(key)) {
            params.rev = this.revisions.get(key);
        }
        return this.http.post<any>(this.endPointConfig + '/api/projectData', params, { headers: header }).pipe(
            tap(result => {
                if (key && typeof result?.rev === 'string') {
                    if (result.rev) {
                        this.revisions.set(key, result.rev);
                    } else {
                        this.revisions.delete(key);
                    }
                }
            }),
            catchError(err => {
                if (err?.status === 409) {
                    this.onSaveConflict(data?.name || err?.error?.key || key);
                }
                return throwError(() => err);
            })
        );
    }

    /**
     * Saved by someone else since this editor loaded it: not saved, offer to reload
     */
    private onSaveConflict(name: string) {
        if (this.conflictToastShown) {
            return;
        }
        this.conflictToastShown = true;
        const msg = this.translateService.instant('msg.project-save-conflict', { name: name });
        const toast = this.toastr.error(msg, '', { disableTimeOut: true, closeButton: true, tapToDismiss: true });
        toast?.onTap?.subscribe(() => location.reload());
    }

    uploadFile(resource: any, destination?: string): Observable<UploadFile> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        let params = { resource, destination };
        return this.http.post<any>(this.endPointConfig + '/api/upload', params, { headers: header });
    }

    getDeviceSecurity(id: string): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        let params = { query: 'security', name: id };
        return this.http.get<any>(this.endPointConfig + '/api/device', { headers: header, params: params });
    }

    setDeviceSecurity(id: string, value: string): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        let params = { query: 'security', name: id, value: value };
        return this.http.post<any>(this.endPointConfig + '/api/device', { headers: header, params: params });
    }

    getAlarmsValues(alarmFilter?: AlarmsFilter): Observable<AlarmBaseType[]> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        let params = new HttpParams({ fromObject: RuntimeProject.query() });
        if (alarmFilter) {
            params = params.set('filter', JSON.stringify(alarmFilter));
        }
        return this.http.get<AlarmBaseType[]>(this.endPointConfig + '/api/alarms', { headers: header, params });
    }

    getAlarmsHistory(query: AlarmQuery): Observable<AlarmBaseType[]> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        const requestOptions: Object = {
            /* other options here */
            headers: header,
            params: {
                start: query.start.getTime(),
                end: query.end.getTime(),
                ...RuntimeProject.query()
            },
            observe: 'response'
        };
        return this.http.get<AlarmBaseType[]>(this.endPointConfig + '/api/alarmsHistory', requestOptions).pipe(
            switchMap((response: any) => {
                if (response.body === null || response.body === undefined) {
                  return of([]);
                }
                return of(response.body);
            }),
            map((body: AlarmBaseType[]) => body)
        );
        // // let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        // let params = { query: JSON.stringify(query) };
        // return this.http.get<any>(this.endPointConfig + '/api/alarmsHistory', { headers: header, params: params });
    }

    setAlarmAck(name: string): Observable<any> {
        return new Observable((observer) => {
            let header = new HttpHeaders({ 'Content-Type': 'application/json' });
            this.http.post<any>(this.endPointConfig + '/api/alarmack', { headers: header, params: name }, { params: RuntimeProject.query() }).subscribe(result => {
                observer.next(null);
            }, err => {
                observer.error(err);
            });
        });
    }

    checkServer(): Observable<any> {
        return this.http.get<any>(this.endPointConfig + '/api/settings');
    }

    //#region Multi-project support
    getProjects(): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        return this.http.get<any>(this.endPointConfig + '/api/projects', { headers: header });
    }

    createProject(name: string, title: string, mode: string): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        return this.http.post<any>(this.endPointConfig + '/api/projects', { name, title, mode }, { headers: header });
    }

    openProject(name: string): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        return this.http.post<any>(this.endPointConfig + `/api/projects/${encodeURIComponent(name)}/open`, {}, { headers: header });
    }

    renameProject(name: string, newName: string, title: string): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        return this.http.put<any>(this.endPointConfig + `/api/projects/${encodeURIComponent(name)}`, { name: newName, title: title }, { headers: header });
    }

    deleteProject(name: string): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        return this.http.delete<any>(this.endPointConfig + `/api/projects/${encodeURIComponent(name)}`, { headers: header });
    }

    setProjectPermission(name: string, permission: any): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        return this.http.put<any>(this.endPointConfig + `/api/projects/${encodeURIComponent(name)}/permission`, { permission: permission }, { headers: header });
    }
    //#endregion

    getAppId() {
        return ResourceStorageService.prjresource;
    }

    getDaqValues(query: DaqQuery): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        let params = { query: JSON.stringify(query) };
        return this.http.get<any>(this.endPointConfig + '/api/daq', { headers: header, params });
    }

    getSchedulerData(id: string): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        let params = { id: id, ...RuntimeProject.query() };
        return this.http.get<any>(this.endPointConfig + '/api/scheduler', { headers: header, params });
    }

    setSchedulerData(id: string, data: any): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        return this.http.post<any>(this.endPointConfig + '/api/scheduler', { id: id, data: data }, { headers: header, params: RuntimeProject.query() });
    }

    deleteSchedulerData(id: string): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        let params = { id: id, ...RuntimeProject.query() };
        return this.http.delete<any>(this.endPointConfig + '/api/scheduler', { headers: header, params });
    }

    getTagsValues(tagsIds: string[], sourceScriptName?: string): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        let params = {
            ids: JSON.stringify(tagsIds),
            ...(sourceScriptName !== undefined ? { sourceScriptName } : {})
        };
        return this.http.get<any>(this.endPointConfig + '/api/getTagValue', { headers: header, params });
    }

    runSysFunction(functionName: string, parameters?: any): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        let params = { functionName: functionName, parameters: parameters };
        return this.http.post<any>(this.endPointConfig + '/api/runSysFunction', { headers: header, params: params }, { params: RuntimeProject.query() });
    }

    heartbeat(activity: boolean): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        return this.http.post<any>(this.endPointConfig + '/api/heartbeat', { headers: header, params: activity });
    }

    downloadFile(fileName: string, type: CommanType): Observable<Blob> {
        let header = new HttpHeaders({ 'Content-Type': 'application/pdf' });
        let params = {
            cmd: type,
            name: fileName,
        };
        return this.http.get(this.endPointConfig + '/api/download', { headers: header, params: params, responseType: 'blob' });
    }

    getRoles(): Observable<Role[]> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        return this.http.get<Role[]>(this.endPointConfig + '/api/roles', { headers: header });
    }

    setRoles(roles: Role[]): Observable<any> {
        return new Observable((observer) => {
            let header = new HttpHeaders({ 'Content-Type': 'application/json' });
            this.http.post<Role[]>(this.endPointConfig + '/api/roles', { headers: header, params: roles }).subscribe(result => {
                observer.next(null);
            }, err => {
                observer.error(err);
            });
        });
    }

    removeRoles(roles: Role[]): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        return this.http.delete<any>(this.endPointConfig + '/api/roles', { headers: header, params: { roles:  JSON.stringify(roles) } });
    }

    getApiKeys(): Observable<ApiKey[]> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        return this.http.get<ApiKey[]>(this.endPointConfig + '/api/apikeys', { headers: header });
    }

    setApiKeys(apikeys: ApiKey[]): Observable<any> {
        return new Observable((observer) => {
            let header = new HttpHeaders({ 'Content-Type': 'application/json' });
            this.http.post<ApiKey[]>(this.endPointConfig + '/api/apikeys', { headers: header, params: apikeys }).subscribe(result => {
                observer.next(null);
            }, err => {
                observer.error(err);
            });
        });
    }

    removeApiKeys(apikeys: ApiKey[]): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        return this.http.delete<any>(this.endPointConfig + '/api/apikeys', { headers: header, params: { apikeys:  JSON.stringify(apikeys) } });
    }

    getReportsDir(report: Report): Observable<string[]> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        let params = {
            id: report.id,
            name: report.name,
        };
        return this.http.get<string[]>(this.endPointConfig + '/api/reportsdir', { headers: header, params: params });
    }

    getReportsQuery(query: ReportsQuery): Observable<ReportFile[]> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        let params = { query: JSON.stringify(query) };
        return this.http.get<ReportFile[]>(this.endPointConfig + '/api/reportsQuery', { headers: header, params: params });
    }

    buildReport(report: Report): Observable<void> {
        return new Observable((observer) => {
                let header = new HttpHeaders({ 'Content-Type': 'application/json' });
                let params = report;
                this.http.post<void>(this.endPointConfig + '/api/reportBuild', { headers: header, params: params }).subscribe(result => {
                    observer.next(undefined);
                    var msg = '';
                    this.translateService.get('msg.report-build-forced').subscribe((txt: string) => { msg = txt; });
                    this.toastr.success(msg);
                }, err => {
                    console.error(err);
                    observer.error(err);
                    this.notifyError(err);
                });
        });
    }

    removeReportFile(fileName: string): Observable<void> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        let params = { fileName };
        return this.http.post<any>(this.endPointConfig + '/api/reportRemoveFile', { headers: header, params: params });
    }

    private notifyError(err: any) {
        var msg = '';
        this.translateService.get('msg.report-build-error').subscribe((txt: string) => { msg = txt; });
        this.toastr.error(msg, '', {
            timeOut: 3000,
            closeButton: true,
            disableTimeOut: true
        });
    }
}
