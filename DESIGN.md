# Design charter

Rules for everything visual in Trois Francs: the app (`app/src/web`) and the documentation (`documentation/`). Read it before any UI work. Values live in `design/tokens.css`, never here.

## Words

- **Charter**: this document (the rules).
- **Tokens**: the values (`design/tokens.css`: colours, fonts, sizes, radii, spacing). The single source.
- **Theme**: a variant of the tokens, light or dark. Dark follows the system setting (`prefers-color-scheme`); there is no switch.

## Intention

Calm first, accounting precision second. Little colour, hard edges, strict alignment. A hint of the name (a franc, a coin) only in the logo and in empty states.

## Surfaces

Five greys, pure (no tint), one to three points of lightness apart:

| Token | Use |
|---|---|
| `--bg-table` | the "table": page background, visible on both sides of the column |
| `--bg-paper` | the "paper": the central column laid on the table, with a 1px side border |
| `--bg-band` | alternating section bands, header and footer cells |
| `--bg-sunken` | recessed: gauge tracks, table header, inline code |
| `--bg-active` | hovered or active element |

Also `--bg-card` (cards, sign-in card), `--bg-input`, `--bg-code`, `--bg-note`, and `--overlay`, the veil behind a modal dialog (it only dims the page; the dialog is told apart by its ink border).

## Ink and rules

- One ink, in opacities: `--ink` (titles, strong values), `--ink-body` (text, about 80%), `--ink-muted` (secondary text, labels, about 65%), `--ink-faint` (decoration only, never informative text).
- 1px rules (`--line`, `--line-strong`, `--line-input` for form fields). Horizontal rules for tables and sections. Vertical rules only in card grids, the balance frame and the header made of cells.
- No shadows. No gradients (the select chevron is the one drawn with them, from `--ink`). Do not use elevation to separate things: use a rule or a surface step.
- Radii: `--radius` (4px) for fields, buttons, bars; `--radius-card` (6px) for cards and blocks. Never a pill, never a circle except the logo discs.

## Typography

- **Space Grotesk** (`--font-display`): titles and the big figures.
- **Inter** (`--font-sans`): running text, UI, and every column of amounts.
- **JetBrains Mono** (`--font-mono`): labels, headings of sections, dates, code, in spaced capitals (`--tracking-label`).
- A user-typed name inside a `.label` (the name to retype before a deletion) keeps its real case: it is set apart in quotes, Inter semibold, without capitals (`.typed-name`).
- Section numbers `01`, `02`... in mono, in the accent colour, in a box with a rule on its right.
- Fonts are self-hosted woff2 (`design/fonts/`, licences in `design/OFL.txt`). No external font service, no CDN.

## Amounts

The amount is the most important element of the app: it must read at a glance and never be ambiguous. An amount is an integer in the minor unit of its currency (never a float); text only exists at the edge, built by `app/src/shared/money.ts`.

### Display

- Format: the user's locale and the amount's currency, through the money module: `1 234,56 €` (fr), `€1,234.56` (en). The thousands separator and the space before the symbol are narrow no-break spaces (U+202F), so an amount never wraps inside itself (`white-space: nowrap`).
- Tabular figures (`font-variant-numeric: tabular-nums`), right-aligned in columns, so decimals line up from one row to the next.
- Sign: a negative amount starts with the real minus sign `−` (U+2212), never a hyphen, placed before the symbol or the figures as the locale does. A positive amount has no `+` in a display. Zero has no sign.
- Two sizes. **Large** (a balance, a total): Space Grotesk semibold, `--text-3xl`, `--tracking-display`. **Small** (a list, a table cell): Inter regular, `--text-base`, and `--text-sm` in dense tables. The currency is part of the text, at the same size.
- Colour, by sign, never by taste: negative `--amount-neg` (plain ink), positive `--amount-pos` (muted green), zero `--ink-muted`. Red (`--amount-over`, `--alert-danger`) is reserved for an overrun or an alert and is never used by the amount itself. Colour never carries the meaning alone: a negative amount is also told by `−`.
- Accessibility: the visible text is `aria-hidden`; a visually hidden text carries the spoken form, with the sign as a word and the currency by name: `moins 1 234,56 euros` (fr), `minus 1,234.56 euros` (en).
- Contrast: every amount colour keeps 4.5:1 against `--bg-paper`, `--bg-card` and `--bg-band` in both themes.

### Entry

The field works like a cash register: the digits enter from the right and the decimal mark never has to be typed.

- Typing `1 2 3 4 5 6` reads `1 234,56` (EUR). The number of decimals follows the currency (none for JPY, three for KWD). Changing the currency keeps the integer and only moves the mark: no conversion.
- The field is a text input with a numeric virtual keyboard (`inputmode="numeric"`), right-aligned, tabular figures, Space Grotesk medium at 28px, in a bordered box at least 56px high with the `--line-input` border and the focus ring of the charter. Its label is a regular `.label`; the currency code sits at the end of the box in mono, muted.
- Grouping is applied while typing. The caret is always at the end: the field never exposes a selection to move, and the app never reads the field's selection to decide what a key does. Each key is applied to the amount, then the field is redrawn from the amount (not the other way round): a digit never replaces what was already typed.
- Keys: a digit appends; Backspace and Delete remove the last digit; `-` (or `−`) toggles the sign; `+` sets it positive; a paste is read as a whole amount (`1234,56`, `1234.56`, spaces ignored, `-` allowed) and replaces the value. Anything else is ignored. A **C** button at the end of the box resets the amount to zero and the sign to positive.
- Sign: a large `+` or `−` button in a sunken cell before the digits (64px wide, Space Grotesk semibold 36px). It is a toggle (`aria-pressed`, accessible name "Negative amount") and also answers to the `-` key. Under the box, a text label in mono capitals tells the sign without relying on colour: "Positive", or "Negative" in an ink-bordered tag. The default sign is positive. The digits take the colour of the sign (`--amount-pos`, `--amount-neg`, `--ink-muted` at zero), so the sign reads at a glance. The sign is kept while the digits are corrected; `−0` is `0`.
- Value: the field gives the integer of minor units, or nothing when it is empty. An empty field is invalid; a caller that wants zero prefills it with `0`. It never gives a decimal.
- Errors, in words, under the field with `role="alert"` and a `--alert-danger` border, never colour alone: a digit that would pass the bound (10^12 minor units) is refused and says so; a paste with too many decimals for the currency, or that is not a number, is refused and says so (for JPY: the currency has no decimals); an empty field says the amount is required, but only when the form is submitted (never on leaving the field), and the form focuses the field. The message goes away on the next valid key. The refused key leaves the amount as it was.
- Touch: every control is at least 44px by 44px (the sign and reset buttons span the box height).

## Accent

Ultramarine (`--accent`) marks three things only: main actions (the primary button), the current navigation item, and section numbers. Nothing else is accent-coloured (secondary buttons and links are ink). In the documentation, links in running text keep the accent so they stay recognisable.

The user's palette is eight named swatches, in this order: `--swatch-blue`, `--swatch-teal`, `--swatch-ochre`, `--swatch-plum`, `--swatch-violet`, `--swatch-olive`, `--swatch-brick`, `--swatch-slate`. Workspaces use them first, categories later. Only the swatch key is stored, never a hex value. Each has a value per theme and keeps at least 3:1 against `--bg-paper` and `--bg-card`.

- The dot (pastille) is a square with `--radius` corners (never a circle), decorative, next to the name and never alone: the name always carries the meaning too.
- A 3px strip in the swatch colour runs along the top of the header.
- On a phone (760px and below) the header cells stay on a single line: in the workspace cell the mono label sits above the workspace name (stacked, not side by side), and the name is cut with an ellipsis when it is too long, like the user name. Desktop keeps label and name side by side.
- Surfaces are never tinted: no coloured background, card or band.

## Operations

Everything below applies to the operations of an account: the table on the account page and the two lists on the home page. All measures come from tokens; amounts follow the rules of "Amounts". Interface strings are given in French, then English in brackets where the wording matters; the app always shows them in the language of the app. In the interface an operation is always called "Transaction(s)" (French and English), never "Opération"; "operation" is the word of the code and of this file only.

### Dates

- Entry: the browser's native date field (`type="date"`), so the picker and the order of day, month and year follow the browser. A click anywhere in the field opens the calendar (`datePicker` action, `showPicker()`), with a pointer cursor; typing the segments still works. Its value is an ISO day (`2026-12-01`), read and written as a calendar day, never shifted by a time zone.
- Display: always in the language of the app, not of the browser, through `Intl.DateTimeFormat`. Day headers are long (`mardi 1 décembre`, `Tuesday, 1 December`); a date inside a row is numeric with two-digit day and month (`01/12/2026`), in mono, `--text-xs`, `--ink-muted`.
- Relative words replace the date only in a day header, as a tag after it: "aujourd'hui", "hier", "demain" (today, yesterday, tomorrow); a day after today with no relative word carries the tag "à venir" (upcoming).

### Operations table (the Journal)

One table for the account page, grouped by day. The home lists use the same rows and headers.

- Structure: a `role="table"` with one `role="rowgroup"` per day. A day is a header row, then its rows. 1px `--line-strong` rule above the table, 1px `--line` rule under every row. No outer box, no zebra stripes.
- Day header: sticky at the top of the viewport (`position: sticky; top: 0`), 32px high, `--bg-sunken`, mono `--text-xs` capitals with `--tracking-label`, `--ink-muted`. The long date is on the left, with its relative tag (a 1px `--line-strong` box, `--radius`, `--ink`). On the right, the **total of the day**: the sum of that day's amounts, small amount style, only when every operation of the day is in the same account (always true on the account page; on the home page the total is dropped for a day that mixes accounts, and for the last day of a list that shows fewer rows than it holds, since that day may go on beyond the rows). A day in the future has no other mark than its tag.
- Row: 44px minimum, grid `44px | description | amount | balance`. Columns: the pointing box (44px, centred), the description (a button that opens the edit dialog, `--text-sm`, one line, ellipsis, full text in `title`), the amount (right-aligned, `--text-sm`, tabular), the running balance (10rem, right-aligned, `--text-xs`, `--ink-muted`; a negative balance in `--ink-body`). A row in the future sits on `--bg-band`. Hover and keyboard focus use `--bg-active`; keyboard focus adds a 2px `--focus-ring` outline, inset. A row waiting for the server keeps its place at 55% opacity on description and amount.
- Row order: newest day first, and inside a day the most recent entry first. The default sort is by date, descending.
- Late: a not-pointed operation dated before today shows a tag "retard −3 j" (late −3 d) in `--alert-danger` after its description, and a visually hidden "en retard". Red is allowed here because it is an alert; the tag text carries the meaning, the colour only reinforces it.
- Home only: the account (colour square and name, `--text-xs`, `--ink-muted`) sits at the end of the description cell.
- Sort and filters, above the table, in one command bar: a search field (`/` focuses it), then pointing (all / pointed / not pointed), direction (all / income / expenses), "from" and "to" dates, and "Sort by" (date, description, amount, each ascending or descending). Fields are 40px high, `--text-sm`, with a mono label above. Any change returns to page 1. A button "Clear filters" appears while a filter is active.
- Any sort other than by date, and any filter, turns the table into a **flat list**: no day headers, no day totals, the date moves into the row (mono, 5rem, before the description) and a not-pointed past date takes `--alert-danger`; a future row also carries the tag "à venir".
- **Running balance**: the balance after each operation, computed over the whole account in date then creation order (not over the visible page). It is shown only when the table is sorted by date and no filter is active; otherwise the column disappears and a note under the table says so ("Solde ligne à ligne masqué : disponible en tri par date, sans filtre."), in `--text-sm`, `--ink-muted`. The header figures of the account never depend on filters.
- Pagination: 50 operations per page, under the table: the range ("51–100 sur 134", `--text-sm`, `--ink-muted`) on the left, "Précédente" and "Suivante" buttons (44px, labels dropped on a narrow screen, the arrows and `aria-label` stay) with "Page 2 sur 3" on the right. Changing page scrolls to the top. A day may be cut by a page break: its total is still the sum of the whole day (the server computes it), on both pages.
- Empty account: the centred empty state of the charter (a coin, `--ink-faint`), the title "Aucune transaction sur ce compte" in Space Grotesk `--text-lg` medium, the help "Ajoutez la première pour voir le solde bouger.", and the primary button "Ajouter". No table headers, no pagination.
- No result under a filter: "Aucun résultat." with "Aucune transaction ne correspond aux filtres." and the "Clear filters" button; the command bar stays.
- Mobile (up to 760px): side padding `--space-3`; the filters fold behind a "Filtres" button (`aria-expanded`, a • when one is active) and the search field stays visible; the row becomes two lines, the description wrapping on its own cell with the account or date under it, the amount above the running balance on the right; the shortcut hint is hidden; the account header cells wrap (see the cards).

### Operations page (all accounts, `/w/<id>/operations`)

The table of the account page, over every account of the workspace. Title "Opérations" (h1, Space Grotesk `--text-2xl`) and the "Ajouter" button; no balances above the table.

- Same command bar, rows, flat list, day headers, pagination and shortcuts as the account page. The day total shows only when every operation of the day belongs to one account.
- Account column after the category (grid `44px | description | category 13rem | account 9rem | amount`): the account's colour square and name, `--text-xs`, `--ink-muted`, one line with an ellipsis, full name in `title`. On a narrow screen it is a third line under the category, in the same cell column as the description.
- Two more filters in the command bar, before "Pointage": "Compte" (the token filter of "Payees › Filters", with a search: "Tous les comptes", then the accounts, each with its colour dot, only those of the chosen currency; shown from two accounts) and "Devise" (a select: "Toutes les devises", then the currencies; **shown only when the workspace has more than one currency**, since a list in two currencies has no total that means anything). Both are in the address (`?account=<id>&currency=EUR`) and count as filters.
- No running balance column and no note about it: a balance only makes sense for one account.
- The "Catégorie" filter lists, at the end of the subcategories of the chosen category, "Sans sous-catégorie" (the operations of the category left without one); the address carries `subcategory=none`. The account page offers it too.
- Empty workspace: "Aucune opération dans ce portefeuille" with the help "Ajoutez la première depuis un compte pour la voir ici." and the "Ajouter" button when there is an account.

### Keyboard shortcuts

- `j` / `k` or the down / up arrows move the focus from row to row; rows are focusable by script (`tabindex="-1"`), the row's own controls (pointing box, description button) stay in the normal tab order. Space or `x` toggles the pointing of the focused row; Enter opens its edit dialog; Delete or Backspace deletes it (toast with "Annuler"). `n` opens the new-operation dialog; `/` focuses the search field.
- They are ignored while typing in a field, with Ctrl, Cmd or Alt held, and while a dialog is open. Inside the dialog, Ctrl+Enter or Cmd+Enter saves and Escape closes.
- A mono hint line under the command bar lists them ("Raccourcis : j k déplacer · espace pointer · entrée modifier · n ajouter · / chercher"); it is `aria-hidden`, hidden on touch widths, and the "Ajouter" button carries a `kbd` "n" (mono `--text-xs`, 1px border in the text colour, `--radius`).
- Clicking a row outside its controls opens the edit dialog.

### Operation dialog (bottom sheet)

A modal `dialog`, a sheet fixed to the bottom of the screen at every width, for creation and edit.

- Surface: `--bg-card`, 1px `--ink` border except at the bottom, top corners `--radius-card`, no shadow. Width `min(34rem, 100vw)`, centred on a wide screen, full width on mobile; maximum height 92dvh; the body scrolls, the header and the footer stay in view. The backdrop is `--overlay`; a click on it closes the dialog.
- Header: the title (Space Grotesk `--text-xl`: new or edit) and a 44px close button "Fermer" at the end, with a 1px `--line` rule under it. Footer: a 1px `--line` rule above, "Supprimer" (danger button, only when editing) on the left, then "Annuler" and "Enregistrer" (primary) on the right; it keeps the bottom safe area on phones.
- **Field order**: 1. amount, 2. payee (see "Payees"), 3. description, 4. date, 5. account, 6. pointed (the category selector of "Categories" follows the description). Two columns on a wide sheet: amount, description and the pointed box take the full width, date and account share a row; one column on mobile.
- Amount: the amount field of the charter ("Entry"), first and focused when opening a new operation (when editing, focus lands on the amount as well). **The sign starts negative** on a new operation (most operations are expenses) and shows "Négatif" in the sign tag; editing starts from the stored sign. Zero is refused: "Le montant est obligatoire et ne peut pas être zéro." The currency is the one of the chosen account and follows it.
- Description: text field, up to 200 characters, optional when a payee is chosen (see "Payees"), with a live counter `0/200` at the end of the field (`--ink-muted`, `--alert-danger` past the limit; it is never the only sign, the error text says it too).
- Date: native date field, today by default. Account: a select; the account of the current page by default, the first one on the home page; when editing, only accounts in the same currency are offered, with the hint "Seuls les comptes de même monnaie sont proposés."
- Pointed: a checkbox with its label "Pointée", unchecked by default, 44px high including the label.
- Errors: under their field, `role="alert"`, `--alert-danger` text and border, `aria-invalid` and `aria-describedby` on the input. Saving with an error keeps the sheet open and moves the focus to the first invalid field (in field order).
- Closing returns the focus to the element that opened the dialog (the row's description button, or the "Ajouter" button).
- After a save, the sheet closes, the list is redrawn and the saved row flashes (`--bg-active` fading to nothing over 1.7s) and a toast without action says "Transaction enregistrée."

### Toasts

A single toast at a time, replaced by the next one. Surface `--ink` with `--bg-paper` text, `--radius-card`, 48px minimum, no shadow; a message, an optional action button (44px, 1px border in the text colour, semibold) and a 44px close button. It sits at the bottom right (`--space-4` from the edges) on a wide screen and spans the width on mobile (`--space-3` margins, above the bottom safe area). It is a polite live region (`role="status"`), never takes the focus, and stays above an open dialog.

- **Undo toast**: after a deletion, "Transaction supprimée." and the action "Annuler", which restores the operation exactly where it was and says "Transaction rétablie." through the live region. 8 seconds.
- **Pointed toast**: when an operation pointed from the home page leaves it (see below), "Pointée : elle n'apparaît plus ici." with the action "Annuler", which un-points it. 8 seconds.
- Plain confirmations (save) last 3.5 seconds and have no action.

### Account balances ("Journal")

The balances of an account are read like a ticker, in the style of the day-grouped lists below them: text between two rules, or cells of one frame, never loose tiles.

- **Account page header**: a title row, then a ticker. The title row holds the account's square swatch (14px), its name in Space Grotesk `--text-2xl`, its currency code in mono (`--text-xs`, `--ink-muted`), and the primary "Ajouter" button at the end. The ticker is a description list between two 1px `--line-strong` rules (top and bottom, no side border, no box), padded `--space-3` vertically, with three items side by side separated by `--space-6`: "Solde" (balance up to today), "Solde pointé" (cleared balance) and "Solde prévisionnel" (projected balance). Each item has a mono capital label, then the amount in Space Grotesk semibold, `--text-xl`, `--tracking-display`. The third item has a select next to its amount ("Fin du mois" / "Fin de l'année", 32px high, `--text-sm`) which sets the projection date. Items wrap onto a new line when the width runs out, and the amounts wrap rather than overflow. The ticker is a group labelled "Solde". On mobile the amounts drop to `--text-lg`.
- **Home page**: a section "Comptes" with one frame (1px `--line-strong`, `--radius-card`, `--bg-card`) holding one cell per account, in an auto-fitting grid (cells at least 13rem wide) with 1px `--line` rules between the cells, padded `--space-3` by `--space-4`. A cell shows, from top to bottom: the swatch square, the account name as an ink link to the account page (`--text-sm`), the currency code in mono, and the "Modifier" button pushed to the end; then the balance in the ticker amount (`--text-xl`, `--text-lg` on mobile; it wraps); then a line "Fin du mois" followed by the projected balance, in `--text-xs` and `--ink-muted`. The whole cell is the link to the account (a pseudo-element covers it; the edit button stays above it, 44px high); cells highlight with `--bg-active` on hover. On mobile the grid falls back to one column, the cells stacked and separated by the same rules.
- **Totals per currency** (home page, several accounts): below the frame, a ticker between two `--line-strong` rules with one item per currency: the currency code in mono, the total balance in the ticker amount, then "Fin du mois" and its projected total in `--text-xs`.

### Home page sections

Below the accounts, two lists made of the table rows above (grouped by day, with the account in each row), each under a head: a mono capital label on the left, the count on the right (mono `--text-xs`, `--ink`), a 1px `--line-strong` rule under it, then a one-line help in `--ink-muted`.

- **"À pointer"** (to clear): not-pointed operations dated up to 7 days ahead of today, with no lower bound, oldest first, so the most overdue is at the top. A late row carries the late tag of the table and its day header text is `--alert-danger`. Help: "Non pointées, jusqu'à 7 jours devant vous." Empty: "Rien à pointer."
- **"Pointées récemment"** (recently cleared): pointed operations of the last 7 days (today included), newest first. Help: "Pointées sur les 7 derniers jours." Empty: "Rien de pointé ces 7 derniers jours."
- Each list shows 20 rows at most. When there are more, the count reads "20 sur 134" (shown of total), otherwise just the total. There is no pagination on the home page; the account page is where to see the rest.
- **Transition when pointing**: 1. the box turns busy (dashed border, a slow pulse, `aria-busy="true"`) while the change is saved, and the live region says "Pointage en cours…"; 2. once saved, the row **stays in its section for 1.2 seconds**, on `--bg-note`, with the annotation "→ Passe dans « Pointées récemment »" (or "→ Repasse dans « À pointer »" when un-pointing) in mono `--text-xs`, `role="status"`; 3. then it moves to the other section and flashes (`--bg-active` fading to nothing over 1.7s). Pointing another row during the 1.2 seconds ends the wait of the first at once. Under `prefers-reduced-motion` the pulse, the flash and the fade are dropped; the 1.2 seconds of annotation stay, because they carry information.
- **Leaving the page**: a not-pointed operation older than 7 days belongs to "À pointer" but not to "Pointées récemment" once pointed. When it is pointed from the home page it therefore goes to neither list: after the 1.2 seconds it simply disappears and the "Pointée" toast says why. The annotation of the first step reads "→ Sort de cette page" in that case. The same operation pointed from the account page needs none of this.
- **Editing from the home page**: the description of a row is a button (in the tab order) that opens the edit dialog of the account page, category included; a click anywhere on the row outside its controls does the same, and the pointing box and the account link never open it. There is no row navigation by keyboard on the home page; the "Récentes" group of the category selector stays empty there. Opening the dialog first ends the 1.2 seconds of a pointing still held, as if they were over.
- **After the dialog**: a save shows the toast "Transaction enregistrée.", loads both lists and the balances again at once (no 1.2 second hold, even when the pointing or the date changed), and flashes the saved row if it is still listed; a row that no longer belongs to either list simply goes, with the saved toast only (the "Pointée" toast is for the pointing box). A deletion loads them again and offers "Annuler" as on the account page; the undo flashes the restored row. Closing the dialog returns the focus to the description button of the row that opened it, when the row is still listed.

### Pointing box

- A native `input type="checkbox"` restyled with `appearance: none`: 22px square, 1.5px `--line-input` border (3:1 against `--bg-input`, `--bg-paper` and `--bg-band` in both themes), `--radius`, `--bg-input` fill. Checked: `--ink` fill and border, with a tick drawn in `--bg-paper`.
- The hit area is 44px by 44px (the 44px first cell of the row; a pseudo-element extends it by 11px on each side wherever the cell is smaller). It is never smaller than that, on any pointer.
- Accessible name: "Pointée : <description>" ("Cleared: <description>"); the state is the native `checked`; `aria-busy="true"` while saving. A change is announced through a polite live region: "Pointage en cours…", then "Pointée : <description>" or "Non pointée : <description>". The control keeps the focus when the row moves between sections.
- Focus: the focus ring of the charter. Colour is never alone: the tick, the dashed border and the text of the announcement all carry the state.

## Categories

Everything below applies to the Category and Subcategory of an operation. Strings are given in French, then English in brackets where the wording matters. In the interface: "Catégorie" / "Sous-catégorie" (Category / Subcategory), and operations are "Transaction(s)". A category is never called a "tag". The design is the "Index": a boxed mark in the list, a single-facet filter, a token selector and a master-detail management page. All measures come from existing tokens; no token is added.

### Category mark

- The dot is the one of the charter ("Accent"): a square, `--radius` corners, in the swatch of the category (a subcategory inherits it), decorative. The mark is **never the dot alone**: the text carries the meaning.
- The mark reads "Catégorie › Sous-catégorie" (`--text-sm`): the parent in `--ink-muted`, the separator `›` (decorative, `aria-hidden`) in `--ink-muted`, the subcategory in `--ink`. With no subcategory, the category name alone in `--ink`. The whole mark is one element with the full text in `title` and a visually hidden "Catégorie : …". It never wraps: each name is truncated with an ellipsis, the parent shrinking first and the subcategory last.
- An operation with no category shows nothing in that cell (no dash, no "Sans catégorie"): absence is the normal case, and filling the column with a word would drown the filled ones.

### Category selector (operation dialog)

A new field in the operation dialog, **4th in the order** (amount, payee, description, **category**, date, account, pointed; see "Payees"), full width on a wide sheet. Optional, never blocks the save, never in the focus order before the amount (the amount keeps the first focus).

- **Closed, no category**: label "Catégorie" (mono capital, like the other labels) with, at its end, the link "Gérer les catégories" (`--text-xs`, `--ink-muted`, underlined, 44px hit area); then a text field (44px, `--line-input` border, `--bg-input`, `--radius`) whose placeholder is "Rechercher ou créer…" (Search or create…). The placeholder carries the empty state: there is no word "Sans catégorie" in the field.
- **Closed, with a category**: the field holds a **token**, a box (1px `--line-strong`, `--radius`, `--bg-card`) containing the category mark (dot, "Catégorie › Sous-catégorie") and a 32px "×" button at its end (`--ink-muted`, `--ink` on hover) named "Retirer la catégorie : <name>". The text input stays after the token, empty and focusable, so typing again searches. Clicking "×" clears both levels in one click, keeps the focus in the field and says "Sans catégorie" through the live region. Backspace in the empty input removes the subcategory first, then the category.
- **Open**: focus or typing opens a panel under the field (above it when there are fewer than 240px below), the same width as the field, at most 330px high, scrolling inside; `--bg-card`, 1px `--ink` border, `--radius-card`, no shadow. The field shows a 2px `--focus-ring` outline while open. Rows are 40px high (48px on mobile), 1px `--line` rule under each, `--text-sm`; the highlighted row (arrow keys or hover) uses `--bg-active`; the selected row carries a drawn tick at its end (never colour alone).
- **Panel content without a query**, in this order, each group under a mono capital group header on `--bg-sunken` (`--text-xs`): 1. when a category is already chosen, its name as a header followed by its subcategories as flat rows ("Santé › Pharmacie"), and the category row itself when a subcategory is chosen; 2. "Récentes" (Recent): the last three category (or category and subcategory) pairs used on this account's operations, without the current choice; 3. "Toutes les catégories" (All categories): every category, in the order of the charter (swatch palette order, then name without accents), each with its subcategory count on the right ("3 sous-cat."). Subcategories of the other categories appear only by typing or by choosing their category first.
- **Search on both levels**: case- and accent-insensitive substring, the match highlighted with `<mark>` (a 2px underline in `--ink`, never a coloured fill). "pharm" gives "Santé › Pharmacie" as a flat row (dot, parent in `--ink-muted`, `›`, subcategory). A category whose name matches is listed as itself; a subcategory whose name matches is listed under the flat form. A query with `›` ("santé › o") searches the subcategories of the category named before it; `›` is the only separator, so a name may hold `>` or `/` ("Eau/Gaz").
- **Creation**: the group "Créer" (Create) is pinned **at the top** of the results while a query exists, above the matches, so it stays reachable on 40 categories. Two possible rows, each with a "+" in a 1px box:
  - "Créer “X”": creates a **category** named X; the row ends with a dot in the **next free swatch** and the words "nouvelle catégorie" (new category). The next free swatch is the first of the palette not used yet, then the least used (duplicates are allowed).
  - "Créer “X” sous Y": creates a **subcategory** X under the category Y, with Y's dot. It is offered (a) when a category Y is already chosen and the query is not a name of Y or of one of its subcategories, and (b) when the query is "Y › X" and Y exists (case- and accent-insensitive); with "Y › X" and no such Y, the only row offered is "Créer “Y › X”" (same "+" box, the dot of the next free swatch and "nouvelle catégorie"), creates the category Y and then its subcategory X, selects X and says "Sous-catégorie « X » créée sous Y." (X is never dropped; if the subcategory fails, Y stays created and selected, with the error). With no category chosen and no separator, only "Créer “X”" (a category) is offered.
  - When both are offered ((a) with no existing category named X), "Créer “X” sous Y" is first, since a chosen category makes the subcategory the likely intent; "Créer “X”" follows.
  - No row is offered for a name that already exists at that level (the existing row is listed instead), nor for a name longer than 50 characters: an error row (`role="alert"`, `--alert-danger`) says "Le nom dépasse 50 caractères." The names are trimmed. At 200 categories or 100 subcategories under Y, the row is replaced by "Limite atteinte : 200 catégories." / "Limite atteinte : 100 sous-catégories dans cette catégorie." (`--alert-danger`).
  - Creating is immediate (no confirmation): choosing the row calls the API at once, **selects** the new category or subcategory, closes the panel and says "Catégorie « X » créée." or "Sous-catégorie « X » créée sous Y." through the live region. The creation is not deferred to saving the dialog: cancelling the dialog keeps what was created (the category stays in the workspace, only the choice on the operation is dropped).
  - While typing, the highlighted row is the **first match**, not a creation row: Enter chooses an existing category or subcategory, and the creation rows are reached with the arrow keys (they stay pinned above the matches). With no match, the first creation row is highlighted.
- **No result**: a note row "Aucun résultat pour « X »." (`--ink-muted`) under the pinned creation row(s). **No category in the workspace**: the note "Aucune catégorie pour l'instant." in `--ink` with "Saisissez un nom pour en créer une." in `--ink-muted`, and the field stays usable.
- **Footer of the panel**: 44px, `--bg-sunken`, 1px `--line-strong` rule above: the link "Gérer les catégories →" on the left (`--ink`, `--text-sm`; a plain link that closes the dialog and opens the management page, so what was typed and not saved is lost, like any other close), and the counter "12/200" (mono `--text-xs`, `--ink-muted`) on the right.
- **Keyboard**: the field is an ARIA combobox (`role="combobox"`, `aria-expanded`, `aria-controls`, `aria-autocomplete="list"`, `aria-activedescendant`); the panel is a `role="listbox"` of `role="option"` rows (group headers are `role="presentation"`). Down / Up move the highlight (wrapping), Enter chooses it (and does not save the dialog), Escape closes the panel and keeps the dialog open (a second Escape closes the dialog), Tab closes the panel and moves on; Ctrl+Enter or Cmd+Enter still saves the dialog. The first row is highlighted on opening, or the selected row. A live region announces the number of results while typing, and the choice or the creation once made.
- **Mobile (up to 760px)**: the panel becomes a **bottom sheet** laid over the dialog (`--overlay` veil, top corners `--radius-card`, 1px `--ink` border except at the bottom, at most 78dvh, above the keyboard through `visualViewport`, bottom safe area kept). Its header holds the title "Catégorie" and a 44px "×" "Fermer"; under it a search field (the real combobox, focused on opening, 16px so that iPhone does not zoom), then the list, then the footer. In the sheet the first row of the list is "Sans catégorie" when one is chosen (the other way to clear it). Choosing a row closes the sheet and returns the focus to the field of the dialog.

### List and home (dot and mark)

- **Account table**: a new column after the description: `44px | description | category | amount | balance`, the category column `minmax(0, 13rem)`, cell left-aligned. The mark is framed: 1px `--line-strong` border, `--radius`, `--bg-card`, padding `2px --space-2`, `--text-xs`, truncated inside the box. The row stays 44px. The description keeps the remaining width and truncates first; the full text of both stays in `title`.
- **Flat list** (a sort other than by date, or a filter): the column stays. **Running balance** rules are unchanged.
- **Home**: the two lists ("À pointer", "Pointées récemment") show the same framed mark in the same column, with the account (colour square and name) staying at the end of the description cell. The framed mark is what is **added** to the home rows: no counter, no filter on the home page.
- **Mobile**: the row is two lines (see the table): the description on the first, the framed mark on the second line before the account or the date, separated by `--space-2`, the whole second line truncating (the mark takes the room before the account). A row with no category simply has no framed mark; the account or date goes first.
- Edit and create keep the focus rules of the dialog; after a save, the saved row flashes as before.

### Filters

In the command bar, after the pointing and direction filters. **One facet** instead of two fields. The button and popover below are replaced by the token field and in-flow list of "Payees › Filters" (same component); the rules on values, subcategories, the address and counting stay as written:

- Label "Catégorie" (mono, above), then a button (40px, `--text-sm`, `--line-input` border, `--bg-input`, `--radius`, 11rem to 18rem wide, truncating) showing the current value with the dot: "Toutes" (All) when none, "Sans catégorie" (No category: operations with no category), the category name, or "Catégorie › Sous-catégorie". Its chevron is drawn. The button has `aria-haspopup="true"` and `aria-expanded`.
- When a filter is active, a 40px "×" button after it, named "Effacer les filtres : Catégorie", clears the facet in one click. "Clear filters" also clears it.
- **Popover**: a `role="menu"` of `menuitemradio` rows (44px, `aria-checked`, the checked row bold on `--bg-band` with a drawn tick), 20rem wide at most (the viewport minus 2rem), 22rem high, scrolling, `--bg-card`, 1px `--ink` border, `--radius-card`. Order: "Toutes", "Sans catégorie", then the categories (charter order). **Only the chosen category unfolds** to show its subcategories as indented rows ("Toute la catégorie" is the category row itself; a subcategory row filters on it). The subcategory facet therefore is "visible only once a category is chosen", as the rule says, without a second field.
- A category filter **includes its subcategories**. "Sans catégorie" is the operations with no category (a subcategory always implies its category). One value per facet. A combination received by the address that does not hold (a subcategory outside the chosen category, or with "Sans catégorie") drops the subcategory silently, without error; a category that no longer exists drops the filter.
- The facet counts as a filter: it turns the table into a flat list, and any change returns to page 1. The text search covers the description and the payee name (see "Payees").
- **Mobile**: the facet sits inside the "Filtres" panel, full width; the popover opens inline under it (no overlay), at most 16rem high.
- With no category in the workspace the facet is not shown.

### Workspace menu link

(The workspace menu now groups this row with the payees one under "Gérer": see "Payees".) The link to the management page lives in the workspace menu, only while a workspace is current. The header has no cell for it: on every screen the menu is the way in.

1. **Foot of the workspace menu** (the `WorkspaceSwitcher` panel of the header): the second row of the group **"Gérer"** (see "Payees"), under its header and after "Opérations" (the page of all the operations, a plain link: text and arrow "→", no count), before "Bénéficiaires" and "Portefeuilles": the text "Catégories" (Categories) on the left, the number of categories in mono (`--text-xs`, `--ink-muted`) and a drawn arrow "→" (decorative) on the right. 44px, `--bg-sunken` and bold on hover, it is a link (`<a>`), part of the arrow-key order of the menu like the other entries. When the menu is opened outside a workspace (profile, management of workspaces), the row is not shown, and the group keeps only "Portefeuilles".
The link inside the category selector ("Gérer les catégories") is the second entry point.

### Management page (`/w/<id>/categories`)

A **master-detail** page: the list of categories on the left, the selected category on the right. The page keeps the width of the paper.

- **Wide screen**: grid `20rem | minmax(0, 1fr)`, `--space-5` apart, aligned at the top. The left pane is a frame (1px `--line-strong`, `--radius-card`, `--bg-card`), sticky under the header (`top: --space-3`, at most the viewport height minus 2rem, scrolling inside); the right pane is free of any frame, made of sections separated by 1px `--line-strong` rules. The first category is selected on arrival; the selection is kept in the address (`?c=<id>`) so that a reload or a link returns to it.
- **Left pane**: 1. a header: the page title "Catégories" (h1, Space Grotesk `--text-xl`) and the counter "12/200" (mono `--text-xs`; `--alert-danger` and bold at 200); 2. under a 1px `--line-strong` rule, the creation row: a name field (40px, label "Nouvelle catégorie" visually hidden, placeholder "Nouvelle catégorie…", up to 50 characters) and the button "Ajouter" (40px), then a hint line with the dot of the **next free swatch** and "couleur suivante : bleu" (next colour: blue), `--text-xs`, `--ink-muted`; at 200 the form is replaced by the limit note "Limite de 200 catégories atteinte : supprimez-en une avant d'en créer une autre." (`role="status"`); 3. the list: one button per category (44px, `--text-sm`, 1px `--line` rule under it, a 3px transparent bar at the start): dot, name truncated with an ellipsis (`title` with the full name), and at the end the **operation count** in mono (`--text-xs`, `--ink-muted`, tabular, named "<n> transactions"). The selected row has `aria-current="true"`, `--bg-active`, semibold and a 3px `--ink` bar. The last row, not a button, on `--bg-band`: a dashed-outline dot, "Sans catégorie" in `--ink-muted` and the count of operations with no category (information only, nothing to select).
- **Right pane**, for the selected category, top to bottom: 1. the head: a 20px swatch square, the name as h2 (Space Grotesk `--text-2xl`, wrapping anywhere) and at the end the count "12 transactions" (mono `--text-xs`, `--ink-muted`); 2. section **"Catégorie"**: a name field (44px, up to 50, the current name) and "Enregistrer" (44px); 3. section **"Couleur"**: the `SwatchPicker` of the app, the same 8 swatches, the choice is saved at once with the toast "Couleur modifiée."; 4. section **"Sous-catégorie"** with the counter "3 sur 100 sous-catégories" at the end of its title: a list of rows (44px, 1px `--line` rule): the name (truncated), the operation count in mono, and two text buttons "Renommer" and "Supprimer" (44px high, each named with its subject, "Renommer : Pharmacie"); renaming turns the row into an inline form (field, "Enregistrer", "Annuler") with the focus on the field; a category with none says "aucune sous-catégorie."; under the list, an addition form (field 44px, placeholder "Ajouter une sous-catégorie", button "Ajouter"); at 100 the form is replaced by "Limite de 100 sous-catégories atteinte pour cette catégorie."; 5. a last section, the danger button "Supprimer « <name> »" (`--alert-danger` button style of the charter, name cut at 30 characters), left-aligned.
- **Counters**: the count shown is the number of operations whose category (or subcategory) it is; a category counts the operations of its subcategories too. The count never moves unless a save or a deletion happens (no live count).
- **Names**: 1 to 50 characters, trimmed; unique among the categories of the workspace, and among the subcategories of a category, regardless of case and accents. Errors (`role="alert"`, under the field, `--alert-danger` text and border, `aria-invalid`, `aria-describedby`): "Le nom est obligatoire.", "Le nom dépasse 50 caractères.", "Ce nom existe déjà." The focus goes back to the invalid field.
- **Creation**: the new category appears in the list, is **selected** (the right pane shows it), its name field is not focused (the focus stays on the creation field, ready for the next one), with the toast "Catégorie « X » créée." and the live region.
- **Deletion with confirmation**: a modal `dialog` (the charter dialog, centred, `min(28rem, 100vw - 2rem)`, ink border, `--radius-card`, no shadow) for a category and for a subcategory. Title: "Supprimer la catégorie « X » ?" / "Supprimer la sous-catégorie « X » ?". Body, with the **number of operations**: category: "3 transactions perdront leur catégorie ; ses 2 sous-catégories seront supprimées. Les transactions ne sont pas supprimées." (singular and zero cases: "1 transaction perdra sa catégorie", "Aucune transaction n'est classée ici"); subcategory: "3 transactions perdront leur sous-catégorie et garderont leur catégorie." Footer: "Annuler" (focused, the safe default) and "Supprimer" (danger). **No retyping of the name.** After deletion: the list is redrawn, the selection moves to the next category (or the previous one at the end, or the empty state), the focus goes to the page main region, and the toast says "« X » supprimée." No undo, since the deletion is hard.
- **Empty state** (no category): the centred empty state of the charter inside the left pane (a coin, `--ink-faint`), title "Aucune catégorie" (Space Grotesk `--text-lg` medium), help "Créez-en une pour classer vos transactions. Vous pourrez aussi la créer en saisissant une transaction.", and the creation row stays above it. The right pane shows "Choisissez une catégorie" in `--ink-muted` only when there is a category and none selected (it never happens on a wide screen).
- **Large lists** (40 or more categories): the left pane scrolls inside its own frame, the creation row stays at its top; nothing else changes. At the limit, only the counter and the limit note change.
- **Mobile (up to 760px)**: **one pane at a time**. The list alone first (the frame is not sticky and not height-limited); choosing a category shows its detail alone, with a 44px button "‹ Retour aux catégories" above the head that returns to the list (the browser's back button does too, since the selection is in the address). The right pane's fields stack in one column and the rename and delete buttons of the subcategories wrap under the name. The focus moves to the page main region on each change.
- **Accessibility**: the left list is a `ul` of buttons (not tabs), `aria-current` on the selected one; the right pane is a region labelled by its h2; the two counters are in the accessible names; every state (limit, error, toast) is a text, colour reinforcing it only.

## Payees

Everything below applies to the Payee of an operation. Strings are given in French, then English in brackets where the wording matters. In the interface: "Bénéficiaire" / "Payee"; operations are "Transaction(s)". The design mixes four parts: a single-line "thread" row (payee, then description), a **token filter** with its list unfolded under it (shared with the Category filter), a combobox **selector** in the operation dialog, a "Gérer" group in the workspace menu, and a management page laid out as an **A–Z directory** with an edit sheet. All measures come from existing tokens; no token is added.

### Payee in a row (list and home)

- One line: **"Payee · description"** inside the description button of the row. The payee is semibold (600) in `--ink`; the separator `·` is decorative (`aria-hidden`, `--ink-faint`); the description follows in `--ink-muted`. Same `--text-sm` as the description of the table; the row stays 44px and the grid does not change (`44px | description | category | amount | balance`).
- **Truncation**: one line, ellipsis. The payee takes at most 62% of the cell; the description has the least weight and gives way first (`flex: 1 1 0`), so a long description never pushes the payee out. The full text, "Payee · description", is in `title`. A visually hidden prefix "Bénéficiaire : " (Payee: ) comes before the payee so that a screen reader says what it reads.
- **Payee only** (no description): the payee alone, weight 500, `--ink`, up to the full width: it is the main text of the row. **Description only** (no payee): unchanged, in `--ink`. An operation always has one of the two. An operation with no payee shows nothing more: no dash, no "Sans bénéficiaire", like the category.
- The payee is not a link and not a button of its own: the whole text is the one button that opens the edit dialog. Filtering by payee goes through the filter only.
- **Category mark**: unchanged, in its own column after the description; payee and category never share a cell.
- **Home**: "À pointer" and "Pointées récemment" use the same row, with the account (colour square and name) still at the end of the description cell. Nothing else is added.
- **Mobile (up to 760px)**: the row is the two-line row of the table. The first line is the thread "Payee · description" (one line, ellipsis, never wrapping, so a 100-character name cannot widen the page); the second line is unchanged (category mark, then account or date). The payee never moves to the second line.
- Texts that name an operation (pointing box name "Pointée : <description>") use the description, or the payee when there is none.

### Filters (Payee and Category)

The two filters are **one component**, in the command bar after the direction filter, Category first and Payee after it. It is built for a **multiple choice later**: its value is a list of tokens in the field; in v1 the list holds **one** token at most (the address keeps one value, as the Category filter does today).

- Label (mono, above): "Bénéficiaire" / "Catégorie". Under it a **token field**: a box like the fields of the operation dialog (40px high, `--line-input` border, `--bg-input`, `--radius`, 12rem to 20rem wide, `--text-sm`) holding the chosen value as a **token** (1px `--line-strong` box, `--radius`, `--bg-card`, the name truncated, sans `--text-sm` for a payee as for a category) followed by a 32px "×" button named "Effacer : Bénéficiaire" (Clear: Payee), then an empty text input. The placeholder is the empty state: "Tous les bénéficiaires" (All payees) / "Toutes les catégories", shown only while there is no token. The Category token starts with its dot and reads "Catégorie › Sous-catégorie". "Clear filters" also clears both.
- **Opening**: focusing or typing in the input opens the list. On a wide screen the list is a panel under the field (20rem wide at most, 22rem high, scrolling, `--bg-card`, 1px `--ink` border, `--radius-card`); on mobile it is **in the flow**, right under the field, pushing what follows down, 16rem high at most, with no overlay (the keyboard of iPhone never hides it). The field shows a 2px `--focus-ring` outline while open; Escape or a click outside closes it.
- **Rows** (44px, 1px `--line` rule under each, `--text-sm`): first "Tous les bénéficiaires" / "Toutes les catégories", then "Sans bénéficiaire" / "Sans catégorie" with the number of operations at the end (mono `--text-xs`, `--ink-muted`), then the values sorted by name without accents, each with its count. The chosen row is bold on `--bg-band` with a drawn tick. Category rows keep their dot; **only the chosen category unfolds** its subcategories as indented rows ("Toute la catégorie" is the category row itself), as before.
- **Typing** filters the list: case- and accent-insensitive substring, "starts with" first; the head rows are dropped while a query exists. A list longer than 50 rows shows the first 50 and the note "12 autres : continuez la saisie" (12 more: keep typing); no match says "Aucun résultat."; the Payee filter is **not shown** while the workspace has no payee, unless the address names one (as the Category filter without categories).
- **Semantics**: the input is an ARIA combobox (`role="combobox"`, `aria-expanded`, `aria-controls`, `aria-autocomplete="list"`, `aria-activedescendant`) and the list a `role="listbox"` of `role="option"` rows (`aria-selected`); Down and Up move, Enter chooses, Backspace in the empty input removes the token, Escape closes. A live region says "Filtrer par X" (Filter by X) or "Filtre retiré". The list takes `aria-multiselectable` the day a multiple choice exists.
- A payee filter turns the table into a flat list like any filter, and any change returns to page 1. Choosing a value closes the list and keeps the focus in the field. **Mobile**: both fields sit inside the "Filtres" panel, full width.
- The text search of the command bar looks in the **description and in the payee name** (placeholder "Rechercher un libellé ou un bénéficiaire"); the Payee filter is exact.
- **Category**: its filter takes this style (token and in-flow list instead of the button and popover); its meaning does not change (a category includes its subcategories, one value, the address keeps the same state).

### Payee selector (operation dialog)

A field of the operation dialog, **2nd in the order**: amount, **payee**, description, category, date, account, pointed; full width on a wide sheet. It never takes the first focus (the amount keeps it). Optional by itself: the operation needs **a payee or a description**.

- **Closed, no payee**: label "Bénéficiaire" (mono capital) with, at its end, the link "Gérer les bénéficiaires →" (`--text-xs`, `--ink-muted`, underlined, 44px hit area) to the management page; then the text field of the dialog (44px) whose placeholder reads "Sans bénéficiaire — Rechercher ou créer…" (No payee — Search or create…). **Closed, with a payee**: the field holds the name (ellipsis) and, at its end, a 32px "×" button named "Retirer le bénéficiaire : <name>" that clears it in one click, keeps the focus in the field and says "Sans bénéficiaire" through the live region.
- **Open (wide screen)**: a popover under the field, above it when there is less than 240px below, the same width, 330px high at most, scrolling inside; same surface as the category selector (`--bg-card`, 1px `--ink` border, `--radius-card`). Rows are 40px (48px on mobile), `--text-sm`, with the operation count of each payee at the end (mono `--text-xs`, `--ink-muted`). The highlighted row uses `--bg-active`, the chosen one carries a drawn tick.
- **Without a query**: "Récents" (Recent): the last five payees used in the workspace; then "Tous les bénéficiaires · 300" (with the number of payees), sorted by name without accents. The list never shows more than 50 rows: the rest is announced by "250 autres : continuez la saisie", so **with 1 000 payees** the search does the work.
- **Search**: case- and accent-insensitive substring, "starts with" before "contains", the match drawn with `<mark>` (2px underline in `--ink`).
- **Creation**: while a query exists, the row **"Créer “X”"** (a "+" in a 1px box) is pinned **at the top**, above the matches. It creates the payee at once (no confirmation), **selects** it, closes the panel and says "Bénéficiaire « X » créé." through the live region. Creating is not deferred to saving: cancelling the dialog keeps the payee, only the choice on the operation is dropped. Names are trimmed and their spaces collapsed.
- **Existing match**: when the query equals the name of a payee (case and accents ignored), **no "Créer" row** is offered: the existing row comes first, with the words "Existe déjà" before its count, and a note "Ce bénéficiaire existe déjà : choisissez-le."
- **Errors and limit**: a name longer than 100 characters shows an error row (`role="alert"`, `--alert-danger`) "Le nom dépasse 100 caractères." and no "Créer" row; at 1 000 payees the row is replaced by "Limite de 1 000 bénéficiaires atteinte." **No payee at all**: the note "Aucun bénéficiaire." in `--ink` and "Saisissez un nom pour en créer un." in `--ink-muted`; the field stays usable. **No match**: "Aucun résultat." under the "Créer" row.
- **Footer of the panel**: 44px, `--bg-sunken`, 1px `--line-strong` rule above: the link "Gérer les bénéficiaires →" on the left (a plain link that closes the dialog and opens the management page; what was typed and not saved is lost, like any close) and the counter "15/1000" (mono `--text-xs`, `--ink-muted`) on the right.
- **Description rule**: with neither a payee nor a description, saving is refused with "Indiquez un bénéficiaire ou un libellé." (Enter a payee or a description.), `role="alert"` **under the Description field**, `--alert-danger` text and border, `aria-invalid` and `aria-describedby` on the description; the focus goes to the description, and the message goes away when a payee is chosen. The description is no longer required; its counter `0/200` stays.
- **Keyboard and accessibility**: the field is an ARIA combobox (`role="combobox"`, `aria-expanded`, `aria-controls`, `aria-autocomplete="list"`, `aria-activedescendant`, labelled by its label); the panel is a `role="listbox"` of `role="option"` rows (group headers `role="presentation"`). Down and Up move the highlight (wrapping), Enter chooses (and does not save the dialog), Escape closes the panel and keeps the dialog open, Tab closes the panel and moves on; Ctrl+Enter or Cmd+Enter still saves. While typing, the first row of the list is highlighted (the "Créer" row when nothing matches). A live region announces the number of results, then the choice or the creation.
- **Mobile (up to 760px)**: the panel becomes a **bottom sheet** laid over the dialog, like the category sheet (`--overlay` veil, top corners `--radius-card`, at most 78dvh, above the keyboard through `visualViewport`, bottom safe area kept): title "Bénéficiaire" and a 44px "×" "Fermer", the combobox field (16px so that iPhone does not zoom, focused on opening), the list, the footer. Choosing a row closes the sheet and returns the focus to the field.
- Long names: the chosen name and the rows truncate with an ellipsis; the full name is in `title`.

### Account selector (operation dialog)

The account field of the operation dialog (5th in the order), same family as the category and payee selectors: same classes (`cpick-*`), same surface, rows, highlight and tick, same keyboard and ARIA contract (combobox, listbox of options, Down / Up wrapping, Enter chooses without saving the dialog, Escape closes the panel, Tab closes it and moves on) and the same bottom sheet up to 760px (title "Compte", "×" "Fermer", search field 16px focused on opening).

- **Click and cursor**: the whole field is the target (a click on the dot, the name, the currency or the padding focuses the search and opens the list); `cursor: pointer` on the box and everything in it, a text cursor in the search input while the panel is open, `not-allowed` when disabled. The category and payee fields follow the same rule, their "×" buttons excepted.
- **Always chosen**: no empty value, no "×", no "Sans compte" row; Backspace does nothing. Only the compatible accounts are offered (same currency when editing).
- **Closed**: the field holds the account as a value: the swatch dot (`.dot`, `--swatch-*` through `swatchColor`), the name (ellipsis, full text in `title`) and the currency code (mono `--text-xs`, `--ink-muted`), then the empty search input. Clicking the field opens the panel.
- **Open**: one list, no group headers, no footer. A row is the dot, the name, the currency code (mono `--text-xs`) and, on the chosen account, the drawn tick; the highlight starts on the chosen account.
- **Search**: case- and accent-insensitive substring on the name, "starts with" before "contains", then accounts whose currency code starts with the query ("usd"); the match in the name is drawn with `<mark>`. The first match is highlighted while typing. No match: the note "Aucun compte pour « X »." The live region announces the results, then the choice.

### Workspace menu: the "Gérer" group

In the workspace menu (`WorkspaceSwitcher`), after the list of workspaces, a group **"Gérer"** (Manage): a header row (mono capital, `--text-xs`, `--bg-sunken`, 1px `--line` rule under it, `role="presentation"`), then three link rows, one per line: **"Catégories"**, **"Bénéficiaires"** (Payees) and **"Portefeuilles"** (Workspaces). Each is 44px with the count in mono (`--text-xs`, `--ink-muted`) and a drawn arrow "→" at its end, `--bg-sunken` and bold on hover, part of the arrow-key order of the menu. The group is shown only while a workspace is current; outside a workspace it shows only "Portefeuilles". The header navigation has no cell for the payees page: only the menu and the "Gérer les bénéficiaires →" links lead to it.

### Management page (`/w/<id>/payees`)

An **A–Z directory**: the page keeps the width of the paper, one column, with an edit sheet.

- **Head**: the title "Bénéficiaires" (h1, Space Grotesk `--text-xl`) and the counter "15/1000" (mono `--text-xs`; `--alert-danger` and bold at the limit). Under it a bar of two fields side by side (26rem, then 18rem; stacked on mobile): the **creation form** (name field 44px, placeholder "Nouveau bénéficiaire…", up to 100 characters, and the primary button "Ajouter") and, when there is at least one payee, a **search field** ("Rechercher un bénéficiaire", substring, case and accents ignored, filtering the directory as you type).
- **Directory**: the payees sorted by name without accents, **grouped by initial**. A group is a sticky header (32px, `--bg-sunken`, mono capital letter on the left, the number of payees of the group on the right, 1px `--line` rule under it) then its rows; the letters are A to Z and every other initial is gathered in "Autres" (Other) at the end (its letter on the rail is "#"). 1px `--line-strong` rule above the list. A row is a **button** (48px, `--text-sm`, 1px `--line` rule under it) holding the name (truncated with an ellipsis, full name in `title`), the **operation count** (mono `--text-xs`, `--ink-muted`, named "<n> transactions") and a drawn "›". Hover uses `--bg-active`; keyboard focus adds the 2px focus ring, inset. A payee with no operation shows 0.
- **Rail**: from **40 payees**, a vertical rail of letters sits at the right of the list (2rem wide on a wide screen, 1.75rem on mobile; each letter a mono `--text-xs` button of at least 26px by 32px, `--ink-muted`, `aria-label` "Aller à la lettre B"), sticky under the header and scrolling on its own; a letter scrolls to its group and puts the focus on its first row. Under 40 payees the rail **and its column are not drawn** (the list takes the full width). With a search the rail lists only the letters still present.
- **Edit sheet**: choosing a row opens a modal `dialog` in the form of the charter bottom sheet (`min(34rem, 100vw)`, full width on mobile, `--bg-card`, 1px `--ink` border except at the bottom, top corners `--radius-card`, at most 92dvh). Header: the payee name as title (wrapping anywhere) and the 44px "Fermer" button. Body: the line "12 transactions" (always shown, "0 transaction" included; no link to the list: a payee spans every account, the list is per account), then a field "Renommer" (44px, up to 100 characters, selected on opening). Footer: "Supprimer" (danger, left), "Annuler" and "Enregistrer" (primary). Saving closes the sheet, redraws the list, puts the focus back on the row, and says "Bénéficiaire renommé." (live region and toast). Errors sit under the field (`role="alert"`, `--alert-danger` text and border, `aria-invalid`, `aria-describedby`; the sheet stays open and the focus returns to the field): "Le nom est obligatoire.", "Le nom dépasse 100 caractères.", "Ce bénéficiaire existe déjà."
- **Names**: 1 to 100 characters, trimmed, spaces collapsed; unique in the workspace regardless of case and accents.
- **Creation**: the payee joins the directory (the search is cleared), the focus stays on the creation field, ready for the next one; live region "Bénéficiaire « X » créé."; the errors are the ones above.
- **Deletion with confirmation**: from the sheet, "Supprimer" opens the charter confirmation dialog (centred, `min(30rem, 100vw - 1rem)`, ink border, `--radius-card`, no shadow, title wrapping anywhere). Title: "Supprimer « X » ?" (Delete “X”?). Body, with the numbers: "3 transactions n'auront plus de bénéficiaire." and, **only when some of them have no description**, the second sentence "Celles sans libellé garderont « X » comme libellé."; singular: "1 transaction n'aura plus de bénéficiaire." and "Celle sans libellé gardera « X » comme libellé."; a payee with no operation: "Ce bénéficiaire n'a aucune transaction." Footer: "Annuler" (focused, the safe default) and "Supprimer" (danger). No retyping of the name. After deletion the sheet closes, the list is redrawn, the focus goes to the page main region and the toast says "« X » supprimé."; a payee filter on it is dropped. No undo, since the deletion is hard.
- **Empty state** (no payee): the centred empty state of the charter (a coin, `--ink-faint`), title "Aucun bénéficiaire." (Space Grotesk `--text-lg` medium), help "Ils apparaissent ici dès que vous en créez, ici ou depuis une transaction."; the creation form stays above, the search is not shown.
- **Limit reached** (1 000): the creation form is replaced by the note "Limite de 1 000 bénéficiaires atteinte : supprimez-en un pour en créer." (`role="status"`, 1px `--line-strong` box, `--radius`) and the counter turns `--alert-danger`; the directory and the rail are unchanged. The directory draws all its rows (no "show more").
- **Search without result**: "Aucun bénéficiaire ne correspond." in `--ink-muted` under the bar; the bar stays.
- **Mobile (up to 760px), 390px**: side padding `--space-3`; the bar fields stack at full width; the directory takes the width minus the 1.75rem rail when there is one; a long name (100 characters, with or without spaces) truncates with an ellipsis in a row and wraps anywhere in the sheet and in the confirmation title; the sheet footer keeps the bottom safe area; nothing scrolls horizontally. Fields are 16px so that iPhone does not zoom.
- **Accessibility**: each letter group is a `section` labelled by its letter, rows are real buttons, the sheet and the confirmation are modal `dialog`s that return the focus to their opener; every state (limit, error, toast) is a text, colour reinforcing it only.

## Light and dark

Both themes ship in `design/tokens.css`. Every new token gets both values. Contrast is WCAG AA: 4.5:1 for text, 3:1 for large text and interface parts (field borders, focus ring, icons). Check any new colour pair in both themes.

## Name and logo

The logotype is `troisfrancs`, lowercase, one word, in Space Grotesk semibold. In sentences the name is "Trois Francs". The logo (three discs over a total line in a rounded square, `design/logo.svg`) is provisional. Inline it with token colours (`--accent`, `--accent-ink`); only the favicon files carry literal colours, because a standalone SVG cannot read the page's variables.

## Where to apply it

- App: `app/src/web/app.css` imports the tokens and maps them in `@theme` (colour, font and radius utilities such as `bg-paper`, `text-ink-muted`, `rounded-card`). Use the utilities or the small component classes (`.input`, `.btn`, `.alert`, `.label`) defined there. The app builds from `app/` alone, so it holds a copy of `design/` in `app/src/web/design/`: edit `design/`, then run `sh scripts/sync-design.sh`.
- Documentation: `documentation/src/styles/theme.css` only maps the tokens onto Starlight's `--sl-*` variables. No other component override than the title (logo and logotype).
- Header: cells separated by rules (logo, navigation, workspace selector, user), a 3px strip in the current workspace's swatch along its top, current item underlined in the accent. Sign-in card: `--bg-card`, ink border, 6px radius.

## Forbidden

- A colour literal (`#rrggbb`, `rgb()`, `hsl()`...) outside `design/tokens.css`. CI runs `scripts/check-hardcoded-colors.py` on `app/src` and `documentation/src`.
- Shadows, gradients, pill shapes.
- External fonts, CDN stylesheets or scripts.
- Informative text in `--ink-faint`; colour as the only carrier of meaning.
- Editing `app/src/web/design/` by hand.
