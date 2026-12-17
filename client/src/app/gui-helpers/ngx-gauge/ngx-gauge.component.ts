import { Component, OnInit, AfterViewInit, OnChanges, ViewChild, HostListener, ElementRef, Input, SimpleChanges, OnDestroy } from '@angular/core';

import { GaugeOptions, GaugeType } from './gaugeOptions';
import { Utils } from '../../_helpers/utils';
import { Subject, interval, take, takeUntil } from 'rxjs';

declare const Gauge: any;
declare const Donut: any;

// In Electron (nodeIntegration: true), gauge.js detects module.exports and skips setting window globals.
// Fall back to require() to get the CommonJS export directly.
function getGaugeClasses(): { Gauge: any, Donut: any } {
    if (typeof Gauge !== 'undefined') {
        return { Gauge, Donut };
    }
    return require('../../../assets/lib/gauge/gauge.js');
}

@Component({
    selector: 'ngx-gauge',
    templateUrl: './ngx-gauge.component.html',
    styleUrls: ['./ngx-gauge.component.css']
})
export class NgxGaugeComponent implements OnInit, AfterViewInit, OnDestroy, OnChanges {

    @Input() public id: string;
    @Input() public options: GaugeOptions;
    @Input() public value: any;
    @ViewChild('panel', {static: false}) public panel: ElementRef;
    @ViewChild('gauge', {static: false}) public canvas: ElementRef;
    @ViewChild('gaugetext', {static: false}) public gaugetext: ElementRef;

    private destroy$ = new Subject<void>();

    gauge: any;
    type = GaugeType.Gauge;
    defOptions = new GaugeOptions();
    initialized = false;
    private lastValue: number;

    constructor() { }

    ngOnInit() {
        this.options = Object.assign(this.defOptions, this.options);
    }

    ngAfterViewInit() {
        interval(100).pipe(
            take(10),
            takeUntil(this.destroy$)
        ).subscribe(() => {
            this.onResize(null);
            this.setOptions(this.options);
        });
    }

    ngOnDestroy() {
        try {
            // The editor may invoke this hook when removing the gauge, before Angular
            // invokes it again while destroying the view. Completing is safe to repeat;
            // unsubscribing the Subject itself would make a later next() throw.
            this.destroy$.next(null);
            this.destroy$.complete();
        } catch (e) {
            console.error(e);
        }
    }

    ngOnChanges(changes: SimpleChanges) {
        if (this.gauge) {
            if (changes) {
                if (changes.value) {
                    this.setValue(changes.value.currentValue);
                }
            }
        }
    }

    @HostListener('window:resize', ['$event'])
    onResize(event) {
        let canvas = this.canvas.nativeElement;
        let w = canvas.parentNode.clientWidth;
        let h = canvas.parentNode.clientHeight;
        if (w < h) {h = w;}
        this.canvas.nativeElement.height = h;
        this.canvas.nativeElement.width = w;
        this.reini();
    }

    resize(height?, width?) {
        if (height && width) {
            this.canvas.nativeElement.height = height;
            this.canvas.nativeElement.width = width;
            this.reini();
        } else {
            this.onResize(null);
        }
    }

    private reini() {
        if (this.gauge) {
            this.render();
        }
        if (!this.initialized) {
            this.init(this.type);
        }
    }

    private render() {
        this.gauge.setOptions(this.options);
        // bSCADA: gauge.setOptions() puts the pointer color back on the needle: take the zone color
        // again before drawing, also on a resize (the text kept it, the needle did not)
        this.applyZoneColor(false);
        this.gauge.ctx.clearRect(0, 0, this.gauge.ctx.canvas.width, this.gauge.ctx.canvas.height);
        this.gauge.render();
    }

    setValue(val) {
        let value = Utils.toFloatOrNumber(val);
        value = Math.max(value, Number(this.options.minValue));
        value = Math.min(value, Number(this.options.maxValue));
        this.lastValue = value;
        this.gauge.set(value);
        this.applyZoneColor(false);
    }

    /**
     * With 'colorByZone' enabled, the needle and the value text take the color
     * of the static zone that contains the current value (pointer color otherwise).
     * The saved options are not changed, only the pointers' own copy of them.
     * @param redraw redraw the canvas now (no animation pending)
     */
    private applyZoneColor(redraw: boolean) {
        if (!this.gauge || this.lastValue === undefined || !this.options) {
            return;
        }
        const baseColor = this.options.pointer?.color;
        let color = baseColor;
        if (this.options.colorByZone && this.options.staticZones?.length) {
            const zone = this.options.staticZones.find(z =>
                z?.strokeStyle && this.lastValue >= Number(z.min) && this.lastValue <= Number(z.max));
            if (zone) {
                color = zone.strokeStyle;
            }
        }
        if (this.gaugetext?.nativeElement && color) {
            this.gaugetext.nativeElement.style.color = color;
        }
        const pointers: any[] = this.gauge.gp || [];
        let changed = false;
        pointers.forEach(gp => {
            if (gp.options && color && gp.options.color !== color) {
                gp.options.color = color;
                changed = true;
            }
        });
        if (changed && redraw) {
            this.gauge.ctx.clearRect(0, 0, this.gauge.ctx.canvas.width, this.gauge.ctx.canvas.height);
            this.gauge.render();
        }
    }

    setOptions(options: GaugeOptions) {
        this.options = options;
        // if (options.backgroundColor) {
        //     this.panel.nativeElement.style.backgroundColor = options.backgroundColor;
        // }
        this.gauge.animationSpeed = options.animationSpeed;
        this.gauge.minValue = options.minValue;
        this.gauge.maxValue = options.maxValue;
        this.gaugetext.nativeElement.style.fontSize = options.fontSize + 'px';
        if (options.fontFamily) {
            this.gaugetext.nativeElement.style.fontFamily = options.fontFamily;
        }
        if (options.pointer && options.pointer.color) {
            this.gaugetext.nativeElement.style.color = options.pointer.color;
        }
        this.gaugetext.nativeElement.style.top = options.textFilePosition + '%';
        // render() gives the needle and the text the zone color again (colorByZone)
        this.render();
    }

    getOptions() {
        return this.options;
    }

    init(type: GaugeType) {
        this.type = type;
        const { Gauge: GaugeClass, Donut: DonutClass } = getGaugeClasses();
        if (type === GaugeType.Gauge) {
            this.gauge = new GaugeClass(this.canvas.nativeElement);
            this.gauge.setTextField(this.gaugetext.nativeElement);
        } else if (type === GaugeType.Zones) {
            this.gauge = new GaugeClass(this.canvas.nativeElement);
            this.gauge.setTextField(this.gaugetext.nativeElement);
        } else if (type === GaugeType.Donut) {
            this.gauge = new DonutClass(this.canvas.nativeElement);
            this.gauge.setTextField(this.gaugetext.nativeElement);
        }
        const value = Number(this.options.minValue) + 1;
        this.setOptions(this.options);
        this.setValue(value);
        this.initialized = true;
    }
}
