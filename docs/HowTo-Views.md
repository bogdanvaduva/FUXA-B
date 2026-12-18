# Views and controls

A **view** is one screen of the project: a process picture, an overview, a detail page of a machine. You draw it in
the editor with shapes and controls, and you **bind** them to tags so they show live values and let the operator
change set points. This page covers the steps in the order you do them: create the view, place and bind controls,
bind shapes, animate, and make the view fit phones and tablets ([section 7](#7-fit-phones-and-tablets-sizes-in-percent)).

Before you start, you need a connection with tags ([Devices and Tags](HowTo-Devices-and-Tags.md)), or internal tags to
try without a device.

## 1. Create a view

Open the editor and the **Views** panel on the left (from the Setup rail, **Design → Views**). Click **+** at the top
of the panel: the **View properties** dialog opens. Enter a name and choose **Canvas/SVG** as the view type.

![](images/add-view.png)

To change a view later, open its menu (⋮) and choose **Property**.

![](images/property-view.png)

Set the size and the background of the view. Choose the size of the screen the view is shown on (a 1920 × 1080
control-room monitor, a 1280 × 800 panel PC), so the operators don't have to scroll.

![](images/property-view2.png)

Which view opens first, and the menu to reach the others, are set in the layout: see [UI Layout](HowTo-UI-Layout.md).

## 2. Show and change values: controls

Controls show a tag's value or let the operator write it. Place a control on the view, open its properties and choose
the tag in the **Properties** tab.

A control can also be bound to a **name** (`@p1`) instead of a tag: a view designed that way is a template, and a Panel that shows it fills the names with tags of any device, fixed values or item fields. See [Templates](HowTo-Templates.md#31-panel-with-parameters).

| Control | Use it to |
|---|---|
| **Output** | Show a value (a level, a temperature) with its unit and format |
| **Input** | Let the operator type a value (a set point) |
| **Select** | Let the operator choose one of a list of values (a mode) |
| **Slider** | Let the operator set a value in a range |
| **Switch** | Show and change an on/off state |

**Output:**

![](images/fuxa-output-control.gif)

**Input:**

![](images/fuxa-input-control.gif)

**Select:**

![](images/fuxa-select-control.gif)

**Slider:**

![](images/fuxa-slider-control.gif)

### Switch

Bind a **Switch** to the tag it should control in the **Properties** tab. The Switch shows the tag's state and writes
its configured **On Value** or **Off Value** when operated. No **Toggle Value** click event is needed.

Do not add a **Toggle Value** click event targeting the same tag (and the same bits when using a bitmask). Both the
binding and the event write the tag, so the event can undo the Switch's change. Remove the duplicate event and keep the
binding.

For an event-driven toggle, use a shape or button with a [Toggle Value event](HowTo-configure-events.md#toggle-value)
and select its target tag. A bound Switch can still run scripts, navigate, or toggle a different tag or different bits
through events.

Who may operate a control (only operators, only some roles) is set in the control's properties; see
[Settings › Authentication](Settings.md#authentication).

## 3. Show the state of the process: shapes

Shapes draw the plant: tanks, pumps, valves, pipes, motors. Bound to a tag, a shape changes its colour, fill level or
visibility with the value (a pump turns green when it runs, a tank fills with the level).

Select the shape on the view, open its properties and choose the tag and the ranges (for example: 0 = grey, 1 = green,
2 = red for a fault).

![](images/fuxa-shapes.gif)

The **Process Engineering** shapes (tanks, ...) show a level directly:

![](images/fuxa-proceng.gif)

To draw your own shapes and add them to the library, see [Define Shapes](HowTo-define-Shapes.md).

## 4. Show flow: pipes

Draw the pipe on the view, then bind its animation to a tag (the pump's run signal, for example): the flow in the pipe
moves while the tag is on.

![](images/fuxa-pipe.gif)

## 5. Make it act: events

A click on a control or a shape can do more than write a value: open another view or a popup, toggle a value, run a
script. See [Configure Events](HowTo-configure-events.md).

## 6. Texts in several languages

The texts of a project (labels, buttons, menu and header items, alarm texts) can be shown in more than one language.
This is separate from the language of the editor itself (Settings → System → Language).

1. In **Setup → Language**, set the default language (for example `EN`) and add the others (for example `RO`,
   *Română*). The id is what the translations are keyed by: keep it the same once texts are translated.
2. In the same list, add a text: a name (`start`), its default value (`Start`) and a translation per language
   (`RO`: `Pornire`).
3. On the control or the text, write `@start` in the **Text or @TextID** field. A text that does not start with `@` is
   shown as written.
4. To let operators switch, turn on **Layout → Header → Show language** (it is hidden by default). The header then
   offers the languages; a choice is remembered for that user on that browser.
5. To give a user a language without the header, set **Language** on the user. A choice made in the header wins
   over it.

A text with no translation for the current language shows its default value.

## 7. Fit phones and tablets: sizes in percent

A view is drawn at a fixed size, and every element keeps the position and size you drew. On a screen narrower than
the view, the page scrolls sideways. For the controls that show a page rather than a drawing, you can set the
**width, height, left and top in percent** of the space where the view is shown. The control then follows the
screen: it gets wider or narrower when the window changes, when a phone is turned, or when the side menu or the
header bar is shown or hidden. Its content follows too (the items of a repeater wrap into the new width, a chart is
redrawn), without reloading the view.

These controls can be sized in percent: **Repeater, Table, Chart, Graph, Iframe, Image, Video, Scheduler, Recipe,
Panel**. Shapes, texts, pipes, buttons, inputs, selects, switches and sliders keep their pixel size.

**Set it:** select the control in the editor. In the right bar, open the **Size** panel under **Transform**,
choose `%` instead of `px` for the dimension and type the value:

| Field | What it means |
|---|---|
| **Width / Height** | Percent of the width / height of the space (1–100). **Min px** and **Max px** keep it in a range, for example 100 % wide but at least 320 px and at most 1200 px. |
| **Left / Top** | Position in percent of the same space (0–100). Left at 50 % starts the control in the middle. |
| `px` | The size or position you drew (the default). |

Switching a dimension to `%` starts at the value you drew (a 512 px wide control in a 1024 px view starts at 50 %).
After you resize or move the control with the mouse, the percentage follows. A control sized in percent has a
dashed blue outline in the editor.

**What "the space" is:**

* On the main page: the window without the header bar and the side menu.
* In a **Panel**, a card or a view dialog: the inside of the panel, card or dialog.
* With **Layout → Zoom → Auto-resize**, the whole view is scaled to the window, so the percentages are of the view's
  designed size (the control looks as drawn). The same holds in a Panel with **Scale mode** contain or stretch.
* In the editor the canvas is the designed size of the view: a control 100 % wide is drawn as wide as the view.

**Example: a main screen with two repeaters for a phone.** Set both repeaters to **Width 100 %** and **Left 0 %**,
and put the second one below the first (its **Top** in px, under the first one). In the Repeater **Layout**, choose
**Direction: Row** with **Wrap**: the items then fill the width of each screen and wrap into more rows on a phone.
On a desktop both repeaters span the whole window. To check how it looks on a phone, open the view in the browser
and use the browser's device mode (F12, then the phone icon).

**Limits:** a rotated or skewed control cannot be sized in percent (the Size panel says so). Controls are not
rearranged on a small screen: if two controls side by side don't fit, put them under each other, or use a separate
view for phones. Drawn elements keep their pixels; a view with a control sized in percent gets as wide as the
window, so empty designed space no longer makes the page scroll, but elements drawn further right still can. A
control 100 % wide that does not start at the left edge (left in px, not 0) is a few pixels wider than the window:
the view then settles a scrollbar's width narrower than the window instead of making the page scroll. Set **Left**
to 0 % to make it exactly as wide as the window.

## Next

* Trends of the history: [Chart Control](HowTo-Chart-Control.md).
* One view for several identical machines: [Use the same view](HowTo-use-same-view.md) and
  [Templates](HowTo-Templates.md).
* A list of machines or sites built from a database: [Repeater](HowTo-Repeater.md).
* Ready-made widgets: [Widgets](HowTo-Widgets.md).
