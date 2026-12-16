# PRD 027 — Controls sized in percent of the screen

Status: Approved 2026-12-16 by the project owner ("approved, go ahead with the plan"), with the proposals of
Q-1 to Q-3 as written. Request: "Can elements have width and height set to % like 100% or 80%", then "yes,
start the spec for percentage sizing".

## Problem

A view is drawn at a fixed size (the view's width × height, 1024 × 768 by default), and every element in it
has a fixed position and size in pixels. A main screen built for a desktop does not fit a phone:

1. **A control keeps its designed width.** A repeater drawn 900 px wide is still 900 px wide on a 390 px
   phone screen: the page scrolls sideways and most of the items are hidden.
2. **The only way to fit is to scale the whole view.** The layout zoom "auto resize" stretches the whole
   view to the window. On a portrait phone a landscape view becomes squashed and its text and buttons are
   too small to read or press.
3. **The content of a repeater could already adapt, but its box cannot.** The items of a repeater flow in
   rows and columns inside the repeater (layout direction, wrap), but the repeater itself never gets wider
   or narrower than drawn, so the items never reflow for a smaller screen.
4. **The workaround is a second view.** The engineer has to draw and maintain a separate phone view with
   the same content.

## Users

- **Engineers** who design the views in the editor and want one view to work on desktop, tablet and phone.
- **Operators** who open the views at runtime on a phone or a tablet, in portrait or landscape.

## Goals

- An engineer can give a control a width and/or a height in percent of the space where the view is
  shown, e.g. 100 % wide or 80 % high.
- At runtime the control follows the screen: it resizes when the window, the phone orientation or the
  space around the view changes, and its content (repeater items, table columns, chart) reflows.
- Views made before this change look and behave exactly as before.

## Non-goals

- Percent sizes for plain drawing elements (lines, rectangles, paths, texts, symbols, pipes, gauges drawn
  as shapes): they keep pixel sizes.
- Automatic rearranging of the controls of a view (e.g. putting two side-by-side repeaters under each
  other on a phone). This PRD only sizes and places controls; see the open question Q-2.
- Percent sizes for the view itself, for dialogs, cards and side panels.
- Separate designs per screen size (breakpoints) and a phone preview in the editor beyond what FR-9 asks.

## Functional requirements

- **FR-1 Which controls.** The controls whose content is a page element and not a drawing can be sized in
  percent: repeater, table, chart, graph, iframe, image, video, scheduler, recipe, panel (embedded view).
  Other elements do not offer the option.
- **FR-2 Units per dimension.** For each of width and height the engineer chooses **px** (today's
  behaviour, the default) or **%**. Width and height are chosen independently (e.g. width 100 %, height
  400 px).
- **FR-3 Reference area.** A percentage is of the **visible area of the view**: the part of the window where
  the view is shown, without the header bar and the side menu, as it is at that moment. 100 % wide means
  as wide as that area; 50 % means half of it.
- **FR-4 Position.** A control sized in percent keeps its left/top position as drawn, unless the engineer
  sets a percent position too: left and top can also be given in % of the same area. A control that would
  go past the right or bottom edge of the area is not cut: the area scrolls, as it does today.
- **FR-5 Limits.** For a percent size the engineer can set a minimum and a maximum in px (e.g. 100 % wide,
  at least 320 px, at most 1200 px), so a control does not become unusably small or wide.
- **FR-6 Follows the screen.** At runtime a percent-sized control resizes at once when the window is
  resized, the device is rotated, the side menu opens or closes, or the header bar is shown or hidden.
  Its content reflows (repeater items wrap into the new width, a table or chart redraws at the new size)
  without reloading the view or losing its state (search text, scroll position, selection).
- **FR-7 Zoom modes.** With the layout zoom "disabled" and "enabled" percentages apply as in FR-3. With
  "auto resize" the whole view is scaled, so percentages are computed against the view's designed size
  (the result is the same as today's pixel behaviour); the property dialog says so.
- **FR-8 Embedded views.** In a view shown inside another one (panel, view dialog, card, repeater item),
  percentages are of the space of that container, not of the window.
- **FR-9 Editor.** In the editor a percent-sized control is drawn at the size it would have on a screen
  of the view's designed size, and its property shows the unit. Resizing it with the mouse updates the
  percentage. A visible mark tells a percent-sized control from a fixed one.
- **FR-10 Compatibility.** A view saved without percent sizes looks and behaves as before in the editor
  and at runtime. A project with percent sizes opened by an older server/client shows the controls at
  their designed pixel size (no error, no data loss when saved back by the new version).
- **FR-11 Docs.** The views how-to explains percent sizing and how to make a phone-friendly screen
  with it.

## Acceptance criteria

- **AC-1** The property dialog of each control of FR-1 offers px/% for width and height; other elements
  do not. (FR-1, FR-2)
- **AC-2** A repeater set to 100 % wide in a 1024 × 768 view fills the visible width in windows 1280,
  768 and 390 px wide, with no horizontal page scrollbar; its items wrap into the width. (FR-3, FR-6, goal)
- **AC-3** A control 50 % wide with left 50 % sits in the right half of the visible area at 1280 and 390 px.
  (FR-4)
- **AC-4** A control 100 % wide with min 320 px and max 800 px is 320 px wide in a 300 px window (the
  area scrolls) and 800 px wide in a 1280 px window. (FR-5)
- **AC-5** Resizing the window, rotating the device (emulated), toggling the side menu and the header bar
  resize the control without a reload; a repeater keeps its search text and scroll position. (FR-6)
- **AC-6** With zoom "auto resize" a percent-sized control has the same size relative to the view as at
  the designed size; the dialog shows the note. (FR-7)
- **AC-7** A 100 %-wide table inside a panel that shows its view at 600 px is 600 px wide. (FR-8)
- **AC-8** In the editor a percent-sized control shows its unit and mark; dragging its handle changes the
  percentage; undo restores it. (FR-9)
- **AC-9** Existing views (the regression views of the client tests and a project made before this
  change) render the same as before, pixel for pixel. (FR-10)
- **AC-10** A view with percent sizes, loaded by the previous build, shows the controls at their designed
  size; saved back by the new build, the percent settings are still there. (FR-10)
- **AC-11** `docs/HowTo-Views.md` has the section; CHANGELOG and Known limitations are updated. (FR-11)

## Open questions (for approval)

- **Q-1** Is the list of FR-1 right? Proposal: start with all page-element controls; buttons, inputs,
  selects, switches and sliders keep pixels for now (they are small and their look is drawn).
- **Q-2** The two-repeater main screen: with this PRD the engineer can make both 100 % wide and put the
  second below the first (top in px or %), which suits a phone but not a desktop. Should a later spec add
  "stack the controls on narrow screens" (a breakpoint), or is one layout for all screens enough for now?
- **Q-3** Should a view itself get a "fit width" mode (designed width follows the window, height grows),
  so plain drawing elements stay put while percent controls adapt? Proposal: out of scope, note it as a
  limitation.
