import { Component, ElementRef, EventEmitter, HostListener, OnDestroy, OnInit, Optional, Output, QueryList, ViewChild, ViewChildren } from '@angular/core';
import { Router } from '@angular/router';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { HttpClient } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { catchError, of, shareReplay } from 'rxjs';

import { ProjectService, SaveMode } from '../../_services/project.service';
import { AppService } from '../../_services/app.service';
import { PluginService } from '../../_services/plugin.service';
import { ThemeService } from '../../_services/theme.service';
import { TranslateService } from '@ngx-translate/core';
import { EndPointApi } from '../../_helpers/endpointapi';
import { environment } from '../../../environments/environment';

import { ChartConfigComponent } from '../chart-config/chart-config.component';
import { GraphConfigComponent } from '../graph-config/graph-config.component';
import { RepeaterConfigComponent } from '../repeater-config/repeater-config.component';
import { ILayoutPropertyData, LayoutPropertyComponent } from '../layout-property/layout-property.component';
import { AppSettingsComponent } from '../app-settings/app-settings.component';
import { ClientScriptAccessComponent } from '../client-script-access/client-script-access.component';
import { EditNameComponent } from '../../gui-helpers/edit-name/edit-name.component';

import { SETUP_GROUPS, SETUP_ITEMS, SetupGroupId, SetupItem } from './setup-items';

interface TextPart {
    text: string;
    mark: boolean;
}

interface SetupRowView {
    item: SetupItem;
    index: number;
    title: string;
    desc: string;
    titleParts: TextPart[];
    descParts: TextPart[];
    badge: string | null;
    disabledReason: string | null;
}

interface SetupGroupView {
    id: SetupGroupId;
    icon: string;
    label: string;
    desc: string;
    items: SetupRowView[];
}

const GROUP_STORAGE_KEY = 'fuxa.setup.group';

@Component({
    selector: 'app-setup',
    templateUrl: './setup.component.html',
    styleUrls: ['./setup.component.scss']
})
export class SetupComponent implements OnInit, OnDestroy {

    readonly groups = SETUP_GROUPS;
    readonly version = environment.version;

    @Output() selectedChange = new EventEmitter<string>();

    selectedGroup: string = 'all';
    query = '';
    selectedId = 'views';
    panelOpen = false;

    visibleGroups: SetupGroupView[] = [];
    flatRows: SetupRowView[] = [];
    activeGroupView: SetupGroupView | null = null;
    showGroupHeaders = true;
    meta = '';

    kbdIndex = -1;
    notice = '';
    storageText = '';
    projectName = '';
    darkTheme = false;

    private nodeRedAvailable: boolean = null;
    private nodeRedSubscription: Subscription;
    private noticeTimer: any;

    @ViewChild('searchInput') searchInput: ElementRef<HTMLInputElement>;
    @ViewChildren('rowBtn') rowBtns: QueryList<ElementRef<HTMLButtonElement>>;

    constructor(private router: Router,
        private appService: AppService,
        public dialog: MatDialog,
        private projectService: ProjectService,
        private plugins: PluginService,
        private themeService: ThemeService,
        private translateService: TranslateService,
        private http: HttpClient,
        @Optional() public dialogRef: MatDialogRef<SetupComponent>) {

        this.router.routeReuseStrategy.shouldReuseRoute = function () { return false; };
    }

    ngOnInit() {
        this.projectName = this.projectService.getProjectName() || '';
        this.darkTheme = this.projectService.getLayoutTheme() !== ThemeService.ThemeType.Default;

        try {
            const saved = localStorage.getItem(GROUP_STORAGE_KEY);
            if (saved === 'all' || SETUP_GROUPS.some((g) => g.id === saved)) {
                this.selectedGroup = saved;
            }
        } catch (e) {
        }

        this.nodeRedSubscription = this.plugins.hasNodeRed$(true).pipe(
            catchError(() => of(false)),
            shareReplay({ bufferSize: 1, refCount: false })
        ).subscribe((available) => {
            this.nodeRedAvailable = available;
            this.updateView();
        });

        this.loadStorage();
        this.updateView();
    }

    ngOnDestroy() {
        this.nodeRedSubscription?.unsubscribe();
        clearTimeout(this.noticeTimer);
    }

    private tr(key: string, params?: any): string {
        let text = key;
        this.translateService.get(key, params).subscribe((value: string) => { text = value || key; });
        return text;
    }

    private parts(text: string, query: string): TextPart[] {
        if (!query) {
            return [{ text, mark: false }];
        }
        const needle = query.toLowerCase();
        const hay = (text || '').toLowerCase();
        const index = hay.indexOf(needle);
        if (index < 0) {
            return [{ text, mark: false }];
        }
        const before = text.substring(0, index);
        const match = text.substring(index, index + query.length);
        const after = text.substring(index + query.length);
        const result: TextPart[] = [];
        if (before) { result.push({ text: before, mark: false }); }
        result.push({ text: match, mark: true });
        if (after) { result.push({ text: after, mark: false }); }
        return result;
    }

    private badgeValue(item: SetupItem): string | null {
        if (item.badge === 'views') {
            const count = Object.keys(this.projectService.getHmi()?.views || {}).length;
            return count ? String(count) : null;
        }
        if (item.badge === 'devices') {
            const count = Object.keys(this.projectService.getDevices() || {}).length;
            return count ? String(count) : null;
        }
        return null;
    }

    private haystack(item: SetupItem): string {
        const title = this.tr(item.titleKey);
        const desc = this.tr(item.descKey);
        return `${title} ${desc} ${item.keywords || ''}`.toLowerCase();
    }

    private buildRow(item: SetupItem, index: number, query: string): SetupRowView {
        const title = this.tr(item.titleKey);
        const desc = this.tr(item.descKey);
        let reason: string | null = null;
        if (item.clientOnly && this.appService.isClientApp) {
            reason = this.tr('setup.disabled-client');
        } else if (item.id === 'node-red' && this.nodeRedAvailable === false) {
            reason = this.tr('setup.disabled-node-red');
        }
        return {
            item,
            index,
            title,
            desc,
            titleParts: this.parts(title, query),
            descParts: this.parts(desc, query),
            badge: this.badgeValue(item),
            disabledReason: reason,
        };
    }

    updateView() {
        const query = this.query.trim();
        const needle = query.toLowerCase();
        const groups: SetupGroupView[] = [];
        let index = 0;

        for (const group of SETUP_GROUPS) {
            if (!needle && this.selectedGroup !== 'all' && this.selectedGroup !== group.id) {
                continue;
            }
            const rows: SetupRowView[] = [];
            for (const item of SETUP_ITEMS) {
                if (item.group !== group.id) {
                    continue;
                }
                if (needle && this.haystack(item).indexOf(needle) < 0) {
                    continue;
                }
                rows.push(this.buildRow(item, index++, query));
            }
            if (!rows.length) {
                continue;
            }
            groups.push({
                id: group.id,
                icon: group.icon,
                label: this.tr(group.labelKey),
                desc: this.tr(group.descKey),
                items: rows,
            });
        }

        this.visibleGroups = groups;
        this.flatRows = groups.reduce((all, group) => all.concat(group.items), [] as SetupRowView[]);
        this.kbdIndex = -1;
        this.showGroupHeaders = !!query || this.selectedGroup === 'all';
        this.activeGroupView = (!query && this.selectedGroup !== 'all') ? (groups[0] || null) : null;

        if (query) {
            const key = this.flatRows.length === 1 ? 'setup.result-one' : 'setup.results';
            this.meta = this.tr(key, { count: this.flatRows.length, query: query });
        } else {
            this.meta = this.tr('setup.all-meta', { groups: SETUP_GROUPS.length, total: SETUP_ITEMS.length });
        }
    }

    trackGroup(_index: number, group: SetupGroupView) {
        return group.id;
    }

    trackRow(_index: number, row: SetupRowView) {
        return row.item.id;
    }

    onQueryChange() {
        this.updateView();
    }

    onGroupSelect(groupId: string) {
        if (this.dialogRef) {
            this.selectedGroup = groupId;
            this.query = '';
            this.updateView();
            return;
        }
        if (this.selectedGroup === groupId && this.panelOpen) {
            this.panelOpen = false;
            return;
        }
        this.selectedGroup = groupId;
        this.panelOpen = true;
        this.query = '';
        try {
            localStorage.setItem(GROUP_STORAGE_KEY, groupId);
        } catch (e) {
        }
        this.updateView();
    }

    closePanel() {
        this.panelOpen = false;
        this.query = '';
        this.kbdIndex = -1;
        this.updateView();
    }

    focusSearch() {
        this.searchInput?.nativeElement?.focus();
    }

    private isTyping(target: EventTarget): boolean {
        const el = target as HTMLElement;
        if (!el) {
            return false;
        }
        const tag = el.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    }

    @HostListener('document:keydown', ['$event'])
    onDocumentKeydown(event: KeyboardEvent) {
        if (event.defaultPrevented) {
            return;
        }
        const active = this.dialogRef || this.panelOpen;
        if (event.key === '/' && active && !this.isTyping(event.target)) {
            event.preventDefault();
            this.focusSearch();
        } else if (event.key === 'Escape' && this.panelOpen && !this.dialogRef) {
            event.preventDefault();
            this.closePanel();
        } else if (event.key === 'ArrowDown' && active && !this.isTyping(event.target)) {
            event.preventDefault();
            this.moveKbd(1);
        } else if (event.key === 'ArrowUp' && active && !this.isTyping(event.target)) {
            event.preventDefault();
            this.moveKbd(-1);
        }
    }

    onSearchKeydown(event: KeyboardEvent) {
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            this.moveKbd(1);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            this.moveKbd(-1);
        } else if (event.key === 'Enter') {
            event.preventDefault();
            this.selectRow(this.flatRows[this.kbdIndex >= 0 ? this.kbdIndex : 0]);
        } else if (event.key === 'Escape') {
            event.preventDefault();
            this.closePanel();
        }
    }

    private moveKbd(delta: number) {
        if (!this.flatRows.length) {
            return;
        }
        const next = this.kbdIndex + delta;
        if (next < 0) {
            this.kbdIndex = this.flatRows.length - 1;
        } else if (next >= this.flatRows.length) {
            this.kbdIndex = 0;
        } else {
            this.kbdIndex = next;
        }
        setTimeout(() => {
            const element = this.rowBtns?.get(this.kbdIndex)?.nativeElement;
            element?.scrollIntoView({ block: 'nearest' });
        });
    }

    selectRow(row: SetupRowView) {
        if (!row) {
            return;
        }
        if (row.disabledReason) {
            this.showNotice(row.disabledReason);
            return;
        }
        this.selectedId = row.item.id;
        this.selectedChange.emit(row.item.id);
        if (!this.dialogRef) {
            this.panelOpen = false;
        }
        if (row.item.route) {
            if (this.dialogRef) {
                this.close();
            }
            if (this.router.url.split('?')[0] !== row.item.route) {
                this.router.navigate([row.item.route]);
            }
            return;
        }
        switch (row.item.dialog) {
            case 'layout': this.onLayoutConfig(); break;
            case 'line-charts': this.onChartConfig(); break;
            case 'bar-charts': this.onGraphConfig('bar'); break;
            case 'repeater-data': this.onRepeaterDataConfig(); break;
            case 'settings': this.onSettings(); break;
            case 'frontend-scripts': this.onWidgets(); break;
        }
    }

    close() {
        this.dialogRef?.close();
    }

    onNewProject() {
        let msg = '';
        this.translateService.get('msg.project-save-ask').subscribe((txt: string) => { msg = txt; });
        if (window.confirm(msg)) {
            this.projectService.setNewProject();
            this.onRenameProject();
        }
    }

    onSaveProject() {
        if (this.appService.isClientApp) {
            return;
        }
        try {
            this.projectService.saveProject(SaveMode.Current);
        } catch (e) {
            console.error(e);
        }
        this.projectName = this.projectService.getProjectName() || '';
    }

    onSaveProjectAs() {
        try {
            this.projectService.saveAs();
        } catch (e) {
            console.error(e);
        }
        this.projectName = this.projectService.getProjectName() || '';
    }

    onOpenProject() {
        let ele = document.getElementById('projectFileUpload') as HTMLElement;
        if (ele) {
            ele.click();
        }
    }

    onFileChangeListener(event: Event) {
        let input = event.target as HTMLInputElement;
        let file = input.files?.[0];
        if (!file) {
            return;
        }
        let reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result !== 'string') {
                return;
            }
            try {
                let prj = JSON.parse(reader.result);
                this.projectService.setProject(prj, true);
                this.projectName = this.projectService.getProjectName() || '';
            } catch (e) {
                console.error(e);
            }
        };
        reader.readAsText(file);
        let ele = document.getElementById('projectFileUpload') as HTMLInputElement;
        if (ele) {
            ele.value = null;
        }
    }

    onRenameProject() {
        let title = '';
        this.translateService.get('project.name').subscribe((txt: string) => { title = txt; });
        const dialogRef = this.dialog.open(EditNameComponent, {
            position: { top: '60px' },
            data: { name: this.projectService.getProjectName(), title: title }
        });
        dialogRef.afterClosed().subscribe(result => {
            if (result && result.name !== this.projectService.getProjectName()) {
                this.projectService.setProjectName(result.name.replace(/ /g, ''));
                this.projectName = this.projectService.getProjectName() || '';
            }
        });
    }

    toggleTheme() {
        this.darkTheme = !this.darkTheme;
        const theme = this.darkTheme ? ThemeService.ThemeType.Dark : ThemeService.ThemeType.Default;
        this.themeService.setTheme(theme);
        if (this.projectService.getHmi()) {
            this.projectService.setLayoutTheme(theme);
        }
    }

    openDocs() {
        window.open('https://bogdanvaduva.github.io/bSCADA/', '_blank', 'noopener');
    }

    private showNotice(message: string) {
        this.notice = message;
        clearTimeout(this.noticeTimer);
        this.noticeTimer = setTimeout(() => this.notice = '', 2600);
    }

    private loadStorage() {
        if (!environment.serverEnabled) {
            return;
        }
        this.http.get<any>(EndPointApi.getURL() + '/api/project-storage').subscribe({
            next: (result) => {
                const current = result?.current;
                if (!current) {
                    return;
                }
                if (current.type === 'postgres') {
                    this.storageText = current.schema ? `PostgreSQL · ${current.schema}` : 'PostgreSQL';
                } else {
                    const file = String(current.file || '').split(/[\\/]/).pop();
                    this.storageText = file ? `SQLite · ${file}` : 'SQLite';
                }
            },
            error: () => this.storageText = ''
        });
    }

    private onChartConfig() {
        this.dialog.open(ChartConfigComponent, {
            position: { top: '60px' },
            minWidth: '1090px', width: '1090px',
            disableClose: true
        });
    }

    private onGraphConfig(type: string) {
        this.dialog.open(GraphConfigComponent, {
            position: { top: '60px' },
            minWidth: '1090px', width: '1090px',
            disableClose: true,
            data: { type: type }
        });
    }

    private onLayoutConfig() {
        const hmi = this.projectService.getHmi();
        if (!hmi) {
            return;
        }
        let templayout = null;
        if (hmi.layout) {
            templayout = JSON.parse(JSON.stringify(hmi.layout));
        }
        if (templayout && templayout.showdev !== false) {
            templayout.showdev = true;
        }
        const dialogRef = this.dialog.open(LayoutPropertyComponent, {
            position: { top: '60px' },
            width: '80vw',
            // bSCADA: 950 px wide at least on a desktop, never wider than the window
            minWidth: 'min(950px, calc(100vw - 16px))',
            maxWidth: 'calc(100vw - 16px)',
            data: <ILayoutPropertyData>{ layout: templayout, views: hmi.views, securityEnabled: this.projectService.isSecurityEnabled() }
        });
        dialogRef.afterClosed().subscribe(result => {
            if (result) {
                hmi.layout = JSON.parse(JSON.stringify(result.layout));
                this.projectService.setLayout(hmi.layout);
            }
        });
    }

    private onRepeaterDataConfig() {
        this.dialog.open(RepeaterConfigComponent, {
            position: { top: '60px' },
            minWidth: '1090px', width: '1090px'
        });
    }

    private onSettings() {
        // fits any screen (spec 023 ADR-004): almost the whole width and closer to the top on a phone
        const narrow = typeof window !== 'undefined' && window.innerWidth < 600;
        this.dialog.open(AppSettingsComponent, {
            position: { top: narrow ? '8px' : '60px' },
            maxWidth: '96vw'
        });
    }

    private onWidgets() {
        this.dialog.open(ClientScriptAccessComponent, {
            position: { top: '60px' },
        });
    }
}
