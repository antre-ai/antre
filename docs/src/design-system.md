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
| `ui/src/styles/` | The look of the app around the components, one file per area. The list is in [Frontend](frontend.md#css-tailwind). |
| `ui/gallery/` | The gallery. Never part of the app. |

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
7. **Texts go through the locales**, in the four languages. A button is a verb
   and its object: "Save the channel", not "OK". No emoji. See [Words](#words).
   What a component reads with `t()` while it is drawn follows the language; a
   text kept in a signal or a constant does not, so keep its key.

## Tokens

| Kind | Tokens | Use |
|------|--------|-----|
| Grounds | `ground-sunken`, `ground`, `raised`, `raised-2`, `overlay`, `scrim` | Wells and footers, page, cards and fields, hover, menus and dialogs, behind a dialog |
| Paper | `paper` | White in every theme: behind a QR code, behind a page that brings its own colours |
| Text | `ink-strong`, `ink`, `ink-muted` | Titles and labels, text, secondary text. `ink-faint` is under 4.5:1: decoration only |
| Lines | `line`, `line-strong` | Between rows and around cards; around controls |
| Accent | `lake`, `lake-hover`, `on-lake`, `lake-wash` | Fill, hover, text on the fill, selected ground |
| Agent presence | `lantern`, `lantern-ink`, `lantern-wash` | Dots and spinners; text; ground |
| States | `state-ok`, `-warn`, `-error`, `-info`, each with `-wash` | Text and icons; ground |
| Space | `--space-1` (4) `-2` (8) `-3` (12) `-4` (16) `-6` (24) `-8` (32) | See below |
| Corners | `--corner-s` (5) `-m` (8) `-l` (12) `-xl` (18) `-pill` | Small controls; controls; cards; dialogs; switches and dots |
| Heights | `--control-s`, `--control-m`, `--control-l` | 28, 34 and 44 px; 32, 44 and 44 px on touch, where the small ones answer 46 px around them. Every control of one size has that height: buttons, fields, pickers, `Segmented`, `TabBar` |
| Layers | `--layer-sticky`, `-pane`, `-drawer`, `-modal`, `-menu`, `-toast` | No other `z-index` between two parts of the page |
| Type | `.an-type-title`, `-heading`, `-label`, `-body`, `-small`, `-caption`, `-code` | Page title, card title, label, text, dense text, hint, code |

In Tailwind they are `bg-raised`, `text-ink-muted`, `border-line`,
`rounded-corner-l`, `font-display`. Use those, not `bg-[var(--raised)]`.

**Fonts.** Geologica for titles and labels, Atkinson Hyperlegible Next for text
and Atkinson Hyperlegible Mono for code. Antre serves them from
`crates/web/src/assets/fonts/`, declared in `src/theme/fonts.css`: nothing is
asked to another server.

- The files hold the Latin letters of English and French only. Any other script,
  Chinese included, uses the fonts of the system.
- They hold the weights 500 to 700 for Geologica and 400 to 700 for the others,
  without italics: the browser slants the upright letters.
- The pages preload them, and `font-display: optional` keeps the text from moving:
  on a slow first visit, the page stays in the system font until the next one.
- Geologica and the Mono come from Google Fonts. All three are under the SIL Open
  Font License, whose text is next to each file and has to stay there.
- The terminals keep their own font.

**Spacing.** 8 px between controls of a group, 12 px inside a row or a card's
parts, 16 px between two fields and around a card's content, 24 px between
cards, 32 px or more between sections. The components have no outer margin: the
parent spaces them with `gap`. `List` sets its own to nothing, so `m-0` on it is
useless and a margin class on it does not work: space it from its parent.

## Components

States common to every control: hover, focus, `disabled`, error where it makes
sense, dark and light, touch. All names below are exported by
`components/ui/<File>.tsx`. Native attributes (`id`, `data-testid`, `aria-*`)
go to the root element, or to the control itself for a field and a choice. The
small marks (`Icon`, `BrandIcon`, `Spinner`, `Kbd`, `Avatar`) take none.

Every field, `Checkbox` and `Switch` take a `ref` to their control, and
`focusOnMount`: the field of a form that opens. It works each time, where the
`autofocus` attribute works once per page. `List` and `Actions` take a `ref` too.

`<Kbd keys={["Mod", "Shift", "O"]} />` writes a shortcut as on the user's
keyboard: symbols on a Mac, translated names elsewhere. `keyCombination` gives
the same as a text.

`busy` keeps a control in place and focused while it works, and ignores clicks:
buttons, `MenuButton`, chips, `Switch`, `Checkbox`, `RadioGroup`, `Segmented`, one
option of the choice cards.

`disabledReason` blocks a control and says why: buttons, `MenuButton`, chips,
`Switch`, `Checkbox`, `Combobox`, an entry of a menu, an option of `Segmented`, of a
list, or of the choice cards. The control stays in the Tab order, and the arrows
stop on it, so that a screen reader says the reason. A menu, a list and the cards
write it under the name; the others show it in their tooltip, which a tap opens on
touch. It is read after the hint. Prefer it to `disabled` when the reason is not
obvious.

### Actions

| Component | Variants and sizes | When |
|-----------|--------------------|------|
| `Button` | `neutral` (default), `primary`, `danger`, `ghost`, `link`; `sm`, `md`, `lg`; `block`, `icon`, `iconEnd`, `shortcut`, `pressed` | Something happens. `danger` opens or confirms what destroys data. `ghost` is for a quiet action beside others. `lg` is for login and onboarding |
| `ButtonLink` | Same looks and sizes, plus `external`, which opens a new tab and adds the arrow; no `pressed`, `busy` or `disabledReason` | Something opens. If it has an address, it is a link |
| `ExternalLink` | | The same inside a text |
| `IconButton`, `IconLink` | `sm` (default), `md`, `lg`; `tone` `danger`, `active` | The icon is known to everyone: close, delete, copy, refresh, "…". `label` is required |
| `MenuButton` | The "…" of a row, a button with a text, or a `chip`; `busy` while an action of its menu runs | More than two actions on a row, or rare ones |
| `SaveButton` + `useSaveState` | Ready, saving, saved, `disabledReason` | Saves a form that stays on screen. `useSaveState(name)` says in a toast, with that name, a failure that comes once the form has left the page: give no name when the message already says what was not saved |
| `CopyButton`, `CopyField` | With text, `iconOnly`; a value in a box | Copies a text |
| `FileButton` | Same looks and sizes; `accept`, `multiple`, `folder` | Picks files from the computer. `useFilePicker` does it for an icon button or an entry of a menu |

On a button, `busy` also shows a spinner: change the label with it
("Connecting…").

The buttons of a form are in the foot of its `Card` or `Dialog`, at the end. A
form written in the page has them under its last field, at the start, in
`Actions`, with the `FormMessage` after them. `<Actions align="end">` is for the
foot of a table or of a pane.

"Refresh" in the header of a page is a `Button` of the usual size with the icon
and the word.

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
| `SearchInput` | Filters what is on screen |
| `TextField type="password"` | A secret, with a button to show it |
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
- The `placeholder` of `Select` shows only when there is nothing to pick. When
  nothing is picked yet but there are options, add an option with an empty value.
- `suggestions` on `Input` and `TextField` proposes values and takes any other, in
  the list of the browser. `allowOther` on `Combobox` does it in ours, with a search
  and a second text: “Use “…”” takes what was typed, and a value that is in use but
  not in the list is listed first.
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
  tried again.
- Choices (`Select`, `Checkbox`, `Switch`…) show what their owner holds, and go
  back when it refuses. Keep the value in state: do not read it from the DOM.
- `layout="row"` puts the label on the left: settings that each stand alone.
- `FormMessage` gives the outcome of a form beside its buttons. `error` says what
  failed, `reason` why, on a second line. In a dialog it is its `message`.
- `Fieldset` keeps 16 px between its fields, and its check boxes close to each
  other: put them in it directly, without a box of your own.

### Choices

| Component | When |
|-----------|------|
| `Switch` | On or off, **applied at once** |
| `Checkbox` | On or off **saved later with the form**, or several items of a list |
| `RadioGroup` | One of a few, in a form; each option fits on a line. `inline` when they are short; `labelSide="start"` puts the title on their line too, where there is little height. It takes a `hint`, an `error` and `required`, as a field |
| `Segmented` | Two to four views or modes of the same content, applied at once |
| `TabBar` + `TabPanel` | The parts of a page. In a pane, `size="sm"`, with tabs that close (`onClose`, Delete, middle click) and move (`onReorder`, drag, Alt+Shift+Arrow). `dot` says that something runs or is new inside. Without room the bar scrolls and fades where tabs are hidden; a tab that `shrinks` is cut before that, for the title of a document. On touch, only the open tab has its cross |
| `ChoiceCards`, `MultiChoiceCards` | One, or several, among fewer than twelve, when each needs a line of explanation. `layout="compact"` keeps two or three short ones on one line on a phone. A card is named by its title only; its text, its badges and its `disabledReason` describe it |
| `ActionCards` | The same look, but a click acts: "add a channel". Beyond about six, a `List` of rows reads better |
| `OptionList` in `<Dialog bare>` | Finds one thing among many from anywhere: the command palette |

In a group, the arrow keys move and choose. Pass `activation="manual"` when
choosing has a cost (a network call, a restart): the arrows then only move.

### Content

| Component | When |
|-----------|------|
| `Page` | The frame of every page: margins, width, space between its parts. `width="narrow"` for a form, `full` for logs or a terminal. `scrolls` for a page that scrolls by itself, beside a menu: write no wrapper for it. `title`, `subtitle` and `actions` draw its `PageHeader`. Nothing inside sets a width of its own |
| `PageHeader` | Title, one line under it, the page's main action, and `onBack` for a page opened from a list. On a phone the action stays on the line of the title when both fit |
| `Section` | A titled part of a page, with a `hint` and `actions` |
| `Card` | One thing with its content. `active` for the one in use, `tone="danger"` for a danger zone, `flush` for a list or a table inside, which loses its own border even in a wrapper. `footerOptions` is a choice that its buttons depend on, on a line above them: a `ComboboxField` with `layout="row"`, which keeps one height whatever the number of options. `docked` is for a card in a short box that scrolls, above the message box: its buttons stay in view, and the `FormMessage` of its `footer` takes the line above them. No card in a card |
| `List` + `ListRow` | Things of one kind. `onSelect` makes the whole row clickable, and the `actions` stay separate. `nameActions` adds the title of the row to the names of its buttons, "Edit Writer": use it when several rows have the same ones, except for a button whose own label says the thing. Where the title may be long, such as a command, give it a short text instead. `expanded` is for a row that opens under itself, `pressed` for one that shows something somewhere else, `selected` for the current one; `href` is for a row that opens another site in a new tab. `trailing` is a short text at the end, with `trailingTone="accent"` when it says what the row does. |
| `Table` | Figures to compare across rows. `rowAction` makes the rows act, and opens their `detail`: the first cell becomes the button, so it names the row. On phones it scrolls; `stackOnPhone` turns rows into cards, where a column with `card: "title"` is the title, without a label, and one with `card: "actions"` ends its line. `wrap` gives a column of text the lines it needs, from 12 rem; `wrap: "narrow"` from less |
| `CodeBlock` | A command, JSON or an output, to read and copy. `showLabel` writes its name above, `wrap` breaks the lines, a `max-h-*` makes it scroll. Code written by an agent is drawn by `src/markdown/` |
| `SecretShownOnce` | A new key, a recovery key: the only time it can be read. It is whole, on several lines if needed, with its copy button and one that says it was kept |
| `KeyValue`, `Stat` | Facts about one thing; one figure. On a phone a short value ends the line of its label, a long one goes under it |
| `Badge`, `StatusDot` | A state or a kind, in one or two words. Not clickable. A `StatusDot` with children draws its text too, as one live part. `live` says that it goes on: an agent at work, or what its `tone` says, such as a recording with `error` |
| `Chip`, `ChipButton` | A thing attached to another (file, branch); a filter that is on or off, or a `popup` in a toolbar. `iconOnly` where there is no room, with `useNarrow` (`hooks.ts`) to know it; `MenuButton` and `Combobox` have it too. `marks` is a badge, a dot or an icon after the text, which is cut before them. A button has no box until the pointer is on it or it is on; `look="todo"` is for one that waits for a first choice, such as a model, and `plain` for a fact without a box. `warn` fills it in orange for a mode that lowers a protection; `caution` only draws an orange border, for one that still asks but has no protection around it, such as work on the host machine |
| `BrandIcon` | The logo of a messaging service, from the type of its channel. `Icon` has no brand |
| `DropArea` | A part of a page that also takes dropped files: a folder, a chat. Always with a `FileButton`. A `DropZone` inside it takes its own files, and an open dialog covers it |
| `ResizeHandle` | The edge of a side panel, by dragging or with the arrows. Not on phones |
| `PathText` | A file path on one line, and nothing else: the beginning is cut, as the end says which file it is. A name or a sentence needs its beginning. A copy takes it whole. Its full text is in a tooltip only, so put a `CopyField` beside one that has to be read on a phone |
| `Prose` | Text from Markdown: a reply, a help text, a skill |
| `Steps`, `Stepper` | Instructions to follow in order, without typing the numbers; the place in a wizard, which names the current step only: say the next one in the page when it matters |
| `Disclosure` | What most people never need |

### Feedback

| Component | When |
|-----------|------|
| `Notice` | Stays in the page until its cause is gone: an error to fix, a warning. `actions` fix it, `details` folds the raw error. `compact` is one line; on a phone its buttons go under the text. `live="alert"` interrupts the screen reader; for news that can wait, put the notice in a wrapper with `aria-live="polite"` that is always in the page |
| `Toast` | The outcome of something the user just did, when the page does not show it. Never the only trace of an error. A page calls `showToast` (`ui.tsx`) and draws nothing, see below |
| `EmptyState` | Nothing yet: what would be here, and the button or the `ActionCards` that add the first one. `compact` is one quiet line, as large as the text around it and on the same margin: in a page, a section, a card, a list. It needs a good answer: after a failure, nobody knows that there is nothing |
| `Loading`, `Spinner`, `Progress` | Waiting. `Progress` as soon as the end is known |
| `Dialog` | A task that leaves the page in place. Names the task, ends with its verb. `message` is the place of its `FormMessage`, in sight whatever part of the form is; a long one scrolls by itself. `step` is the part that is shown, when there are several: each new one takes the focus |
| `ConfirmDialog` | Before what cannot be undone. Asks with the name of the thing, says what is lost, repeats the verb: "Delete the key". Prefer an "Undo" toast when it can be undone. A page calls `confirmAction` (`confirm.tsx`) and draws nothing, see below |
| Menu: `MenuButton`, `contextMenuTrigger` | Actions on one thing. The right click always has a button that does the same. An entry with a `disabledReason` keeps its place and says why |
| `Popover` | A small panel that hangs from a control, when it is neither a menu nor a list of options. A sheet on phones |
| Tooltip: the `label` or `title` of a button | The name of an icon button. Never the only place for an information |

### Questions and toasts

Each entry (app, login, onboarding) calls `mountHosts()` (`hosts.tsx`) once: it
draws the questions, the toasts, the tooltips and the right-click menus of every
page. A page only asks:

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
  the root element, as the chat does for its composer. On a phone, the toasts are
  at the top of the window while a dialog or a menu is open at the bottom.

### Loading, empty, failed

- A list is `null` until it is known: `useState<Item[] | null>(null)`. Then "loading",
  "none" and "not read" are three different things, and an empty list never shows
  for a moment before its rows.
- Show `Loading` while it is `null`, the failure with a way to try again when it
  could not be read, and `EmptyState` only for a good answer without rows.
- A status region (`role="status"`, `aria-live`) is in the page before its text:
  one that comes with its text is often not read. `FormMessage`, `SaveButton` and
  `StatusDot` with a text can stay there empty: they take no room, also as the only
  content of a `ListRow`. A region of your own takes `empty:absolute`: with
  `empty:hidden` it is not there for a screen reader.

### Tooltips

The library draws its tooltips itself (`TooltipHost`): the `label` of an icon
button, the `title` of a button, a chip, a badge, an external link or an entry, a
`disabledReason`, a text that is cut. They show on hover, on keyboard focus, and after a tap on a blocked control.

- Do not set the native `title` on an element of a page: put `tipAttributes(text,
  name)` (`Tooltip.tsx`) on it, or the browser shows its own box, sometimes over ours.
  Where Preact does not draw the element, call `applyTip(element, text, name)`.
- On a text that an ellipsis may cut, put `cutTipAttributes(text)` on the box that cuts
  it: the tooltip shows the whole text only while something is hidden. In the title of a
  `ListRow` that acts, the whole row shows it, also on keyboard focus. It stops after
  twelve lines, so a prompt or a log also needs a place that opens it.
- In a test, a tooltip is the description of its control
  (`toHaveAccessibleDescription`) when it says more than its name, and is read in
  `getByRole("tooltip")` after a hover.
- An element of a template takes `data-i18n-label`, for a name that its tooltip shows,
  or `data-i18n-tip`, for what says more than its text. With `data-tip-cut` the tip
  shows only while the label is cut or hidden.

## Words

The same thing has the same name everywhere: in the menu, the pages, the
errors, the messages of the channels and these docs, in four languages. A text
says what happened and what to do, in the words people use, not those of the
code.

1. **Sentence case** in English and French: "Add a channel". American spelling.
   Antre has a capital letter and no article. A command, a file, a value and a
   product keep their exact form.
2. **A button is a verb and its object**, short: "Delete the session". A title
   names the thing. A question says what will be lost, and its buttons repeat
   the verb, never "OK" or "Yes".
3. **An error says what failed, then what to do**: "Could not save the agent:
   {{error}}", "Check the key, then try again." No blame, no "please", no
   "successfully". A success is one short sentence: "OpenAI is ready". No
   exclamation mark.
4. **A count has two keys**, `_one` and `_other`, and gets its number as a
   number: never "(s)". In French 0 and 1 take `_one`; in English 0 takes
   `_other`; in Chinese all take `_other`.
5. **No symbol in a text** where the library draws it: `+`, `×`, `→`, `✓`, the
   number of a step, an emoji. Use `icon`, `ExternalLink`, `Disclosure`,
   `Steps`.
6. **A path is made of the names of the menu**, joined by " › ": "Settings ›
   Remote access". It is a link where the place allows it.
7. **An introduction is one plain sentence** that helps to decide what to do on
   the page. The rest goes in a `Disclosure` named "Technical details", and
   nothing is lost: a limit, a warning, a default value, a path.
8. **Each language reads as if written first in it**: natural order, agreement
   (a state takes the gender of the thing it describes), `vous`, no English
   word when the glossary has one. Traditional Chinese uses the words of
   Taiwan.
9. **One key, one meaning.** Two keys that say the same thing have the same
   words. Every text of the interface is in `ui/src/locales/`.

| Signs | English | French | Simplified | Traditional |
|-------|---------|--------|------------|-------------|
| Quotes | “ ” | « » | “ ” | 「 」 |
| Ellipsis, one character | … | … | … | … |
| Spaces | | no-break (U+00A0) before `: ; ? ! »` and after `«` | between Chinese and Latin words or numbers | the same |
| Other signs | | apostrophe ’ | full-width ，。：；？！（） | the same |
| Between names, `formatList` | a, b | a, b | a、b | the same |
| Between parts of a sentence, `joinClauses` | a, b | a, b | a，b | the same |

### The check

`scripts/i18n-check.sh` compares the four languages and applies the rules that a
program can check. It names the key, the rule and the word to use:

```text
[fr settings:sandbox.intro] glossary: say bac à sable: Les commandes d’une sandbox…
```

The rules and their words are in `scripts/i18n-wording.mjs`. A text that is
right against a rule (a sign a reaction needs, "proxy" in Simplified Chinese)
goes in the `except` of that rule, by key and with its reason. An exception
whose key is gone fails the check too. `ui/unit/i18n-wording.test.ts` covers
each rule.

### Glossary

The last column holds the words to replace. A new thing gets its line here
first, then its texts. The old names stay in `settings:nav.keywords`, where
people search with them.

**The names of the menu**, for titles and paths, are those of
`settings:nav.items`. These are easy to get wrong:

| English | French | Simplified | Traditional | Not |
|---------|--------|------------|-------------|-----|
| Settings | Paramètres | 设置 | 設定 | Réglages |
| Models and providers | Modèles et fournisseurs | 模型与提供商 | 模型與供應商 | LLMs |
| Cron jobs | Tâches planifiées | 定时任务 | 排程任務 | Crons |
| Sandboxes | Bacs à sable | 沙盒 | 沙盒 | 沙箱 |
| Remote access | Accès à distance | 远程访问 | 遠端存取 | Accès distant |
| Encryption | Chiffrement | 加密 | 加密 | Vault |
| Authentication | Authentification | 身份验证 | 身分驗證 | Security |
| Channels (the page; one of them is a *canal* m.) | Messageries | 渠道 | 渠道 | 频道, 頻道 |
| Webhooks, Hooks | Webhooks, Hooks | Webhook, 钩子 | Webhook, Hook | 鉤子 |
| Configuration | Configuration | 配置 | 設定檔 | 組態 |

**Talking with the agent**

| English | French | Simplified | Traditional | Not |
|---------|--------|------------|-------------|-----|
| session, sub-session (the object of the list) | session f., sous-session f. | 会话, 子会话 | 工作階段, 子工作階段 | chat, conversation, discussion |
| conversation (what was said in a session) | conversation f. | 对话 | 對話 | discussion |
| chat (only inside a messaging service) | discussion f. | 聊天 | 聊天 | |
| message box | zone de saisie f. | 输入框 | 輸入框 | composer, chat input |
| message, reply | message m., réponse f. | 消息, 回复 | 訊息, 回覆 | response |
| fork (noun, verb) | copie f., dupliquer | 分叉 | 分叉 | branch, dériver, 分支 |
| side question | question annexe f. | 旁支问题 | 旁支問題 | |
| agent, sub-agent | agent m., sous-agent m. | 智能体, 子智能体 | 代理, 子代理 | 代理 (Simplified: a proxy), 助理 |
| coding agent (Claude Code, Codex) | agent de code m. | 编程智能体 | 程式代理 | ACP agent |
| personality | personnalité f. | 性格 | 個性 | theme, thème |
| turn | tour m. | 轮 | 輪 | 回合, 轮次 |
| run | exécution f. | 运行 | 執行 | « run », 执行 |
| tool, tool call | outil m., appel d’outil m. | 工具, 工具调用 | 工具, 工具呼叫 | |
| command | commande f. | 命令 | 指令 | 命令 (Traditional) |
| script, program, process | script m., programme m., processus m. | 脚本, 程序, 进程 | 指令碼, 程式, 處理程序 | binary, 腳本 |
| approval | approbation f. | 批准 | 核准 | validation, accord, 审批, 審核 |
| review of a learned change; code review | relecture f.; revue de code f. | 审核; 审查 | 審核; 審查 | 审阅, 评审 |
| goal, loop, plan | objectif m., boucle f., plan m. | 目标, 循环, 计划 | 目標, 循環, 計畫 | |
| checkpoint | point de restauration m. | 检查点 | 檢查點 | point de contrôle |
| context, context window | contexte m., fenêtre de contexte f. | 上下文, 上下文窗口 | 上下文, 上下文視窗 | 脈絡, 情境 |
| compaction, compact | compactage m., compacter | 压缩 | 壓縮 | « compaction » |
| thinking (the text), reasoning effort | réflexion f., effort de raisonnement m. | 思考, 推理强度 | 思考, 推理強度 | 推理深度 |
| prompt, instructions | prompt m., instructions f. | 提示词, 指令 | 提示詞, 指示 | 提示 (a tip), consignes |
| memory of the agent | mémoire f. | 记忆 | 記憶 | 内存, 記憶體 (the RAM) |
| attachment, voice note | pièce jointe f., note vocale f. | 附件, 语音备忘 | 附件, 語音備忘 | |
| design, artifact | maquette f., artefact m. | 设计, 产物 | 設計, 產物 | |
| pane (beside a session), tab, window | volet m., onglet m., fenêtre f. | 面板, 标签页, 窗口 | 面板, 分頁, 視窗 | panel, panneau, 标签 |

**Models, accounts and use**

| English | French | Simplified | Traditional | Not |
|---------|--------|------------|-------------|-----|
| model, model calls | modèle m., appels aux modèles m. | 模型, 模型调用 | 模型, 模型呼叫 | LLM, completions, 大语言模型 |
| provider | fournisseur m. | 提供商 | 供應商 | LLM provider, upstream, 供应商, 提供方 |
| account, credentials | compte m., identifiants m. pl. | 账户, 凭据 | 帳號, 憑證 | 帳戶 |
| API key; key, secret | clé API f.; clé f., secret m. | API 密钥; 密钥, 机密 | API 金鑰; 金鑰, 機密 | clé d’API, 密鑰 |
| ID | ID m. | ID | ID | identifiant |
| token (what a model counts) | token m. | token | token | jeton, 令牌, 權杖 |
| token (proves who you are) | jeton m. | 令牌 | 權杖 | authtoken, « token » |
| favorite models | modèles favoris | 收藏的模型 | 收藏的模型 | starred, preferred, 首选 |
| usage, cost | utilisation f., coût m. | 用量, 费用 | 用量, 費用 | 成本 |
| quota used up | quota épuisé | 配额已用尽 | 配額已用盡 | out of quota, 额度, 額度 |
| too many requests, request limit | trop de requêtes, limite de requêtes | 请求过于频繁, 请求限制 | 請求過於頻繁, 請求限制 | rate limited, débit limité, 限流 |
| fallback model | modèle de secours | 备用模型 | 備援模型 | failover, 故障转移 |
| endpoint | point de terminaison m. | 端点 | 端點 | « endpoint » |

**Machines, files and git**

| English | French | Simplified | Traditional | Not |
|---------|--------|------------|-------------|-----|
| Antre | Antre | Antre | Antre | the gateway, the server, your instance |
| the machine that runs Antre | la machine qui héberge Antre | 运行 Antre 的机器 | 執行 Antre 的機器 | the host, l’hôte |
| computer, device | ordinateur m., appareil m. | 电脑, 设备 | 電腦, 裝置 | 计算机 |
| server (MCP, Discord, remote) | serveur m. | 服务器 | 伺服器 | guild |
| node, pairing | nœud m., appairage m. | 节点, 配对 | 節點, 配對 | |
| local, remote | local, distant | 本地, 远程 | 本機, 遠端 | 本地 (Traditional) |
| tunnel, port | tunnel m., port m. | 隧道, 端口 | 通道, 連接埠 | |
| sandbox | bac à sable m. | 沙盒 | 沙盒 | « sandbox », 沙箱 |
| container, container engine | conteneur m., moteur de conteneurs m. | 容器, 容器引擎 | 容器, 容器引擎 | runtime, daemon, 运行时 |
| backend (that runs something) | moteur m. | 后端 | 後端 | « backend » |
| image (of a container), package | image f., paquet m. | 镜像, 软件包 | 映像檔, 套件 | 映像 |
| project, workspace | projet m., espace de travail m. | 项目, 工作区 | 專案, 工作區 | |
| folder | dossier m. | 文件夹 | 資料夾 | directory, 目录, 目錄 |
| file, document, data | fichier m., document m., données f. | 文件, 文档, 数据 | 檔案, 文件, 資料 | 文件 for a file (Traditional) |
| repository, worktree | dépôt m., worktree m. | 仓库, 工作树 | 儲存庫, 工作樹 | repo, 工作目錄 |
| pull request, issue | pull request f., ticket m. | 拉取请求, 议题 | 拉取請求, 議題 | PR |
| changes | modifications f. | 更改 | 變更 | changements |
| backup; template | sauvegarde f.; exemple m. | 备份; 模板 | 備份; 範本 | modèle for a template |

**What extends the agent and what runs alone**

| English | French | Simplified | Traditional | Not |
|---------|--------|------------|-------------|-----|
| skill, mod, plugin | compétence f., mod m., plugin m. | 技能, 模组, 插件 | 技能, 模組, 外掛 | « skill » |
| registry of mods | registre m. | 模组库 | 模組庫 | 注册表, 登錄檔 |
| connector, connection, dataset | connecteur m., connexion f., jeu de données m. | 连接器, 连接, 数据集 | 連接器, 連線, 資料集 | |
| delivery of a webhook, source | livraison f., source f. | 投递, 来源 | 傳遞, 來源 | source profile, profil source |
| built-in, custom | intégré, personnalisé | 内置, 自定义 | 內建, 自訂 | bundled, core, inclus |
| cron job, schedule | tâche planifiée f., planification f. | 定时任务, 时间安排 | 排程任務, 排程 | scheduled job, tâche cron, 计划任务 |
| heartbeat, learning | heartbeat m., apprentissage m. | 心跳, 学习 | 心跳檢查, 學習 | battement |
| monitoring, metrics | supervision f., métriques f. | 监控, 指标 | 監控, 指標 | |
| logs, log entry, history | journaux m., entrée f., historique m. | 日志, 记录, 历史记录 | 日誌, 紀錄, 歷史紀錄 | « logs » |

**Channels, people and security**

| English | French | Simplified | Traditional | Not |
|---------|--------|------------|-------------|-----|
| channel (way to reach the agent) | canal m. | 渠道 | 渠道 | 频道, 頻道 |
| channel inside a service | canal m. (Slack, Teams), salon m. (Discord) | 频道 | 頻道 | 渠道 |
| room, thread | salon m., fil m. | 房间, 话题 | 房間, 討論串 | 线程, 對話串 |
| direct message | message privé m. | 私信 | 私訊 | DM |
| allowlist | personnes autorisées f., or what is allowed: salons autorisés | 允许列表 | 允許清單 | liste autorisée, liste blanche, 白名单 |
| sender, guest, operator | expéditeur m., invité m., opérateur m. | 发送者, 访客, 操作员 | 傳送者, 訪客, 操作員 | |
| user, you | utilisateur m., vous | 用户, 你 | 使用者, 你 | 您 |
| email, mailbox | e-mail m., boîte mail f. | 邮件, 邮箱 | 郵件, 信箱 | mail, courriel |
| calendar, event | calendrier m., événement m. | 日历, 日程 | 行事曆, 活動 | agenda |
| speech to text, text to speech | reconnaissance vocale f., synthèse vocale f. | 语音转文字, 文字转语音 | 語音轉文字, 文字轉語音 | STT, TTS, 转写 |
| persona (voice) | persona m. | 角色 | 角色 | |
| password, passkey | mot de passe m., clé d’accès f. | 密码, 通行密钥 | 密碼, 通行金鑰 | |
| vault, locked | coffre m., verrouillé | 保险库, 已锁定 | 保險庫, 已鎖定 | coffre-fort, sealed |
| recovery key, setup code | clé de récupération f., code de configuration m. | 恢复密钥, 设置码 | 復原金鑰, 設定碼 | |

**Verbs**

| English | French | Simplified | Traditional | What it means, and not |
|---------|--------|------------|-------------|------------------------|
| Add | Ajouter | 添加 | 新增 | Joins something that exists: provider, server, folder |
| Create, New | Créer, Nouveau | 创建, 新建 | 建立, 新增 | Made from nothing: session, agent, job, key |
| Delete | Supprimer | 删除 | 刪除 | Something is lost for good |
| Remove | Retirer | 移除 | 移除 | Taken off a list, it still exists elsewhere: project, passkey, favorite |
| Revoke | Révoquer | 撤销 | 撤銷 | Takes back a right |
| Discard | Abandonner | 放弃 | 捨棄 | Work not saved or not sent. Not "Drop" |
| Dismiss | Masquer | 关闭 | 關閉 | Hides a notice. Not « Ignorer » |
| Save | Enregistrer | 保存 | 儲存 | « Sauvegarder » is for a backup |
| Enable, Disable | Activer, Désactiver | 启用, 停用 | 啟用, 停用 | Not "Activate", 禁用 |
| Allow, Always allow | Autoriser, Toujours autoriser | 允许, 始终允许 | 允許, 一律允許 | A tool or a command asks |
| Approve; Deny, Reject, Decline | Approuver; Refuser | 批准; 拒绝 | 核准; 拒絕 | A device, a sender, a change |
| Log in, Log out | Se connecter, Se déconnecter | 登录, 退出登录 | 登入, 登出 | An account with a login page. Not "Sign in", 注销 |
| Connect, Disconnect | Connecter, Déconnecter | 连接, 断开连接 | 連接, 中斷連線 | A service or a device, never a login |
| Refresh | Actualiser | 刷新 | 重新整理 | Reads the data again. Not « Rafraîchir » |
| Reload antre.toml | Relire antre.toml | 重新读取 antre.toml | 重新讀取 antre.toml | Antre reads a file again: say which |
| Retry | Réessayer | 重试 | 重試 | The button; in a sentence "Try again." |
| Run | Exécuter (a command), Lancer (a job) | 运行 | 執行 | Once, now |
| Start, Stop, Restart | Démarrer, Arrêter, Redémarrer | 启动, 停止, 重启 | 啟動, 停止, 重新啟動 | Stop ends what runs; Cancel leaves without doing it |
| Choose | Choisir | 选择 | 選擇 | Not "Pick"; "Select" is to tick several |
| Enter | Saisir | 输入 | 輸入 | Not "Type", « Entrer », « Renseigner » |
| Edit | Modifier | 编辑 | 編輯 | |
| Send | Envoyer | 发送 | 傳送 | Not "Submit", « Soumettre » |
| Set up, Configure | Configurer | 配置 | 設定 | |

**States.** In French they agree with the thing they describe: « Tâche
terminée », « Agent arrêté ».

| English | French | Simplified | Traditional | Use, and not |
|---------|--------|------------|-------------|--------------|
| Running | En cours; a service: En marche | 运行中 | 執行中 | |
| Done; Succeeded | Terminé; Réussi | 已完成; 成功 | 已完成; 成功 | Succeeded only beside Failed. Not Finished, Completed |
| Failed | Échec | 失败 | 失敗 | Not échoué, Error |
| Stopped; Not running | Arrêté | 已停止; 未运行 | 已停止; 未執行 | |
| Waiting for… | En attente de… | 等待… | 等待… | Say for what |
| Queued; Pending | En file d’attente; En attente | 排队中; 待处理 | 排隊中; 待處理 | |
| Enabled, Disabled | Activé, Désactivé | 已启用, 已停用 | 已啟用, 已停用 | Not Active, Inactive |
| Off | Désactivé | 已关闭 | 已關閉 | A mode, a switch |
| Connected, Disconnected | Connecté, Déconnecté | 已连接, 未连接 | 已連線, 未連線 | |
| Missing; Not found | Manquant; Introuvable | 缺少; 未找到 | 缺少; 找不到 | Not found: it was looked for |
| Expired; Timed out | Expiré; Délai dépassé | 已过期; 超时 | 已過期; 逾時 | |
| Unavailable; Not supported | Indisponible; Non pris en charge | 不可用; 不支持 | 無法使用; 不支援 | Not "Not available" |
| Saving…, Deleting… | Enregistrement…, Suppression… | 正在保存… | 正在儲存… | Not …中… |

## Phone and touch

Two different questions, two media queries:

- **Phone**, `(max-width: 767px)`: little room. Dialogs, menus and pickers become
  sheets at the bottom, columns become one, footers stack with the main action on
  top. The buttons of a step of a wizard share the width instead: "Back" and
  "Continue" stay side by side, where the thumb expects them.
- **Touch**, `(max-width: 767px), (pointer: coarse)`: fingers. Controls grow and
  every target is about 44 px high, if needed with an invisible margin. The one
  exception is a text field or a native list of size `sm`, 36 px, for toolbars: the
  browser draws nothing around them. Fields use 16 px text,
  or iOS zooms in. That margin is the `::before` of a small or link button: an
  icon written in a stylesheet goes on an element of its own.

Nothing to do in a page: the components and the `--control-*` heights follow.
Write no `min-height` for touch. Nothing may exist on hover only. At 390 px
nothing scrolls sideways, except inside a table, a tab bar, a segmented control
or a code block.

## Accessibility

- Every control has a name: a `label`, or `aria-label` when it stands alone. The
  name of a control that shows a path is the path: the marks that keep it in the
  right order (U+2066…U+2069) are for the eye only, never in an `aria-label`.
- Focus is a 2 px `lake` ring, 2 px away, or inside where the container clips
  (tabs, segments, menu items, tables, the whole row of a list); text fields have a halo. The whole app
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
- A box that scrolls and holds texts for screen readers only (`sr-only`) is
  `position: relative`: without it they are placed from the page, which then
  scrolls for nothing.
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
   subject: `blocks`, `forms`, `options`, `panes`, `rows`, `files`), then run
   `npm run build:css && npm run e2e:gallery`. `layout.spec.js` checks heights,
   shapes, touch targets, overflow, names and the contrast of controls for the
   whole gallery. An owner that redraws, refuses or answers late goes in
   `gallery/pages/cases.tsx`, with its test in `cases.spec.js`.
5. Look at the screenshots in `gallery-shots/` (dark and light, 1280 and 390 px).
6. Add its line in this page.

The styles of the library are in no cascade layer, so they win over those of an
area: to place a button somewhere, such as floating over a thread, place a box
around it.

The colours of code come from `src/code-theme.ts` only. The colours of both
terminals come from `src/terminal-theme.ts`. xterm corrects
what a program writes under 4.5:1, which also greys inverse text (the status
line of `vim`) to 4.8:1.

An icon is an SVG mask in `theme/icons.css` on a 24 px grid with a 1.75 px
stroke; `npm run build:theme` makes its name a type.

## What checks the rules

| Check | What it refuses |
|-------|-----------------|
| `unit/design-system.test.ts` (`npm run test:unit`) | In a page: a raw control, a tooltip of the browser, an old class, a colour that is not a token, an emoji, a date written out of `format.ts`, a status region that is hidden while it is empty, HTML written into the page, an inline style, a class of the library. In a sheet of an area: the same colours, `!important`, a rule that changes the library or styles an element everywhere. Its few exceptions are in that file, each with its reason and its count |
| `e2e/specs/tidy-layout.spec.js` | In the chat and in each section of the settings, on a phone and on a desktop: controls of one row that differ in height, an icon button that is not square, what leaves the screen or is cut, a target too small for a finger. `expectTidyLayout(page, name)` of `e2e/layout.js` checks any other page or dialog |
| `e2e/specs/contrast.spec.js` | Text under 4.5:1, in both themes |
| `e2e/gallery/` (`npm run e2e:gallery`) | All of this, with the keyboard, for each component in each state |
| `scripts/i18n-check.sh` | A text that one language does not have |

A new section of the settings has to be added to `e2e/settings-sections.js`, or
the first test of `tidy-layout.spec.js` fails.

## What mods and plugins can rely on

The token names in `tokens.css`, `html[data-theme]`, and the vocabulary of mod
views (`tone`, `emphasis`, icon names). Class names are internal and change
without notice.

## Outcomes, refusals and focus

An action can succeed, be refused or never be answered, and it can take away the
control that started it. A few modules cover this, see the "Outcomes" page of the
gallery. A page uses them and does not write its own. A refusal is drawn where
the action was made: in the row, under the button, in the dialog, not at the top
of the page.

| Module | What it gives |
|--------|---------------|
| `refusal.ts` | `reasonOf(error)` says why: it takes the `error` of an RPC answer or what a `catch` got. `withReason("Could not save", error)` makes the sentence. `fetchOrThrow` is `fetch` that throws the reason of a refusal, or its third argument when the server gives none; `responseReason` and `answerReason` read an answer that the page already has. `fetchAnswer` is for a page that handles the refusal itself: like `fetchOrThrow`, it says in words that the server does not answer. `fetchOptional` is for a feature that some versions come without: it answers `"notBuilt"` there, which is not a refusal |
| `RetryNotice` | What could not be read (`title`) and why (its text), where it would be, with "Retry". A form whose values were not read is not drawn: its empty fields would look like the settings. Pass `retrying` until the answer comes and keep the notice: its button keeps the focus. `subject` goes in the name of the button when several rows can show the notice. What was read before may stay on the page |
| `RowFailure` | What was refused, for the `error` of the `ListRow` that asked. It scrolls into view and is read aloud, and a mouse can select it even in a row that opens. Its children are one sentence, or one for each thing that failed. Under the button of a form, use `FormMessage` |
| `RefusalNotice` | Why a step of a wizard was refused, when the answer is too long for a `FormMessage` beside the buttons. It scrolls into view too |
| `useFormErrors` | What is wrong in a form, by field, see below |
| `keepFocus`, `focusNext` | Where the keyboard goes on from, see below |

**The reason of a refusal** is the translated text of its code when that text
says why ("This name is taken"). A code like `INTERNAL` only says that something
failed: the sentence of the server is shown then, in English. A new code with a
text in `locales/*/errors.ts` is used by every page. When its text does not say
why, add the code to `VAGUE_CODE` too. Codes that end in `_FAILED` are in it
already; one whose text says more than the server has to be taken out, as
`FILES_STORAGE_FAILED` is. An answer of several lines, such as the output of a
git hook, is kept whole. A page of HTML comes from a proxy in front of Antre and is never
shown: its status then says what it can, that the server does not answer or that what was
sent is too large.

**A form** gives the hook what is wrong, in the order of its fields:

```tsx
const errors = useFormErrors();

async function save(): Promise<void> {
	if (!errors.accept({ name: name ? null : t("keys.nameRequired") })) return;
	const res = await sendRpc("keys.add", { name });
	if (!res.ok) errors.refuse(reasonOf(res.error));
}

<TextField {...errors.field("name")} label={t("keys.name")} value={name} onInput={setName} />
<FormMessage error={errors.refusal} />
```

`accept` shows each error under its field, opens the closed `Disclosure` that
holds the first one and puts the user in it. Typing in a field takes its error
away. Do not turn the save button off while something is missing: the form says
what. In a `Dialog`, the `FormMessage` goes in `message`. In a form that stays on
its page, give the refusal to `setError` of `useSaveState` too: it says it in a
toast when the user has left the page before the answer. The toast adds the name
given to the hook, so pass either a name and the reason alone, or no name and a
whole sentence.

**The focus** is lost when the control that has it goes away or is turned off,
and the keyboard starts again at the top of the page. `Page`, the sign-in pages,
the steps of the first setup and the side panes keep it already; another frame
passes `keepFocus` as its `ref`. The focus goes to the next control of the row or
the form, else to the row that takes its place, else to the title of the part, or
to its first control when it has no title; from a dialog or an `aside`, back to
what opened it. When a button puts another `Page` in place of its own, the title of
the new one takes it. It is never taken from where the user has put it, even when
the field that is left draws the page at that moment, and it does not come back to
a field left by a press on nothing.

A form or a panel that opens in the page, such as one under its row, needs
`data-opened` for the same way back. When another control stands between the
button and the panel, give it the id of the button:

```tsx
<Button id={reviewButton} aria-expanded={open} onClick={toggle}>{t("mods:review")}</Button>
<MenuButton label={t("mods:actionsFor", { mod })} getMenu={menu} />
…
{open ? <div data-opened={reviewButton}>…</div> : null}
```

When the right place is another one, say it in the handler, before or after the
change:

```tsx
setEditing(null);
focusNext(`#${ADD_ID}`, `#${TITLE_ID}`); // The first that is on the page, or that will be.
```
