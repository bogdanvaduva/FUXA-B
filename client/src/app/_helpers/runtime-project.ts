/**
 * Project of the views: `?project=<name>` in the page URL opens the views of a project that runs in
 * addition to the open one (docs/specs/002-project-runtimes). Read once at start, because the router
 * may drop the query later. Not used in the editor, which works on the open project.
 */
export class RuntimeProject {
    private static value: string | null | undefined;

    static get(): string | null {
        if (RuntimeProject.value === undefined) {
            RuntimeProject.value = typeof location === 'undefined' ? null : RuntimeProject.parse(location.search, location.pathname);
        }
        return RuntimeProject.value;
    }

    static parse(search: string, pathname: string): string | null {
        if (/\/editor(\/|$)/.test(pathname || '')) {
            return null;
        }
        const value = new URLSearchParams(search || '').get('project');
        return value && value.trim() ? value.trim() : null;
    }

    /**
     * Query of the alarm, script and scheduler requests of the views: they act on the project of the views
     * (spec 021 TASK-013); empty for the open project
     */
    static query(): { [key: string]: string } {
        const project = RuntimeProject.get();
        return project ? { project } : {};
    }

    /** for the tests */
    static reset() {
        RuntimeProject.value = undefined;
    }
}
