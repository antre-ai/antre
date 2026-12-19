# Design System

One set of tokens, one library of components, one style per control. New web UI
code is built from these parts; this page says which one to use and how to add
one. To see every component in every state:

```bash
cd crates/web/ui
npm run build:css
npm run gallery        # http://127.0.0.1:4180
```

| Where | What |
|-------|------|
| `ui/src/theme/tokens.json` | Colours, type, spacing, corners, heights, motion, layers. The generated `tokens.css`, `tokens.ts` and `tailwind.css` come from it: run `npm run build:theme`. |
| `ui/src/theme/ui.css` | The look of the library, one block per component. |
| `ui/src/components/ui/` | The components. |
| `ui/src/theme/icons.css` | The icons, as masks. `icons.ts`, their names as a type, is generated from it. |
| `ui/src/styles/` | The look of the app around the components, one file per area. `legacy.css` holds what the library replaces. |
| `ui/gallery/` | The gallery. Never part of the app. |

Pages that are not migrated yet still use older classes (`provider-btn`,
`provider-key-input`, `model-card`…) and `components/forms/`. Do not use them in
new code. Their rules are in `ui/src/styles/legacy.css`, which shrinks with each
migrated page and goes with the last one.

## The rules

1. **Use the component, not its class.** No raw `<button>`, `<input>`,
   `<select>` or `<textarea>` in a page. `an-*` classes belong to the library.
2. **Size, colour and width are props.** `className` is for placement only: a
   margin, a grid column. `ui.css` wins over a utility that sets the same thing.
3. **One primary action per group**, the last one of the group. What cancels
   comes before it. A page header, a dialog and a card are each one group.
4. **Controls in one row have one size**, so one height.
5. **Colours come from tokens.** No hex value in a component or a page.
6. **Blue-green (`lake`) is the only accent**: main action, link, focus,
   selection. **Gold (`lantern`) means an agent is present and working**, never
   a warning or a button. Green, orange, red and indigo are states.
7. **Texts go through the locales**, in the four languages, in sentence case. A
   button is a verb and its object: "Save the channel", not "OK". No emoji.

## Tokens

| Kind | Tokens | Use |
|------|--------|-----|
| Grounds | `ground-sunken`, `ground`, `raised`, `raised-2`, `overlay`, `scrim` | Wells and footers, page, cards and fields, hover, menus and dialogs, behind a dialog |
| Text | `ink-strong`, `ink`, `ink-muted` | Titles and labels, text, secondary text. `ink-faint` is under 4.5:1: decoration only |
| Lines | `line`, `line-strong` | Between rows and around cards; around controls |
| Accent | `lake`, `lake-hover`, `on-lake`, `lake-wash` | Fill, hover, text on the fill, selected ground |
| Agent presence | `lantern`, `lantern-ink`, `lantern-wash` | Dots and spinners; text; ground |
| States | `state-ok`, `-warn`, `-error`, `-info`, each with `-wash` | Text and icons; ground |
| Space | `--space-1` (4) `-2` (8) `-3` (12) `-4` (16) `-6` (24) `-8` (32) | See below |
| Corners | `--corner-s` (5) `-m` (8) `-l` (12) `-xl` (18) `-pill` | Small controls; controls; cards; dialogs; switches and dots |
| Heights | `--control-s`, `--control-m`, `--control-l` | 28, 34 and 44 px; 36, 44 and 44 px on touch |
| Layers | `--layer-sticky`, `-pane`, `-drawer`, `-modal`, `-menu`, `-toast` | No other `z-index` between two parts of the page |
| Type | `.an-type-title`, `-heading`, `-label`, `-body`, `-small`, `-caption`, `-code` | Page title, card title, label, text, dense text, hint, code |

In Tailwind they are `bg-raised`, `text-ink-muted`, `border-line`,
`rounded-corner-l`, `font-display`. Use those, not `bg-[var(--raised)]`.

**Spacing.** 8 px between controls of a group, 12 px inside a row or a card's
parts, 16 px between two fields and around a card's content, 24 px between
cards, 32 px or more between sections. The components have no outer margin: the
parent spaces them with `gap`.

## Components

States common to every control: hover, focus, `disabled`, error where it makes
sense, dark and light, touch. All names below are exported by
`components/ui/<File>.tsx`. Native attributes (`id`, `data-testid`, `aria-*`)
go to the root element, or to the control itself for a field and a choice. The
small marks (`Icon`, `Spinner`, `Kbd`, `Avatar`) take none.

`<Kbd keys={["Mod", "Shift", "O"]} />` writes a shortcut as on the user's
keyboard: symbols on a Mac, translated names elsewhere. `keyCombination` gives
the same as a text.

`busy` keeps a control in place and focused while it works, and ignores clicks:
buttons, chips, `Switch`, `Checkbox`, `RadioGroup`, `Segmented`, one option of
the choice cards.

### Actions

| Component | Variants and sizes | When |
|-----------|--------------------|------|
| `Button` | `neutral` (default), `primary`, `danger`, `ghost`, `link`; `sm`, `md`, `lg`; `block`, `icon`, `iconEnd`, `shortcut`, `pressed` | Something happens. `danger` opens or confirms what destroys data. `ghost` is for a quiet action beside others. `lg` is for login and onboarding |
| `ButtonLink` | Same looks and sizes, plus `external`, which opens a new tab and adds the arrow; no `pressed`, `busy` or `disabledReason` | Something opens. If it has an address, it is a link |
| `ExternalLink` | | The same inside a text |
| `IconButton`, `IconLink` | `sm` (default), `md`, `lg`; `tone` `danger`, `active` | The icon is known to everyone: close, delete, copy, refresh, "…". `label` is required |
| `MenuButton` | The "…" of a row, a button with a text, or a `chip` | More than two actions on a row, or rare ones |
| `SaveButton` + `useSaveState` | Ready, saving, saved, `disabledReason` | Saves a form that stays on screen |
| `CopyButton`, `CopyField` | With text, `iconOnly`; a value in a box | Copies a text. A secret that is shown once is a `CopyField` in a `Notice tone="warn"` whose action says it was copied |
| `FileButton` | Same looks and sizes; `accept`, `multiple`, `folder` | Picks files from the computer. `useFilePicker` does it for an icon button or an entry of a menu |

On a button, `busy` also shows a spinner: change the label with it
("Connecting…"). `disabledReason` blocks the button but keeps it in the
Tab order and says why; prefer it to `disabled` when the reason is not obvious.

A label that an agent, a server or the user wrote can be of any length:
`longLabel="cut"` keeps it on one line, with the whole text in the tooltip, and
`"wrap"` gives it the lines it needs. Without it, a label is cut where its
container ends and wraps in `Actions` and in the foot of a dialog. This needs a
label that is only text: no markup in the children.

### Fields

| Component | When |
|-----------|------|
| `TextField`, `TextAreaField`, `SelectField`, `ComboboxField`, `TagField` | A control with its `label`, `hint`, `error`, `required`. This is what a form uses |
| `Input`, `Textarea`, `Select`, `Combobox`, `TagInput` | The control alone, with an `aria-label`: a toolbar, a table cell. `sm` or `md`, except `Textarea` and `TagInput` |
| `EmojiField` | The emoji of an agent or a person, on the line of its name |
| `SliderField`, `Slider` | A number where about right is enough: a volume, a sensitivity |
| `DropZone` | The file that a form is about. It opens the picker too, and refuses the kinds that `accept` does not name |
| `SearchInput`, `PasswordInput` | Filters what is on screen; a secret, with a button to show it (`TextField type="password"` uses it) |
| `Field`, `Fieldset` | A label around something else; several controls under one question |
| `InlineEdit` | Renames a thing where its name is shown. `returnFocus` is what gets the focus back |

- The label is always visible. A placeholder is an example, never the label.
- `error` replaces `hint`: what is wrong, then what to do.
- `Select` up to about ten options; `Combobox` beyond, or when an option needs a
  second text. It has a search from ten options. `chip` draws it for a toolbar;
  `onSearch` and `status` are for options that come from a server. `groups` gives
  the groups a status and lets them fold: `folded: "auto"` folds all but the group
  of the option in use, until the user chooses. The owner keeps what `onFold` says
  and gives it back as `folded`, else the list forgets it when it closes.
- `suggestions` on `Input` and `TextField` proposes values and takes any other.
- An option that cannot be picked now keeps its place, with its
  `disabledReason`, and the arrows stop on it so that a screen reader says why.
  They pass over one that is only `disabled`. An option holds no button: what acts
  on it goes elsewhere.
- `FieldOptions` proposes options under, or above, a field that keeps the focus:
  commands and names in the composer. It takes the arrows, Enter, Tab and Escape
  before the field's own handlers, and only while it is drawn. The mouse picks by a
  click only: it does not change what Enter does. `preselect={false}` lets Enter
  send the text until an arrow has picked; Tab completes it with the first option.
- `InlineEdit` stays until its owner takes it away, so a refused name can be
  tried again. `Slider` follows the handle by itself: pass `onInput` only when
  something else must move with it, `onChange` to save.
- Choices (`Select`, `Checkbox`, `Switch`…) show what their owner holds, and go
  back when it refuses. Keep the value in state: do not read it from the DOM.
- `layout="row"` puts the label on the left: settings that each stand alone.
- `FormMessage` gives the outcome of a form beside its buttons.

### Choices

| Component | When |
|-----------|------|
| `Switch` | On or off, **applied at once** |
| `Checkbox` | On or off **saved later with the form**, or several items of a list |
| `RadioGroup` | One of a few, in a form; each option fits on a line. `inline` when they are short |
| `Segmented` | Two to four views or modes of the same content, applied at once |
| `TabBar` + `TabPanel` | The parts of a page. In a pane, `size="sm"`, with tabs that close (`onClose`, Delete, middle click) and move (`onReorder`, drag, Alt+Shift+Arrow). `dot` says that something runs or is new inside |
| `ChoiceCards`, `MultiChoiceCards` | One, or several, among fewer than twelve, when each needs a line of explanation |
| `ActionCards` | The same look, but a click acts: "add a channel" |
| `OptionList` in `<Dialog bare>` | Finds one thing among many from anywhere: the command palette |

In a group, the arrow keys move and choose. Pass `activation="manual"` when
choosing has a cost (a network call, a restart): the arrows then only move.

### Content

| Component | When |
|-----------|------|
| `Page` | The frame of every page: margins, width, space between its parts. `width="narrow"` for a form, `full` for logs or a terminal. Nothing inside sets a width of its own |
| `PageHeader` | Title, one line under it, the page's main action |
| `Section` | A titled part of a page, with a `hint` and `actions` |
| `Card` | One thing with its content. `active` for the one in use, `tone="danger"` for a danger zone, `flush` for a list or a table inside. No card in a card |
| `List` + `ListRow` | Things of one kind. `onSelect` or `href` makes the whole row clickable, and the `actions` stay separate. `expanded` is for a row that opens under itself, `pressed` for one that shows something somewhere else, `selected` for the current one; `trailing` is a short text at the end |
| `Table` | Figures to compare across rows. `rowAction` makes the rows act, and opens their `detail`: the first cell becomes the button, so it names the row. `stickyHeader` with a height in `className` scrolls the rows under the headers. On phones it scrolls; `stackOnPhone` turns rows into cards |
| `CodeBlock` | A command, JSON or an output, to read and copy. `showLabel` writes its name above, `wrap` breaks the lines, a `max-h-*` makes it scroll. Code written by an agent is drawn by `src/markdown/` |
| `KeyValue`, `Stat` | Facts about one thing; one figure |
| `Badge`, `StatusDot` | A state or a kind, in one or two words. Not clickable |
| `Chip`, `ChipButton` | A thing attached to another (file, branch); a filter that is on or off, or a `popup` in a toolbar. `iconOnly` where there is no room, with `useNarrow` (`hooks.ts`) to know it; `MenuButton` and `Combobox` have it too |
| `DropArea` | A part of a page that also takes dropped files: a folder, a chat. Always with a `FileButton`. A `DropZone` inside it takes its own files, and an open dialog covers it |
| `ResizeHandle` | The edge of a side panel, by dragging or with the arrows. Not on phones |
| `PathText` | A file path or an address on one line: the beginning is cut, and a copy takes it whole. Its full text is in a tooltip only, so put a `CopyField` beside one that has to be read on a phone |
| `Prose` | Text from Markdown: a reply, a help text, a skill |
| `Steps`, `Stepper` | Instructions to follow in order, without typing the numbers; the place in a wizard, which names the current step only: say the next one in the page when it matters |
| `Disclosure` | What most people never need |

### Feedback

| Component | When |
|-----------|------|
| `Notice` | Stays in the page until its cause is gone: an error to fix, a warning. `actions` fix it, `details` folds the raw error. `compact` is one line. `live="alert"` interrupts the screen reader; for news that can wait, put the notice in a wrapper with `aria-live="polite"` that is always in the page |
| `Toast` | The outcome of something the user just did, when the page does not show it. Never the only trace of an error. A page calls `showToast` (`ui.tsx`) and draws nothing, see below |
| `EmptyState` | Nothing yet: what would be here, and the button that adds the first one |
| `Loading`, `Spinner`, `Progress` | Waiting. `Progress` as soon as the end is known |
| `Dialog` | A task that leaves the page in place. Names the task, ends with its verb |
| `ConfirmDialog` | Before what cannot be undone. Asks with the name of the thing, says what is lost, repeats the verb: "Delete the key". Prefer an "Undo" toast when it can be undone. A page calls `confirmAction` (`confirm.tsx`) and draws nothing, see below |
| Menu: `MenuButton`, `contextMenuTrigger` | Actions on one thing. The right click always has a button that does the same |
| `Popover` | A small panel that hangs from a control, when it is neither a menu nor a list of options. A sheet on phones |
| Tooltip: the `label` or `title` of a button | The name of an icon button. Never the only place for an information |

### Questions and toasts

Each entry (app, login, onboarding) calls `mountHosts()` (`hosts.tsx`) once: it
draws the questions, the toasts and the right-click menus of every page. A page
only asks:

```tsx
const yes = await confirmAction({
	title: t("keys.deleteTitle", { name }), // Delete the key "ci-runner"?
	text: t("keys.deleteText"), // The scripts that use it stop working.
	confirmLabel: t("keys.delete"), // Delete the key
	tone: "danger",
});
if (!yes) return;

showToast(t("keys.deleted"), "success", { action: { label: t("keys.undo"), onClick: restore } });
```

- `confirmAction` gives `null` when the answer is no: Cancel, Escape, a click
  outside, or a change of page. With a second way (`alternative`), it gives
  `"confirm"` or `"alternative"`.
- What asks after a request, or in a loop, can outlive its page: it gives a
  `signal`, aborted when the component goes away, and the answers are then no.
- `showToast` takes `info`, `success`, `warning` or `error`. A toast waits while it
  is pointed at or focused. An error stays longer and interrupts a screen reader.
- To undo something before it is done, do it in `action.onUnused`, not in a timer
  of your own: it runs when the toast is gone and its action was not used. Such a
  toast is never pushed out by the next ones.
- A page that keeps something at the bottom of the window sets `--toast-inset` on
  the root element, as the chat does for its composer.

## Phone and touch

Two different questions, two media queries:

- **Phone**, `(max-width: 767px)`: little room. Dialogs, menus and pickers become
  sheets at the bottom, columns become one, footers stack with the main action on
  top.
- **Touch**, `(max-width: 767px), (pointer: coarse)`: fingers. Controls grow and
  every target is about 44 px high, if needed with an invisible margin. The one
  exception is a field of size `sm`, 36 px, for toolbars. Fields use 16 px text,
  or iOS zooms in. That margin is the `::before` of a small or link button: an
  icon written in a stylesheet goes on an element of its own.

Nothing to do in a page: the components and the `--control-*` heights follow.
Write no `min-height` for touch. Nothing may exist on hover only. At 390 px
nothing scrolls sideways, except inside a table, a tab bar, a segmented control
or a code block.

## Accessibility

- Every control has a name: a `label`, or `aria-label` when it stands alone.
- Focus is a 2 px `lake` ring, 2 px away, or inside where the container clips
  (tabs, segments, menu items, tables); text fields have a halo. The whole app
  has it by default. Never remove it.
- Text has a contrast of 4.5:1, the border of a control 3:1, on every ground.
- Colour is never alone: a badge has a word, a notice an icon.
- A dialog takes the focus, keeps it, and gives it back. A confirmation starts on
  "Cancel". Escape closes the top layer only: anything that opens over the page
  registers with `useLayer` (`layers.ts`), and page shortcuts stop while
  `hasOpenLayer()`.
- Dialogs and pickers are drawn where they are written, over the whole window.
  A `transform`, `filter`, `contain` or `container-type` left on something around
  them would hold them inside it: an open drawer ends on `transform: none`, and a
  toolbar measures itself with `useNarrow`. What is around them also gets their
  clicks and their drags: a row or an area that acts leaves them out with
  `cameThrough(event, LAYERS)`, as `Table` and `DropArea` do.
- Windows high contrast (`forced-colors`) drops backgrounds: a state shown by a
  ground only needs a line in the block at the end of `ui.css`.
- Motion stops with `prefers-reduced-motion`. The components do it already.

## Pages outside the application

Unknown address, server error, first-time setup, offline, end of an external
sign-in and missing share are one card, written by `OutsidePage` in
`crates/common/src/outside_page`. It carries its own style, script and logo, so
it also works offline and on the small server that waits for a sign-in, and
`respond` gives the security policy that goes with them.

- A new page is a variant of `OutsidePage`, with its texts in `texts/`, in the
  four languages. It has one action at most.
- `npm run build:theme` writes the tokens that `page.css` uses in `tokens.css`.
- The page has the language of the request, and takes the one the application
  stored in the browser when there is one.

The page of a shared conversation is written by `share_render.rs` and
`templates/share.html`, with its texts in the same table. `src/share-app.tsx`
then draws the Markdown with the renderer of the chat. Its content is hostile:
its policy refuses inline scripts and every image that is not in the page. It
loads nothing of the application, so it uses only the components that take
their texts as props, and its Markdown gets code blocks and images from
`MarkdownParts`.

## Code that builds DOM by hand

`renderInto` puts a component in a node and lets the caller update it:

```tsx
const save = renderInto(buttons, <Button variant="primary" onClick={onSave}>{label}</Button>);
save.update(<Button variant="primary" busy>{label}</Button>);
save.remove();
```

Do not copy the markup or the classes of a component. When most of a view needs
it, turn the view into a component.

## Adding to the library

First look for a variant in the gallery: a new component is for a need that at
least two pages have. A part of one domain (a diff, a tool card, the composer)
stays in its feature, built from the library.

1. Write `components/ui/Name.tsx`: typed props, a comment that says when to use
   it, native attributes passed on, texts from the caller or the locales.
2. Add its block in `theme/ui.css`: `an-name`, parts `an-name__part`, variants
   `an-name--variant`, states `is-state`. Tokens only, no element selector, touch
   and phone rules next to the component.
3. Show every state in `gallery/pages/`, with a long text.
4. Cover the keyboard in `e2e/gallery/` (`keyboard.spec.js`, or the file of its
   subject: `options`, `panes`, `rows`, `files`), then run
   `npm run build:css && npm run e2e:gallery`. `layout.spec.js` checks heights,
   shapes, touch targets, overflow, names and the contrast of controls for the
   whole gallery. An owner that redraws, refuses or answers late goes in
   `gallery/pages/cases.tsx`, with its test in `cases.spec.js`.
5. Look at the screenshots in `gallery-shots/` (dark and light, 1280 and 390 px).
6. Add its line in this page.

The colours of both terminals come from `src/terminal-theme.ts`. xterm corrects
what a program writes under 4.5:1, which also greys inverse text (the status
line of `vim`) to 4.8:1.

An icon is an SVG mask in `theme/icons.css` on a 24 px grid with a 1.75 px
stroke; `npm run build:theme` makes its name a type.

## What mods and plugins can rely on

The token names in `tokens.css`, `html[data-theme]`, and the vocabulary of mod
views (`tone`, `emphasis`, icon names). Class names are internal and change
without notice.
