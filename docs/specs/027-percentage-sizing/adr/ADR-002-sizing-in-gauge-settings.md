# ADR-002 — Percent settings in `GaugeSettings.sizing`; the SVG keeps the designed pixels

Status: Accepted 2026-12-16 (approved with the plan).

## Context

The settings must survive saving, copy/paste, view export/import, project revisions (spec 003) and an
older build (FR-10). Places: attributes in the SVG (`data-sizing` on the group), the control's `property`
(different class per control, each with its own property dialog), or the element's `GaugeSettings`, which
every control has.

## Decision

An optional `sizing` object on `GaugeSettings`, next to `property` and `visibility`:

```ts
interface SizeValue { unit: 'px' | '%'; value: number; min?: number; max?: number; }
interface GaugeSizing { width?: SizeValue; height?: SizeValue; left?: SizeValue; top?: SizeValue; }
```

A missing dimension, or `unit: 'px'`, means the designed pixels in the SVG. The SVG always holds the
rectangle of the control at the designed size of the view (the editor keeps it in step, ADR-004).

## Consequences

One place for every control, no change to the control property dialogs. An older build ignores the
unknown key and shows the designed pixels; it keeps the key in the item object when it saves the view
(items are stored as they are). Copy/paste and export take the settings along with the element settings.
A project revision compares the whole item, so a change of `sizing` is a change like any other.
