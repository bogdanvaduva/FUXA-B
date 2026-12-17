/**
 * bSCADA: spec 030 (docs/specs/030-panel-parameters). Pure helpers of the template parameters of a view
 * embedded by a Panel: the content view is designed with '@name' placeholders only (ADR-003, never a tag),
 * an instance fills each name with a tag of any device, a fixed value, or a field of the hosting
 * view/item (ADR-001). The resolution stays the one of FuxaViewComponent (ADR-002).
 */
import { GaugeTemplateParam, TemplateParamKind, ViewParameter } from '../_models/hmi';

export class TemplateParams {

    /** '@name' for a parameter name, also when it was typed without '@'; null for an empty name */
    static key(name: string): string {
        if (!name || typeof name !== 'string' || !name.trim()) {
            return null;
        }
        const trimmed = name.trim();
        return trimmed.startsWith('@') ? trimmed : '@' + trimmed;
    }

    /**
     * Values passed to the content view (ADR-001): the inherited values first, then one entry per filled
     * parameter. A tag parameter is a tag entry { id, name, value, timestamp } (live tag in the child view,
     * like a Repeater item), a value parameter is its text, an item parameter is the field of the hosting
     * view/item (source, even when the inherited values are off). Pure: getTag is only read for name and value.
     */
    static values(params: GaugeTemplateParam[], inherited?: { [placeholder: string]: any },
        getTag?: (tagId: string) => any, source?: { [placeholder: string]: any }): { [placeholder: string]: any } {
        const values: { [placeholder: string]: any } = { ...(inherited || {}) };
        const itemSource = source || inherited || {};
        (params || []).forEach(param => {
            const key = TemplateParams.key(param?.name);
            if (!key) {
                return;
            }
            if (param.kind === TemplateParamKind.tag) {
                if (!param.variableId) {
                    return;
                }
                const tag = getTag ? getTag(param.variableId) : null;
                values[key] = {
                    id: param.variableId,
                    name: tag?.name ?? param.variableId,
                    value: param.value ?? tag?.value,
                    timestamp: tag?.timestamp
                };
            } else if (param.kind === TemplateParamKind.item) {
                const fieldKey = TemplateParams.key(param.variableId);
                if (fieldKey && itemSource[fieldKey] !== undefined) {
                    values[key] = itemSource[fieldKey];
                }
            } else if (param.value !== undefined && param.value !== null && param.value !== '') {
                values[key] = param.value;
            }
        });
        return values;
    }

    /** the tag parameters as variable mapping rows of the content view ('@p1' -> the tag), for loadVariableMapping */
    static toMapping(params: GaugeTemplateParam[]): any[] {
        return (params || [])
            .filter(param => param?.kind === TemplateParamKind.tag && param.variableId && TemplateParams.key(param.name))
            .map(param => ({
                from: { variableId: TemplateParams.key(param.name) },
                to: { variableId: param.variableId, variableValue: param.value }
            }));
    }

    /** parameters from the legacy mapping rows of a Panel (a tag row or a static value row) */
    static fromMapping(mapping: any[]): GaugeTemplateParam[] {
        const params: GaugeTemplateParam[] = [];
        (mapping || []).forEach(row => {
            const name = TemplateParams.key(row?.from?.variableId);
            const to = row?.to || {};
            if (!name) {
                return;
            }
            if (to.variableId) {
                params.push({ name, kind: TemplateParamKind.tag, variableId: to.variableId, value: to.variableValue });
            } else if (to.variableValue !== undefined && to.variableValue !== null && to.variableValue !== '') {
                params.push({ name, kind: TemplateParamKind.value, value: to.variableValue });
            }
        });
        return params;
    }

    /** every '@name' used in a view (its items): the names an instance can fill */
    static viewPlaceholders(view: { items?: any }): string[] {
        if (!view?.items) {
            return [];
        }
        const found = new Set<string>();
        (JSON.stringify(view.items).match(/@[A-Za-z0-9_.-]+/g) || []).forEach(name => found.add(name));
        TemplateParams.declared(view).forEach(param => {
            const key = TemplateParams.key(param?.name);
            if (key) {
                found.add(key);
            }
        });
        return Array.from(found).sort();
    }

    /** the parameters a view declares (its interface), [] when it declares none */
    static declared(view: { items?: any; property?: { parameters?: ViewParameter[] } }): ViewParameter[] {
        return view?.property?.parameters ?? [];
    }

    /** the template library: the views that declare an interface */
    static templates(views: any[]): any[] {
        return (views || []).filter(view => TemplateParams.declared(view).length > 0);
    }

    /** the parameters with one row added per declared parameter not present yet (its default as a value row) */
    static syncDeclared(params: GaugeTemplateParam[], declared: ViewParameter[]): GaugeTemplateParam[] {
        const result = [...(params || [])];
        (declared || []).forEach(declaration => {
            const key = TemplateParams.key(declaration?.name);
            if (!key || result.some(param => TemplateParams.key(param?.name) === key)) {
                return;
            }
            result.push({ name: key, kind: TemplateParamKind.value, value: declaration.default ?? null, variableId: null });
        });
        return result;
    }

    /** the declared parameters marked required that no parameter fills with a tag, a value or an item field */
    static missingRequired(params: GaugeTemplateParam[], declared: ViewParameter[]): string[] {
        return (declared || [])
            .filter(declaration => declaration?.required)
            .map(declaration => TemplateParams.key(declaration.name))
            .filter(key => !!key && !(params || []).some(param => {
                if (TemplateParams.key(param?.name) !== key) {
                    return false;
                }
                if (param.kind === TemplateParamKind.tag || param.kind === TemplateParamKind.item) {
                    return !!param.variableId;
                }
                return param.value !== undefined && param.value !== null && param.value !== '';
            }));
    }
}
