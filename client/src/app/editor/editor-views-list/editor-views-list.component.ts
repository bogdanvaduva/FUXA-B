import { Component, EventEmitter, Input, OnDestroy, Output } from '@angular/core';
import { Subscription } from 'rxjs';
import { HmiService } from '../../_services/hmi.service';
import { View, ViewType } from '../../_models/hmi';
import { isFolder, flattenTree, hasAncestor, descendantIds, parentOf } from '../../_helpers/view-folders';
import { TranslateService } from '@ngx-translate/core';
import { ConfirmDialogComponent, ConfirmDialogData } from '../../gui-helpers/confirm-dialog/confirm-dialog.component';
import { MatDialog as MatDialog } from '@angular/material/dialog';
import { ProjectService } from '../../_services/project.service';
import { ViewPropertyComponent, ViewPropertyType } from '../view-property/view-property.component';
import * as FileSaver from 'file-saver';
import { EditNameComponent, EditNameData } from '../../gui-helpers/edit-name/edit-name.component';

@Component({
    selector: 'app-editor-views-list',
    templateUrl: './editor-views-list.component.html',
    styleUrls: ['./editor-views-list.component.scss']
})
export class EditorViewsListComponent implements OnDestroy {

    @Input() views: View[] = [];
    @Input('select') set select(view: View) {
        this.currentView = view;
    };
    @Output() selected: EventEmitter<View> = new EventEmitter<View>();
    @Output() viewPropertyChanged: EventEmitter<View> = new EventEmitter<View>();
    @Output() cloneView: EventEmitter<View> = new EventEmitter<View>();

    currentView: View = null;

    cardViewType = ViewType.cards;
    svgViewType = ViewType.svg;
    mapsViewType = ViewType.maps;
    folderViewType = ViewType.folder;
    collapsedFolders: Set<string> = new Set();

    /** Flattened view tree in display order; folders are expandable. */
    getViewsTree() {
        return flattenTree(this.views).filter(node => {
            const pid = parentOf(node.view);
            if (!pid) { return true; }
            let current = this.views.find(v => v.id === pid);
            while (current) {
                if (this.collapsedFolders.has(current.id)) { return false; }
                const next = parentOf(current);
                current = next ? this.views.find(v => v.id === next) : null;
            }
            return true;
        });
    }

    isFolder(view: View): boolean { return isFolder(view); }

    /** All folder views (targets for "move to folder"). */
    getFolders(): View[] {
        return (this.views || []).filter(v => isFolder(v));
    }

    toggleFolder(view: View): void {
        if (this.collapsedFolders.has(view.id)) { this.collapsedFolders.delete(view.id); }
        else { this.collapsedFolders.add(view.id); }
    }

    isCollapsed(view: View): boolean { return !!view && this.collapsedFolders.has(view.id); }

    trackByViewId(_index: number, node: { view: View }): string {
        return node?.view?.id;
    }

    /** view id -> the other users editing it (docs/specs/003-editing-together) */
    editorsByView: Map<string, string> = new Map();
    private subscriptionPresence: Subscription;

    constructor(private projectService: ProjectService,
        private translateService: TranslateService,
        public dialog: MatDialog,
        private hmiService: HmiService,
    ) {
        this.subscriptionPresence = this.hmiService.editorPresence$.subscribe(editors => {
            const byView = new Map<string, string[]>();
            (editors || []).forEach(editor => {
                const users = byView.get(editor.viewId) || [];
                if (!users.includes(editor.user)) {
                    users.push(editor.user);
                }
                byView.set(editor.viewId, users);
            });
            this.editorsByView = new Map(Array.from(byView.entries()).map(([viewId, users]) => [viewId, users.join(', ')]));
        });
    }

    ngOnDestroy() {
        this.subscriptionPresence?.unsubscribe();
    }

    /** the other users editing the view, or null */
    editorsOf(view: View): string | null {
        return (view && this.editorsByView.get(view.id)) || null;
    }

    onSelectView(view: View, force = true) {
        if (isFolder(view)) {
            this.toggleFolder(view);
            return;
        }
        if (!force && this.currentView?.id === view?.id) {
            return;
        }
        this.currentView = view;
        this.selected.emit(this.currentView);
    }

    /** Create a new folder, optionally inside the currently selected folder. */
    onCreateFolder(): void {
        let dialogRef = this.dialog.open(EditNameComponent, {
            disableClose: true,
            position: { top: '60px' },
            data: <EditNameData> {
                title: this.translateService.instant('editor.view-folder-new'),
                name: this.translateService.instant('editor.view-folder-default'),
                exist: this.views.filter(v => isFolder(v)).map(v => v.name)
            }
        });
        dialogRef.afterClosed().subscribe(result => {
            if (result && result.name) {
                const folder = new View(undefined, ViewType.folder, result.name);
                folder.id = this.projectService.getNewView(result.name, ViewType.folder).id;
                folder.svgcontent = '';
                folder.items = {};
                folder.parentId = this.currentView && isFolder(this.currentView) ? this.currentView.id : '';
                this.views.push(folder);
                this.projectService.setView(folder, false);
                this.currentView = folder;
            }
        });
    }

    /** Move a view (or folder) into a target folder; rejects moving into itself/descendant. */
    onMoveToFolder(view: View, folderId: string): void {
        if (parentOf(view) === (folderId || '')) { return; }
        if (folderId && (view.id === folderId || hasAncestor(this.views, folderId, view.id))) {
            return;
        }
        view.parentId = folderId || '';
        this.projectService.setView(view, false);
        this.viewPropertyChanged.emit(view);
    }

    /** Delete a folder and every view/folder inside it. */
    onDeleteFolder(folder: View): void {
        const ids = new Set([folder.id, ...descendantIds(this.views, folder.id)]);
        const msg = this.translateService.instant('msg.view-remove', { value: folder.name });
        let dialogRef = this.dialog.open(ConfirmDialogComponent, {
            position: { top: '60px' },
            data: <ConfirmDialogData> { msg: msg }
        });
        dialogRef.afterClosed().subscribe(result => {
            if (result) {
                const toRemove = this.views.filter(v => ids.has(v.id));
                for (let i = this.views.length - 1; i >= 0; i--) {
                    if (ids.has(this.views[i].id)) {
                        this.views.splice(i, 1);
                    }
                }
                // re-parent surviving children of removed folders to root
                this.views.forEach(v => { if (ids.has(parentOf(v))) { v.parentId = ''; } });
                toRemove.forEach(v => this.projectService.removeView(v));
                this.currentView = null;
            }
        });
    }

    getViewsSorted() {
        return this.views.sort((a, b) => {
            if (a.name > b.name) { return 1; }
            return -1;
        });
    }

    isViewActive(view) {
        return (this.currentView && this.currentView.name === view.name);
    }

    onDeleteView(view) {
        if (isFolder(view)) {
            this.onDeleteFolder(view);
            return;
        }
        let msg = '';
        this.translateService.get('msg.view-remove', { value: view.name }).subscribe((txt: string) => { msg = txt; });
        let dialogRef = this.dialog.open(ConfirmDialogComponent, {
            position: { top: '60px' },
            data: <ConfirmDialogData> { msg: this.translateService.instant('msg.view-remove', { value: view.name }) }
        });

        dialogRef.afterClosed().subscribe(result => {
            if (result && this.views) {
                let toselect = null;
                for (var i = 0; i < this.views.length; i++) {
                    if (this.views[i].id === view.id) {
                        this.views.splice(i, 1);
                        if (i > 0 && i < this.views.length) {
                            toselect = this.views[i];
                        }
                        break;
                    }
                }
                this.currentView = null;
                if (toselect) {
                    this.onSelectView(toselect);
                } else if (this.views.length > 0) {
                    this.onSelectView(this.views[0]);
                }
                this.projectService.removeView(view);
            }
        });
    }

    onRenameView(view) {
        let exist = this.views.filter((v) => v.id !== view.id).map((v) => v.name);
        let dialogRef = this.dialog.open(EditNameComponent, {
            disableClose: true,
            position: { top: '60px' },
            data: <EditNameData> {
                title: this.translateService.instant('dlg.docname-title'),
                name: view.name,
                exist: exist
            }
        });
        dialogRef.afterClosed().subscribe(result => {
            if (result && result.name) {
                view.name = result.name;
                this.projectService.setView(view, false);
            }
        });
    }

    onPropertyView(view) {
        let dialogRef = this.dialog.open(ViewPropertyComponent, {
            position: { top: '60px' },
            disableClose: true,
            data: <ViewPropertyType> {
                name: view.name,
                type: view.type || ViewType.svg,
                profile: view.profile,
                property: view.property}
        });

        dialogRef.afterClosed().subscribe(result => {
            if (result?.profile) {
                if (result.profile.height) {view.profile.height = parseInt(result.profile.height);}
                if (result.profile.width) {view.profile.width = parseInt(result.profile.width);}
                if (result.profile.margin >= 0) {view.profile.margin = parseInt(result.profile.margin);}
                view.profile.bkcolor = result.profile.bkcolor;
                if (result.property?.events) {
                    view.property ??= { events: [], actions: [] };
                    view.property.events = result.property.events;
                }
                this.viewPropertyChanged.emit(view);
                this.onSelectView(view);
            }
        });
    }

    onCloneView(view: View) {
        this.cloneView.emit(view);
    }

    onExportView(view: View) {
        let filename = `${view.name}.json`;
        let content = JSON.stringify(view);
        let blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
        FileSaver.saveAs(blob, filename);
    }

    onCleanView(view: View) {
       const changed = this.projectService.cleanView(view);
       if (changed) {
            this.onSelectView(view);
       }
    }
}
