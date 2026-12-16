# Views and controls

A **view** is one screen of the project: a process picture, an overview, a detail page of a machine. You draw it in
the editor with shapes and controls, and you **bind** them to tags so they show live values and let the operator
change set points. This page covers the steps in the order you do them: create the view, place and bind controls,
bind shapes, animate.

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

## Next

* Trends of the history: [Chart Control](HowTo-Chart-Control.md).
* One view for several identical machines: [Use the same view](HowTo-use-same-view.md) and
  [Templates](HowTo-Templates.md).
* A list of machines or sites built from a database: [Repeater](HowTo-Repeater.md).
* Ready-made widgets: [Widgets](HowTo-Widgets.md).
