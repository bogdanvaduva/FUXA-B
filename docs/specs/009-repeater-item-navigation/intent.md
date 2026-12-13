# Intent 009 — Repeater items open the view named by the item

## Why

A main menu built from a Repeater is the natural use of a DB-fed Repeater: one row per menu
entry (label + target view), one designed template entry. Today a click on a template control
opens the **fixed** destination view configured in the event; the item's fields are passed to
that view as `@field` placeholders, but the destination itself cannot come from the item. Every
menu entry therefore opens the same view, which makes a DB-driven menu impossible.

## Who

Project builders who keep navigation (or per-equipment pages, per-site pages) in a database
table and want the Repeater menu to follow it, without redesigning a button per destination.

## Outcome

A template control's navigation destination can be the placeholder `@field` (e.g. `@view`):
clicking the item opens the view whose id or name is the item's `view` field. Fixed
destinations keep working unchanged. The editor can enter an `@field` destination.

## Non-goals

- Resolving `@field` in non-navigation event parameters (set-value, iframe/tab addresses,
  script parameters) — untouched by this change.
- Dynamic-map marker navigation (separate code path in the maps view).
- Placeholders embedded inside a longer destination string (e.g. `page_@id`); the whole
  destination must be exactly `@field`.
