import { Component, Inject } from '@angular/core';
import { MatDialogRef as MatDialogRef, MAT_DIALOG_DATA as MAT_DIALOG_DATA } from '@angular/material/dialog';
import { View, ViewParameter } from '../../_models/hmi';
import { TemplateParams } from '../../_helpers/template-params';

/**
 * bSCADA: spec 030 (docs/specs/030-panel-parameters). The template library: the views that declare
 * parameters in their properties. Picking one inserts a Panel with that view and its interface
 * pre-filled; the view itself is the template (no separate storage, ADR-006).
 */
@Component({
    selector: 'app-template-library',
    templateUrl: './template-library.component.html',
    styleUrls: ['./template-library.component.scss']
})
export class TemplateLibraryComponent {

    templates: View[] = [];
    selected: View;
    filterText = '';

    constructor(public dialogRef: MatDialogRef<TemplateLibraryComponent>,
                @Inject(MAT_DIALOG_DATA) public data: any) {
        this.templates = TemplateParams.templates(data?.views || []);
    }

    get filteredTemplates(): View[] {
        if (!this.filterText) {
            return this.templates;
        }
        const text = this.filterText.toLowerCase();
        return this.templates.filter(view => view.name?.toLowerCase().includes(text)
            || this.parameters(view).some(param => param.name?.toLowerCase().includes(text)));
    }

    parameters(view: View): ViewParameter[] {
        return TemplateParams.declared(view);
    }

    onSelect(view: View) {
        this.selected = view;
    }

    isSelected(view: View): boolean {
        return !!view && view.id === this.selected?.id;
    }

    onNoClick(): void {
        this.dialogRef.close();
    }

    onOkClick(): void {
        this.dialogRef.close(this.selected);
    }
}
