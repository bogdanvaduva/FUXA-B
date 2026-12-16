# Data model 027 — Controls sized in percent of the screen

Status: Approved 2026-12-16 with the design (the project owner approved design, implementation, verification,
tests and commit in advance: "approved, go ahead with the design, approve the implementation, verify, test
and commit").

## `GaugeSettings.sizing` (client model `_models/hmi.ts`, stored in the view's `items`)

```ts
export type SizeUnit = 'px' | '%';

export interface SizeValue {
    unit: SizeUnit;
    /** percent of the reference area (unit '%'); ignored for 'px' (the SVG holds the pixels) */
    value: number;
    /** width/height only: lower and upper bound in px of the resolved size */
    min?: number;
    max?: number;
}

export interface GaugeSizing {
    width?: SizeValue;
    height?: SizeValue;
    left?: SizeValue;
    top?: SizeValue;
}

export class GaugeSettings {
    // ... existing fields
    /** spec 027: width/height/left/top in percent of the view's visible area */
    sizing?: GaugeSizing;
}
```

Example, a repeater 100 % wide (at least 320 px), 60 % high, left at 0 %, top as drawn:

```json
"OXC_12": {
  "id": "OXC_12", "type": "svg-ext-own_ctrl-repeat", "name": "repeater_1", "property": { "...": "..." },
  "sizing": {
    "width":  { "unit": "%", "value": 100, "min": 320 },
    "height": { "unit": "%", "value": 60 },
    "left":   { "unit": "%", "value": 0 }
  }
}
```

### Rules

| Rule | |
|---|---|
| Missing `sizing`, missing dimension, `unit: 'px'` | the designed pixels of the SVG are used (today's behaviour). |
| `value` | `%`: width/height 1–100, left/top 0–100 (two decimals kept). |
| `min`, `max` | width/height only, 0–100000 px, `min ≤ max`; either may be missing. |
| Stored with only px dimensions | the editor removes `sizing` (no empty objects in the project). |
| Types | only the controls of `SIZABLE_TYPES` (below); `sizing` on any other element is ignored. |
| Older builds | ignore the key; the items are saved back as objects, so the key stays. |

### `SIZABLE_TYPES` (FR-1, Q-1)

| Control | Type prefix |
|---|---|
| Repeater | `svg-ext-own_ctrl-repeat` |
| Table | `svg-ext-own_ctrl-table` |
| Chart | `svg-ext-html_chart` |
| Graph | `svg-ext-html_graph` |
| Iframe | `svg-ext-own_ctrl-iframe` |
| Image | `svg-ext-own_ctrl-image` |
| Video | `svg-ext-own_ctrl-video` |
| Scheduler | `svg-ext-own_ctrl-scheduler` |
| Recipe | `svg-ext-own_ctrl-recipe` |
| Panel | `svg-ext-own_ctrl-panel` |

## SVG

The group of a control (`<g id type>` → `<rect>` + `<foreignObject id="H-…">`) is unchanged. A control with at
least one percent dimension carries `data-sizing="%"` on its group: the editor shows the mark with it; the runtime
does not read it (it reads `sizing`). The SVG's `rect` and `foreignObject` always hold the rectangle at the view's
designed size.

## No server change

The server stores the view items as they come (`POST /api/projectData`); no table, setting or API changes.
