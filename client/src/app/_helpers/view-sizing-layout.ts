/**
 * bSCADA: spec 027 (docs/specs/027-percentage-sizing), runtime layout of the controls sized in percent.
 * One instance per shown view: resolves GaugeSettings.sizing against the reference area (the element that
 * holds the view), writes the pixels into the control's rect and foreignObject, and sizes the view's SVG to
 * its content. A ResizeObserver on the area runs it again, at most once per animation frame (ADR-001, ADR-003).
 */
import type { GaugeSizing } from '../_models/hmi';
import { Area, Rect, contentExtent, isSizable, isTranslation, normalizeSizing, resolveRect } from './control-sizing';

export interface SizedControl { id: string; sizing: GaugeSizing; }

export interface ViewSizingOptions {
    /** designed size of the view (view.profile) */
    designed: Area;
    /** the view is scaled as a whole (zoom auto resize, panel contain/stretch): percentages follow the designed size */
    scaled: boolean;
    /** a control got a new size (chart and graph redraw at a given size) */
    onResized?: (id: string, width: number, height: number) => void;
    /** observe the area (default true) */
    observe?: boolean;
}

interface ControlState {
    id: string;
    sizing: GaugeSizing;
    geometry: ControlGeometry;
    designed: Rect;
    rect?: Rect;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const attr = (element: Element, name: string) => parseFloat(element.getAttribute(name)) || 0;

export interface ControlGeometry {
    /** the rect and the foreignObject of the control, written together */
    elements: Element[];
    /** translation from the foreignObject's coordinates to the root's */
    offset: { x: number; y: number };
    /** rectangle of the control in the root's coordinates */
    rect: Rect;
}

/** transform from an element's coordinates to the root's (the transforms of its ancestors and its own) */
function matrixToRoot(element: Element, root: Element): DOMMatrix {
    const chain: Element[] = [];
    for (let current: Element = element; current && current !== root; current = current.parentElement) {
        chain.unshift(current);
    }
    let matrix = new DOMMatrix();
    for (const current of chain) {
        // read the items one by one: consolidate() would rewrite the element's transform
        const transform = (current as SVGGraphicsElement).transform?.baseVal;
        for (let i = 0; i < (transform?.numberOfItems || 0); i++) {
            const m = transform.getItem(i).matrix;
            matrix = matrix.multiply(new DOMMatrix([m.a, m.b, m.c, m.d, m.e, m.f]));
        }
    }
    return matrix;
}

/**
 * the parts and the rectangle of a control group (g > rect + foreignObject) in the coordinates of root;
 * null without a foreignObject or when the control is rotated, skewed or scaled
 */
export function controlGeometry(group: Element, root: Element): ControlGeometry {
    if (!group) {
        return null;
    }
    const children = Array.from(group.children);
    const foreignObject = children.find(child => child.localName === 'foreignObject');
    const rect = children.find(child => child.localName === 'rect' && child.namespaceURI === SVG_NS);
    if (!foreignObject) {
        return null;
    }
    const matrix = matrixToRoot(foreignObject, root);
    if (!isTranslation(matrix)) {
        return null;
    }
    const offset = { x: matrix.e, y: matrix.f };
    return {
        elements: [rect, foreignObject].filter(element => !!element),
        offset,
        rect: {
            x: attr(foreignObject, 'x') + offset.x,
            y: attr(foreignObject, 'y') + offset.y,
            width: attr(foreignObject, 'width'),
            height: attr(foreignObject, 'height'),
        },
    };
}

/** writes a rectangle (root coordinates) into the parts of a control; true when something changed */
export function applyRect(geometry: ControlGeometry, rect: Rect): boolean {
    const values = {
        x: String(rect.x - geometry.offset.x),
        y: String(rect.y - geometry.offset.y),
        width: String(rect.width),
        height: String(rect.height),
    };
    let changed = false;
    geometry.elements.forEach(element => {
        Object.entries(values).forEach(([name, value]) => {
            if (element.getAttribute(name) !== value) {
                element.setAttribute(name, value);
                changed = true;
            }
        });
    });
    return changed;
}

export class ViewSizingLayout {

    private controls: ControlState[] = [];
    private fixed: Area = { width: 0, height: 0 };
    private observer: ResizeObserver = null;
    private frame: number = null;
    private started = false;
    /** the last areas laid out, to notice a loop with the scrollbars of the area */
    private recent: Area[] = [];
    /** areas of a loop: the layout stays at their smallest size while the area is one of them */
    private pinned: Area[] = null;

    /** the controls of a view that can be sized and have a valid percent dimension */
    static controlsOf(items: { [id: string]: { id?: string; type?: string; sizing?: GaugeSizing } }): SizedControl[] {
        return Object.entries(items || {})
            .filter(([, item]) => item && isSizable(item.type))
            .map(([key, item]) => ({ id: item.id || key, sizing: normalizeSizing(item.sizing) }))
            .filter(control => !!control.sizing);
    }

    constructor(private svg: SVGSVGElement,
                private area: HTMLElement,
                private sized: SizedControl[],
                private options: ViewSizingOptions) {
    }

    start() {
        if (this.started || !this.svg) {
            return;
        }
        this.started = true;
        this.controls = this.sized.map(control => this.measure(control)).filter(control => !!control);
        this.fixed = this.measureFixed();
        this.layout();
        if (this.options.observe !== false && this.area && typeof ResizeObserver !== 'undefined') {
            this.observer = new ResizeObserver(() => this.schedule());
            this.observer.observe(this.area);
        }
    }

    stop() {
        this.started = false;
        this.observer?.disconnect();
        this.observer = null;
        if (this.frame !== null) {
            cancelAnimationFrame(this.frame);
            this.frame = null;
        }
    }

    /** one pass: resolve every control in the current area */
    layout() {
        if (!this.started) {
            return;
        }
        const area = this.stableArea();
        const rects: Rect[] = [];
        this.controls.forEach(control => {
            const rect = resolveRect(control.sizing, control.designed, area);
            rects.push(rect);
            applyRect(control.geometry, rect);
            const previous = control.rect || control.designed;
            control.rect = rect;
            if (previous.width !== rect.width || previous.height !== rect.height) {
                try {
                    this.options.onResized?.(control.id, rect.width, rect.height);
                } catch (err) {
                    console.error(err);
                }
            }
        });
        if (!this.options.scaled) {
            const extent = contentExtent(area, this.fixed, rects);
            this.setAttribute(this.svg, 'width', String(extent.width));
            this.setAttribute(this.svg, 'height', String(extent.height));
            if (this.svg.hasAttribute('viewBox')) {
                this.setAttribute(this.svg, 'viewBox', `0 0 ${extent.width} ${extent.height}`);
            }
        }
    }

    /** the rectangle of a control after the last pass (tests, diagnostics) */
    rectOf(id: string): Rect {
        return this.controls.find(control => control.id === id)?.rect;
    }

    private schedule() {
        if (this.frame !== null || !this.started) {
            return;
        }
        this.frame = requestAnimationFrame(() => {
            this.frame = null;
            this.layout();
        });
    }

    /**
     * the area to lay out in. A view that fills its area exactly can make the area's scrollbars appear (the
     * area gets smaller, the view fits, the scrollbars go, the area grows, the view overflows...): a loop that
     * redraws the page every frame. When the area comes back to a size laid out just before, the layout keeps
     * the smallest of those sizes until the area takes another size (a window resize).
     */
    private stableArea(): Area {
        const area = this.currentArea();
        if (this.options.scaled) {
            return area;
        }
        const same = (a: Area, b: Area) => a.width === b.width && a.height === b.height;
        const smallest = (areas: Area[]) => ({
            width: Math.min(...areas.map(item => item.width)),
            height: Math.min(...areas.map(item => item.height)),
        });
        if (this.pinned) {
            if (this.pinned.some(item => same(item, area))) {
                return smallest(this.pinned);
            }
            this.pinned = null;
        }
        const last = this.recent[this.recent.length - 1];
        const index = this.recent.findIndex(item => same(item, area));
        if (last && !same(last, area) && index >= 0) {
            this.pinned = this.recent.slice(index).concat(area);
            this.recent = [];
            return smallest(this.pinned);
        }
        if (!last || !same(last, area)) {
            this.recent = [...this.recent.slice(-3), area];
        }
        return area;
    }

    private currentArea(): Area {
        const designed = this.options.designed;
        if (this.options.scaled || !this.area) {
            return { width: designed.width, height: designed.height };
        }
        return {
            width: this.area.clientWidth || designed.width,
            height: this.area.clientHeight || designed.height,
        };
    }

    private setAttribute(element: Element, name: string, value: string) {
        if (element.getAttribute(name) !== value) {
            element.setAttribute(name, value);
        }
    }

    private findById(id: string): Element {
        return Array.from(this.svg.querySelectorAll('[id]')).find(element => element.id === id) || null;
    }

    private measure(control: SizedControl): ControlState {
        const group = this.findById(control.id);
        if (!group) {
            return null;        // removed by visibility (spec 008) or not in this view
        }
        const geometry = controlGeometry(group, this.svg);
        if (!geometry) {
            console.warn(`Control '${control.id}' is rotated, skewed or scaled: its percent size is ignored.`);
            return null;
        }
        return { id: control.id, sizing: control.sizing, geometry, designed: geometry.rect };
    }

    /** right/bottom of everything that is not sized, measured once (the sized groups hidden meanwhile) */
    private measureFixed(): Area {
        const designed = this.options.designed;
        const groups = this.controls.map(control => control.geometry.elements[0]?.parentElement as unknown as SVGElement).filter(group => !!group);
        const displays = groups.map(group => group.style.display);
        groups.forEach(group => group.style.display = 'none');
        try {
            const box = this.svg.getBBox();
            if (!box || (!box.width && !box.height)) {
                return { width: 0, height: 0 };
            }
            return { width: Math.max(0, box.x + box.width), height: Math.max(0, box.y + box.height) };
        } catch (err) {
            return { width: designed.width, height: designed.height };
        } finally {
            groups.forEach((group, index) => group.style.display = displays[index]);
        }
    }
}
