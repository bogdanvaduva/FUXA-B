import { Component, Inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { Observable } from 'rxjs';

import { ProjectService } from '../../_services/project.service';
import { TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';

export interface ProjectsDialogData {
    projects: { name: string; active: boolean }[];
    active: string;
}

export interface ProjectsDialogResult {
    action: 'open' | 'create';
    name?: string;
    title?: string;
    mode?: 'empty' | 'copy';
}

@Component({
    selector: 'app-projects-dialog',
    templateUrl: './projects-dialog.component.html',
    styleUrls: ['./projects-dialog.component.css']
})
export class ProjectsDialogComponent {

    projects: { name: string; active: boolean }[] = [];
    active = '';
    creating = false;
    newName = '';
    newTitle = '';
    newMode: 'empty' | 'copy' = 'empty';
    error = '';
    loading = false;

    constructor(public dialogRef: MatDialogRef<ProjectsDialogComponent>,
        @Inject(MAT_DIALOG_DATA) public data: ProjectsDialogData,
        private projectService: ProjectService,
        private translateService: TranslateService,
        private toastr: ToastrService) {
        this.projects = data.projects || [];
        this.active = data.active || '';
    }

    onNoClick(): void {
        this.dialogRef.close();
    }

    onOpen(name: string): void {
        if (name === this.active) {
            return;
        }
        this.loading = true;
        this.projectService.openProject(name).subscribe({
            next: () => {
                this.loading = false;
                this.dialogRef.close({ action: 'open', name });
            },
            error: err => {
                this.loading = false;
                const msg = err && err.error ? err.error : String(err);
                this.error = msg || 'Failed to open project';
            }
        });
    }

    onCreate(): void {
        if (!this.newName || !/^[A-Za-z0-9_]{1,40}$/.test(this.newName)) {
            this.error = 'Project name: letters, digits and _ only, max 40 chars';
            return;
        }
        if (this.projects.some(p => p.name === this.newName)) {
            this.error = `The project '${this.newName}' already exists`;
            return;
        }
        this.loading = true;
        this.error = '';
        const title = this.newTitle.trim() || this.newName;
        this.projectService.createProject(this.newName, title, this.newMode).subscribe({
            next: () => {
                this.loading = false;
                this.dialogRef.close({ action: 'create', name: this.newName, title, mode: this.newMode });
            },
            error: err => {
                this.loading = false;
                const msg = err && err.error ? err.error : String(err);
                this.error = msg || 'Failed to create project';
            }
        });
    }

    onCancelCreate(): void {
        this.creating = false;
        this.newName = '';
        this.newTitle = '';
        this.error = '';
    }

    get translate(): (key: string) => string {
        return (key: string) => this.translateService.instant(key);
    }
}