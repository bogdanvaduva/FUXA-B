import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

import { EndPointApi } from '../_helpers/endpointapi';

/**
 * Server settings of this server (docs/specs/023-server-settings-editor, design §2), administrators only
 */
@Injectable({
    providedIn: 'root'
})
export class ServerSettingsService {

    constructor(private http: HttpClient) { }

    /** settings of the next start and in use (no secret), changes waiting for a restart, environment, projects */
    get(): Observable<any> {
        return this.http.get<any>(EndPointApi.getURL() + '/api/server-settings');
    }

    /** validate and save the keys of one tab: answers as get(), 400 { errors } when invalid */
    save(body: any): Observable<any> {
        return this.http.post<any>(EndPointApi.getURL() + '/api/server-settings', body);
    }
}
