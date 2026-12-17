import { Component, Inject } from '@angular/core';
import { MatDialogRef as MatDialogRef, MAT_DIALOG_DATA as MAT_DIALOG_DATA } from '@angular/material/dialog';
import { GaugePanelProperty, GaugeTemplateParam, PropertyScaleModeType, TemplateParamKind, View, ViewParameter } from '../../../../_models/hmi';
import { FlexDeviceTagValueType } from '../../../gauge-property/flex-device-tag/flex-device-tag.component';
import { TemplateParams } from '../../../../_helpers/template-params';

/**
 * bSCADA: spec 030. A Panel embeds a view; this dialog also fills the template parameters of that view
 * (designed with '@name' placeholders only): each name gets a tag of any device, a fixed value or a field
 * of the hosting view/item, and the values of the hosting view can be inherited.
 */
@Component({
    selector: 'app-panel-property',
    templateUrl: './panel-property.component.html',
    styleUrls: ['./panel-property.component.scss']
})
export class PanelPropertyComponent {

    property: GaugePanelProperty;
    scaleMode = PropertyScaleModeType;
    paramKind = TemplateParamKind;

    constructor(public dialogRef: MatDialogRef<PanelPropertyComponent>,
                @Inject(MAT_DIALOG_DATA) public data: any) {
        if (!this.data.settings.property) {
            this.data.settings.property = <GaugePanelProperty>{ viewName: null, variableId: null, scaleMode: null, variablesMapping: [], params: [], inheritPlaceholders: true };
        }
        this.property = <GaugePanelProperty>JSON.parse(JSON.stringify(this.data.settings.property));
        if (!this.property.variablesMapping) {
            this.property.variablesMapping = [];
        }
        if (!this.property.params) {
            this.property.params = [];
        }
        if (this.property.inheritPlaceholders === undefined) {
            this.property.inheritPlaceholders = true;
        }
        this.property.params = TemplateParams.syncDeclared(this.property.params, this.viewParameters);
    }

    onTagChanged(daveiceTag: FlexDeviceTagValueType) {
        this.property.variableId = daveiceTag.variableId;
    }

    getView(viewName: string): View {
        if (!viewName || !this.data?.views) {
            return null;
        }
        return this.data.views.find((v: View) => v.name === viewName);
    }

    /** every '@name' used in the content view: the names an instance can fill */
    get viewPlaceholders(): string[] {
        return TemplateParams.viewPlaceholders(this.getView(this.property.viewName));
    }

    /** the interface the content view declares (view properties) */
    get viewParameters(): ViewParameter[] {
        return TemplateParams.declared(this.getView(this.property.viewName));
    }

    /** required parameters the instance does not fill */
    get missingRequired(): string[] {
        return TemplateParams.missingRequired(this.property.params, this.viewParameters);
    }

    isRequired(name: string): boolean {
        const key = TemplateParams.key(name);
        return this.viewParameters.some(param => param.required && TemplateParams.key(param.name) === key);
    }

    onViewChanged() {
        this.property.params = TemplateParams.syncDeclared(this.property.params || [], this.viewParameters);
    }

    addParam(name?: string) {
        const key = name?.trim();
        if (key && this.property.params.some(param => param.name === key)) {
            return;
        }
        this.property.params.push(<GaugeTemplateParam>{ name: key ?? '', kind: TemplateParamKind.tag, variableId: null, value: null });
    }

    addAllParams() {
        this.viewPlaceholders.forEach(name => this.addParam(name));
    }

    removeParam(index: number) {
        this.property.params.splice(index, 1);
    }

    onParamTagChanged(param: GaugeTemplateParam, deviceTag: FlexDeviceTagValueType) {
        param.variableId = deviceTag?.variableId ?? null;
    }

    /** the legacy mapping rows become parameters (the mapping is cleared), a name already filled is kept */
    convertMapping() {
        TemplateParams.fromMapping(this.property.variablesMapping).forEach(param => {
            if (!this.property.params.some(existing => existing.name === param.name)) {
                this.property.params.push(param);
            }
        });
        this.property.variablesMapping = [];
    }

    onNoClick(): void {
        this.dialogRef.close();
    }

    onOkClick(): void {
        this.data.settings.property = this.property;
    }
}
