import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable } from 'rxjs';

import { EndPointApi } from '../_helpers/endpointapi';
import { ResourceItem, Resources, ResourceType } from '../_models/resources';
import { ChartPreview } from '../_helpers/report-preview';

@Injectable({
    providedIn: 'root'
})
export class ResourcesService {

    private endPointConfig: string = EndPointApi.getURL();

    constructor(private http: HttpClient) { }

    getResources(type: ResourceType): Observable<Resources> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        let params = { type: type };
        return this.http.get<Resources>(this.endPointConfig + '/api/resources/' + type, { headers: header, params: params });
    }

    removeWidget(widget: ResourceItem): Observable<any> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        let params = { path: widget.path };
        return this.http.post<any>(this.endPointConfig + '/api/resources/removeWidget', params, { headers: header });
    }

    /**
     * The image of a report chart item and the notes the PDF prints under it (spec 029): a chart with Repeater
     * data draws the rows of the item's period
     */
    generateImage(imageProperty: any): Observable<ChartPreview> {
        let header = new HttpHeaders({ 'Content-Type': 'application/json' });
        const requestOptions = {
            headers: header,
            params: { param: JSON.stringify(imageProperty), notes: '1' },
        };
        return this.http.get<ChartPreview>(this.endPointConfig + '/api/resources/generateImage', requestOptions);
    }

    isVideo(path: string): boolean {
        const videoExtensions = ['.mp4', '.webm', '.ogg'];
        return videoExtensions.some(ext => path.toLowerCase().endsWith(ext));
    }
}
