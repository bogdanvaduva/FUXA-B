import { Component, ComponentFactoryResolver, ViewContainerRef } from '@angular/core';
import { GaugeActionsType, GaugeSettings, GaugeStatus, Hmi, Variable, GaugePanelProperty, GaugeTemplateParam } from '../../../_models/hmi';
import { Tag } from '../../../_models/device';
import { GaugeBaseComponent } from '../../gauge-base/gauge-base.component';
import { GaugeDialogType } from '../../gauge-property/gauge-property.component';
import { Utils } from '../../../_helpers/utils';
import { TemplateParams } from '../../../_helpers/template-params';
import { FuxaViewComponent } from '../../../fuxa-view/fuxa-view.component';
import { GaugesManager } from '../../gauges.component';
import { ProjectService } from '../../../_services/project.service';
import { HmiService } from '../../../_services/hmi.service';

/**
 * bSCADA: spec 030 (docs/specs/030-panel-parameters). A Panel embeds a content view and can give it
 * parameters: the content view is designed with names only ('@p1', '@label': '@name' placeholders,
 * ADR-003), an instance fills each name with a tag of any device, a fixed value, or a field of the view
 * that holds it (ADR-001). The other values of the hosting view are inherited unless a parameter binds the
 * same name. The resolution is the one of FuxaViewComponent (ADR-002), the Panel only builds the values
 * and the tag mapping. The legacy variablesMapping of a Panel still works and is read as parameters.
 */
@Component({
    selector: 'app-panel',
    templateUrl: './panel.component.html',
    styleUrls: ['./panel.component.css']
})
export class PanelComponent extends GaugeBaseComponent {
    static TypeTag = 'svg-ext-own_ctrl-panel';
    static LabelTag = 'Panel';
    static prefixD = 'D-OXC_';

    static actionsType = { hide: GaugeActionsType.hide, show: GaugeActionsType.show };
    static hmi: Hmi;

    constructor(private projectService: ProjectService) {
        super();
    }

    static getSignals(pro: any) {
        let res: string[] = [];
        if (pro.variableId) {
            res.push(pro.variableId);
        }
        return res;
    }

    static getDialogType(): GaugeDialogType {
        return GaugeDialogType.Panel;
    }

    /** the parameters of a Panel: the saved ones, or the legacy mapping rows read as parameters */
    static getParams(property: GaugePanelProperty): GaugeTemplateParam[] {
        return property?.params ?? TemplateParams.fromMapping(property?.variablesMapping);
    }

    /** the mapping of the content view: the legacy rows plus the tag parameters (not doubled) */
    static getMapping(property: GaugePanelProperty): any[] {
        const params = property?.params ? TemplateParams.toMapping(property.params) : [];
        return [...(property?.variablesMapping ?? []), ...params];
    }

    static processValue(ga: GaugeSettings, svgele: any, sig: Variable, gaugeStatus: GaugeStatus, gauge?: FuxaViewComponent) {
        try {
            const view = PanelComponent.hmi.views.find(x => x.name === sig.value);
            if (view) {
                gauge?.loadVariableMapping(PanelComponent.getMapping(ga?.property));
                // bSCADA: spec 027, a scaled child view keeps the percent sizes at its designed size
                if (gauge) {
                    gauge.scaledByParent = ga?.property?.scaleMode === 'contain' || ga?.property?.scaleMode === 'stretch';
                }
                gauge?.loadHmi(view, true);
                if (ga?.property?.scaleMode) {
                    Utils.resizeViewExt('.view-container', ga?.id, ga?.property?.scaleMode);
                }
            }
        } catch (err) {
            console.error(err);
        }
    }

    static initElement(gaugeSettings: GaugeSettings,
                       resolver: ComponentFactoryResolver,
                       viewContainerRef: ViewContainerRef,
                       gaugeManager: GaugesManager,
                       hmi: Hmi,
                       isview?: boolean,
                       parent?: FuxaViewComponent,
                       hmiService?: HmiService,
                       itemValues?: Record<string, any>): FuxaViewComponent {
        if (hmi) {
            PanelComponent.hmi = hmi;
        }
        let ele = document.getElementById(gaugeSettings.id);
        if (ele) {
            ele?.setAttribute('data-name', gaugeSettings.name);
            let svgPanelContainer = Utils.searchTreeStartWith(ele, this.prefixD);
            if (svgPanelContainer) {
                const factory = resolver.resolveComponentFactory(FuxaViewComponent);
                const componentRef = viewContainerRef.createComponent(factory);
                componentRef.instance.gaugesManager = gaugeManager;

                componentRef.changeDetectorRef.detectChanges();
                const loaderComponentElement = componentRef.location.nativeElement;
                svgPanelContainer.innerHTML = '';
                svgPanelContainer.appendChild(loaderComponentElement);

                componentRef.instance['myComRef'] = componentRef;
                componentRef.instance.parent = parent;
                componentRef.instance.viewIdPrefix = `${gaugeSettings.id}-`;
                if (!isview) {
                    let span = document.createElement('span');
                    span.innerText = PanelComponent.getEditorLabel(gaugeSettings);
                    svgPanelContainer.appendChild(span);
                    return null;
                }
                // spec 030: the template parameters, filled by this instance
                const property = <GaugePanelProperty>gaugeSettings.property;
                const getTag = (tagId: string): Tag => {
                    const tag: Tag = hmiService?.projectService?.getTagFromId(tagId) ?? null;
                    const value = hmiService?.variables?.[tagId]?.value;
                    if (!tag && value === undefined) {
                        return null;
                    }
                    return <Tag>{ ...(tag || { id: tagId, name: tagId }), value: value ?? tag?.value };
                };
                // the values of the hosting view, and those of the item of a Repeater
                const source = { ...(parent?.placeholderValues || {}), ...(itemValues || {}) };
                const inherited = property?.inheritPlaceholders !== false ? source : null;
                componentRef.instance.placeholderValues = TemplateParams.values(PanelComponent.getParams(property), inherited, getTag, source);
                componentRef.instance.loadVariableMapping(PanelComponent.getMapping(property));
                PanelComponent.processValue(gaugeSettings,
                                            null,
                                            <Variable> {
                                                value: gaugeSettings.property.viewName
                                            },
                                            null,
                                            componentRef.instance);
                componentRef.instance['name'] = gaugeSettings.name;
                return componentRef.instance;
            }
        }
    }

    static detectChange(gaugeSettings: GaugeSettings) {
        let ele = document.getElementById(gaugeSettings.id);
        if (ele) {
            ele.setAttribute('data-name', gaugeSettings.name);
            let span = Utils.searchTreeStartWith(ele, this.prefixD)?.querySelector(':scope > span');
            if (span) {
                span.innerText = PanelComponent.getEditorLabel(gaugeSettings);
            }
        }
    }

    private static getEditorLabel(gaugeSettings: GaugeSettings): string {
        return gaugeSettings.name ? `Panel: ${gaugeSettings.name}` : 'Panel';
    }
}
