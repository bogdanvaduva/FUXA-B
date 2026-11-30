import { View, ViewType } from '../_models/hmi';

/**
 * Helpers for hierarchical view folders (single-store multi-project Phase 2, item 6).
 * A folder is a View of type ViewType.folder; `parentId` links a view or folder to its
 * parent folder ('' or undefined = root). Folder views hold no SVG content or items.
 */

export interface ViewFolderNode {
    view: View;
    depth: number;
}

export function isFolder(view: View): boolean {
    return !!view && view.type === ViewType.folder;
}

export function parentOf(view: View): string {
    return (view && view.parentId) || '';
}

/** Direct children of a folder id ('' = root). */
export function childrenOf(views: View[], parentId: string | null | undefined): View[] {
    const pid = parentId || '';
    return (views || []).filter(v => parentOf(v) === pid);
}

/**
 * Walk up from `viewId`; true if `ancestorId` is one of its folder ancestors.
 * Guards against cycles in malformed data.
 */
export function hasAncestor(views: View[], viewId: string, ancestorId: string): boolean {
    const byId = new Map<string, View>((views || []).filter(v => !!v?.id).map(v => [v.id, v] as [string, View]));
    const seen = new Set<string>();
    let current = byId.get(viewId);
    while (current && parentOf(current)) {
        const pid = parentOf(current);
        if (pid === ancestorId) {
            return true;
        }
        if (seen.has(pid)) {
            return false;
        }
        seen.add(pid);
        current = byId.get(pid);
    }
    return false;
}

/** Ids of a folder and all its descendants (for delete/cascade). */
export function descendantIds(views: View[], folderId: string): string[] {
    const result: string[] = [];
    const visit = (pid: string) => {
        for (const child of childrenOf(views, pid)) {
            if (!child.id) {
                continue;
            }
            result.push(child.id);
            if (isFolder(child)) {
                visit(child.id);
            }
        }
    };
    visit(folderId);
    return result;
}

/**
 * Flatten the view tree in display order (folder, then its children recursively).
 * Root items first; views whose parent is missing are appended at depth 0.
 */
export function flattenTree(views: View[]): ViewFolderNode[] {
    const result: ViewFolderNode[] = [];
    const visit = (pid: string, depth: number) => {
        for (const view of childrenOf(views, pid)) {
            result.push({ view: view, depth: depth });
            if (isFolder(view)) {
                visit(view.id, depth + 1);
            }
        }
    };
    visit('', 0);
    const seen = new Set<string>(result.map(node => node.view.id));
    for (const view of views || []) {
        if (view && !seen.has(view.id)) {
            result.push({ view: view, depth: 0 });
        }
    }
    return result;
}
