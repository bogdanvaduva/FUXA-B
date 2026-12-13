import { Component, Input, Output, EventEmitter, ChangeDetectorRef, AfterContentChecked } from '@angular/core';
import { MatSidenav } from '@angular/material/sidenav';
import { Location } from '@angular/common';

import { LayoutSettings, NaviItem, NavigationSettings, LinkType, NaviItemType, PermissionRoles } from '../_models/hmi';
import { Router } from '@angular/router';
import { ProjectService } from '../_services/project.service';
import { AuthService } from '../_services/auth.service';
import { LanguageService } from '../_services/language.service';
import { RepeaterUtils } from '../_models/repeater';
import { Utils } from '../_helpers/utils';

@Component({
    selector: 'app-sidenav',
    templateUrl: './sidenav.component.html',
    styleUrls: ['./sidenav.component.scss']
})
export class SidenavComponent implements AfterContentChecked {

    @Input() sidenav: MatSidenav;
    @Output() goToPage: EventEmitter<string> = new EventEmitter();
    @Output() goToLink: EventEmitter<string> = new EventEmitter();

    viewAsLink = LinkType.address;
    viewAsAlarms = LinkType.alarms;

    logo = null;
    layout: LayoutSettings = null;
    showSidenav = false;
    layoutNavigation = new NavigationSettings();
    expandedItems: Set<string> = new Set();
    private expandableNavItems = [Utils.getEnumKey(NaviItemType, NaviItemType.text), Utils.getEnumKey(NaviItemType, NaviItemType.inline)];

    private navItemsLoadSeq = 0;

    constructor(private location: Location,
                private router: Router,
                private projectService: ProjectService,
                private authService: AuthService,
                private languageService: LanguageService,
                private changeDetector: ChangeDetectorRef) {
    }

    ngAfterContentChecked(): void {
        this.showSidenav = (this.layout) ? true : false;
        this.changeDetector.detectChanges();
    }

    onGoTo(item: NaviItem) {
        if (this.location.path().startsWith('/home/')) {
            const view = this.projectService.getViewFromId(item.view);
            if (view) {
                this.router.navigate(['/home', view.name]);
            }
        }
        if (item.link && item.view === this.viewAsLink) {
            this.goToLink.emit(item.link);
        } else if (item.view) {
            this.goToPage.emit(item.view);
        }
    }

    toggleSubMenu(item: NaviItem) {
        if (item.id && item.children?.length) {
            if (this.expandedItems.has(item.id)) {
                this.expandedItems.delete(item.id);
            } else {
                this.expandedItems.add(item.id);
            }
            this.changeDetector.detectChanges();
        }
    }

    isExpanded(item: NaviItem): boolean {
        return item.id ? this.expandedItems.has(item.id) : false;
    }

    isExpandable(item: NaviItem): boolean {
        return this.expandableNavItems.includes(this.layout.navigation.type) && item.children?.length > 0;
    }

    public setLayout(layout: LayoutSettings) {
        this.layout = Utils.clone(layout);
        this.navItemsLoadSeq++;
        if (this.layout.navigation) {
            // projects saved without menu colors (demo, older projects) use the default colors
            const defaults = new NavigationSettings();
            this.layout.navigation.bkcolor = this.layout.navigation.bkcolor || defaults.bkcolor;
            this.layout.navigation.fgcolor = this.layout.navigation.fgcolor || defaults.fgcolor;
            this.layoutNavigation = this.layout.navigation;
            this.logo = this.layout.navigation.logo;
            this.processNavItems(this.layout.navigation.items);
            if (this.layout.navigation.repeaterData) {
                this.loadItemsFromRepeater(this.layout.navigation.repeaterData, this.layout.navigation.repeaterLine);
            }
        }
    }

    private processNavItems(items: NaviItem[]) {
        items?.forEach(item => {
            item.text = this.languageService.getTranslation(item.text) ?? item.text;
            if (!item.id) {
                item.id = Utils.getShortGUID();
            }
            item.children?.forEach(child => {
                child.text = this.languageService.getTranslation(child.text) ?? child.text;
                if (!child.id) {
                    child.id = Utils.getShortGUID();
                }
            });
        });
    }

    /**
     * Feed the menu items from a Repeater data set (spec 010): each row of the
     * data line becomes a navigation item with the static item options.
     * A successful fetch replaces the static items; on error (or a missing
     * data set/line) the static items stay as fallback.
     */
    private loadItemsFromRepeater(dataId: string, lineId: string) {
        const seq = this.navItemsLoadSeq;
        const data = this.projectService.getRepeater(dataId);
        if (!data) {
            console.error(`Navigation: repeater data set '${dataId}' not found, keeping the static menu items`);
            return;
        }
        const line = (data.lines || []).find(l => l.id === lineId) || data.lines?.[0];
        if (!line) {
            console.error(`Navigation: repeater data set '${data.name || dataId}' has no data line, keeping the static menu items`);
            return;
        }
        RepeaterUtils.getItems(line, data.id).subscribe({
            next: rows => {
                if (seq !== this.navItemsLoadSeq || !this.layout?.navigation) {
                    return;
                }
                const items = SidenavComponent.mapRepeaterRowsToNavItems(rows, this.projectService.getViews());
                this.layout.navigation.items = this.filterNavItemsByPermission(items);
                this.processNavItems(this.layout.navigation.items);
                this.changeDetector.detectChanges();
            },
            error: err => {
                console.error(`Navigation: failed to load the menu items from '${data.name || dataId}', keeping the static menu items`, err);
            }
        });
    }

    private filterNavItemsByPermission(items: NaviItem[]): NaviItem[] {
        return (items || []).filter(item => {
            if (!this.authService.checkPermission(item).enabled) {
                return false;
            }
            if (item.children) {
                item.children = item.children.filter(child => this.authService.checkPermission(child).enabled);
            }
            return true;
        });
    }

    /**
     * Map Repeater data rows to navigation items (pure, spec 010 design §3).
     * Column names are normalized (lowercase, separators removed) so SQL
     * casing never matters; documented aliases map to the NaviItem options.
     * A `parent` column holding another row's `id` nests the row as a child
     * (deeper rows are promoted under their top-level ancestor; orphans,
     * self-parents and cycles become top-level). Malformed rows are skipped.
     */
    static mapRepeaterRowsToNavItems(rows: any, views: { id: string, name: string }[]): NaviItem[] {
        const list = Array.isArray(rows) ? rows :
            (rows && typeof rows === 'object' ? [rows] : []);
        const entries: { item: NaviItem, parentId: string }[] = [];
        const byId = new Map<string, NaviItem>();
        const parentByItem = new Map<NaviItem, string>();
        list.forEach(row => {
            if (!row || typeof row !== 'object' || Array.isArray(row)) {
                return;
            }
            const cols = SidenavComponent.normalizeRowColumns(row);
            const item = SidenavComponent.rowToNavItem(cols, views);
            const parentId = SidenavComponent.columnString(cols, ['parent', 'parentid', 'parentitem']);
            entries.push({ item, parentId });
            parentByItem.set(item, parentId);
            if (item.id && !byId.has(item.id)) {
                byId.set(item.id, item);
            }
        });
        const roots: NaviItem[] = [];
        entries.forEach(({ item, parentId }) => {
            if (!parentId || parentId === item.id || !byId.has(parentId)) {
                roots.push(item);
                return;
            }
            // walk up to the top-level ancestor (the template renders one child level)
            const visited = new Set<NaviItem>([item]);
            let current = byId.get(parentId);
            let root: NaviItem = null;
            while (current) {
                if (visited.has(current)) {
                    current = null;   // cycle: the row becomes top-level
                    break;
                }
                visited.add(current);
                const upId = parentByItem.get(current);
                if (!upId || upId === current.id || !byId.has(upId)) {
                    root = current;
                    break;
                }
                current = byId.get(upId);
            }
            if (root) {
                root.children = root.children || [];
                root.children.push(item);
            } else {
                roots.push(item);
            }
        });
        return roots;
    }

    private static normalizeRowColumns(row: any): { [key: string]: any } {
        const cols: { [key: string]: any } = {};
        Object.keys(row).forEach(key => {
            const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
            if (normalized && cols[normalized] === undefined) {
                cols[normalized] = row[key];
            }
        });
        return cols;
    }

    private static columnValue(cols: { [key: string]: any }, names: string[]): any {
        for (const name of names) {
            if (cols[name] !== undefined && cols[name] !== null) {
                return cols[name];
            }
        }
        return undefined;
    }

    private static columnString(cols: { [key: string]: any }, names: string[]): string {
        const value = SidenavComponent.columnValue(cols, names);
        return (value === undefined || value === null) ? '' : String(value);
    }

    private static rowToNavItem(cols: { [key: string]: any }, views: { id: string, name: string }[]): NaviItem {
        const item = new NaviItem();
        const id = SidenavComponent.columnString(cols, ['id', 'itemid', 'key']);
        if (id) {
            item.id = id;
        }
        item.text = SidenavComponent.columnString(cols, ['text', 'label', 'name', 'title', 'caption']);
        item.view = SidenavComponent.resolveRowView(
            SidenavComponent.columnValue(cols, ['view', 'page', 'viewname', 'viewid']), views);
        item.link = SidenavComponent.columnString(cols, ['link', 'url', 'href', 'address']);
        item.icon = SidenavComponent.columnString(cols, ['icon', 'iconname', 'materialicon']);
        item.image = SidenavComponent.columnString(cols, ['image', 'img', 'imageurl', 'src']);
        const permission = SidenavComponent.columnValue(cols, ['permission', 'perm', 'access', 'bitmask']);
        if (permission !== undefined) {
            const value = Number(permission);
            if (Number.isFinite(value)) {
                item.permission = value;
            }
        }
        item.permissionRoles = SidenavComponent.toPermissionRoles(
            SidenavComponent.columnValue(cols, ['permissionroles', 'roles', 'role']));
        const children = SidenavComponent.columnValue(cols, ['children', 'submenu', 'items']);
        if (Array.isArray(children) && children.length) {
            item.children = SidenavComponent.mapRepeaterRowsToNavItems(children, views);
        }
        return item;
    }

    /** a view id passes through, a view name resolves to its id, `[link]`/`[alarms]` pass through */
    private static resolveRowView(value: any, views: { id: string, name: string }[]): string {
        if (value === undefined || value === null) {
            return '';
        }
        const view = String(value).trim();
        if (!view || view === LinkType.address || view === LinkType.alarms) {
            return view;
        }
        if ((views || []).some(v => v.id === view)) {
            return view;
        }
        const byName = (views || []).find(v => v.name === view);
        return byName ? byName.id : view;
    }

    /** permissionRoles from an object, a JSON string of it, a role array, or a comma-separated role list */
    private static toPermissionRoles(value: any): PermissionRoles {
        if (value === undefined || value === null) {
            return undefined;
        }
        let roles = value;
        if (typeof roles === 'string') {
            const text = roles.trim();
            if (!text) {
                return undefined;
            }
            if (/^[{[]/.test(text)) {
                try {
                    roles = JSON.parse(text);
                } catch (err) {
                    roles = text;
                }
            } else {
                roles = text;
            }
        }
        if (Array.isArray(roles)) {
            return roles.length ? { show: [], enabled: roles.map(r => String(r)) } : undefined;
        }
        if (roles && typeof roles === 'object') {
            const toList = (list: any) => Array.isArray(list) ? list.map(r => String(r)) : undefined;
            const show = toList(roles.show);
            const enabled = toList(roles.enabled);
            return (show || enabled) ? { show: show || [], enabled: enabled || [] } : undefined;
        }
        if (typeof roles === 'string') {
            const enabled = roles.split(/[,;]/).map(r => r.trim()).filter(r => r);
            return enabled.length ? { show: [], enabled } : undefined;
        }
        return undefined;
    }
}
