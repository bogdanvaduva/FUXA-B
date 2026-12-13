# PRD 009 — Repeater item navigation destination from the item field

## Problem

In a Repeater template view, the click events of the template controls run with the clicked
item's fields available as placeholder values. But the destination view of a navigation event
(open view, open window/card, open dialog, set view in panel) is a fixed id/name stored in the
event. A DB-driven menu — one row per entry, each row naming its own target view — cannot be
built: every entry would open the same view.

## Requirements

- **FR-1 Per-item destination.** When a template control's navigation event destination is
  exactly `@field`, clicking an item opens the view whose id **or name** equals the item's
  `field` value (the same matching the fixed destination uses today). Applies to the actions
  that carry a view destination: open view, open window, open dialog, open card and
  set-view-in-panel.
- **FR-2 Fixed destinations unchanged.** A destination that is not exactly `@field` behaves
  exactly as before, in Repeaters and everywhere else.
- **FR-3 Missing field is a no-op.** If the item has no such field, or its value is empty, the
  click opens nothing — the same outcome as a destination naming an unknown view today.
- **FR-4 Item data still passed on.** The destination view continues to receive the item fields
  as placeholder values (`@label`, …), as today.
- **FR-5 Editor support.** In the event editor, a destination beginning with `@` can be entered
  and shown (text input instead of the view list), and there is a way to switch a destination
  into `@field` mode. Fixed destinations keep using the view list.
- **FR-6 Built menu (acceptance scenario).** In the running project `default`: a `fuxa_menu`
  table (label, view, order) read by a Repeater DB line on the PostgreSQL project-DB node, a
  `MenuEntry` template view (button `@label`, click opens `@view`), and a `MainMenu` host view
  with the Repeater, reachable from the header navigation. Clicking an entry opens the view
  named by its row.

## Acceptance criteria

- **AC-1** Given a DB line whose rows have a `view` column, **when** a template button's click
  destination is `@view`, **then** clicking an item opens the view with that name/id.
- **AC-2** Given a fixed destination in a template (or any control outside a Repeater),
  **when** clicked, **then** it opens exactly as before this change.
- **AC-3** Given `@view` with the item lacking `view` (or empty), **when** clicked, **then**
  nothing opens and no error breaks the page.
- **AC-4** Given a non-navigation event whose parameter starts with `@`, **then** it is not
  resolved by this change (set-value writes the literal as before).
- **AC-5** Given the editor event dialog, **when** a destination is `@view`, **then** it shows
  as editable text; **when** it is a fixed view, **then** the view list shows it — both survive
  a save/reopen round-trip.
- **AC-6** The built `MainMenu` view renders one entry per `fuxa_menu` row and clicking an
  entry opens the named view (verified against the running server).
- **AC-7** Client and server suites stay at baseline (client: only the known pre-existing
  failures); production `client/dist` rebuilt.
