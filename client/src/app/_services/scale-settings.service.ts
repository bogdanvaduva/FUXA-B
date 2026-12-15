import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

import { EndPointApi } from '../_helpers/endpointapi';

/**
 * Scaling settings of this server (docs/specs/022-scaling-settings-editor, design §2), administrators only
 */
@Injectable({
    providedIn: 'root'
})
export class ScaleSettingsService {

    constructor(private http: HttpClient) { }

    /** saved settings (no secrets), state in use, environment overrides, restart needed */
    get(): Observable<any> {
        return this.http.get<any>(EndPointApi.getURL() + '/api/scale/settings');
    }

    /** validate and save { scale, liveValues, daqQueue }: answers as get(), 400 { errors } when invalid */
    save(body: any): Observable<any> {
        return this.http.post<any>(EndPointApi.getURL() + '/api/scale/settings', body);
    }

    /** one PING to the given Redis (the saved password when none is given): { ok, ms, redis } or 502 */
    testRedis(redis: any): Observable<any> {
        return this.http.post<any>(EndPointApi.getURL() + '/api/scale/test-redis', { redis });
    }
}
