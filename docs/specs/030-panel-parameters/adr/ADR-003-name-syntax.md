# ADR-003 — The template's names are `@name` placeholders

## Context

The content view is designed with names instead of tags. A name could be a plain word (`p1`) or the
existing placeholder syntax (`@p1`).

## Decision

Use `@name` (the marker of `PlaceholderDevice.id = '@'`), and store the parameter names as typed
(`p1` and `@p1` are both accepted, normalized to `@p1`).

## Reasons

* It is the syntax bSCADA already resolves: `@field` in a gauge's tag, in a text, in a chart line, in events
  and actions (Repeater items, Target Device, map points). A template composes with all of them with no
  translation step, and a control copied between a Repeater template and a Panel template works unchanged.
* A plain name can collide with a real tag id (`t_...`), a device id (`d_...`) or a project text id; a string
  starting with `@` cannot, so a designed view can never accidentally read a real tag.
* `FuxaViewComponent` leaves non-`@` strings alone: a plain name would need a new marker anyway.

## Consequences

* The instance dialog lists the `@name` placeholders found in the content view (JSON scan) to fill them.
* A text parameter of a tag shows the tag entry; `@p1.value` shows the value (documented).
