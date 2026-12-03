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
- Errors, in words, under the field with `role="alert"` and a `--alert-danger` border, never colour alone: a digit that would pass the bound (10^12 minor units) is refused and says so; a paste with too many decimals for the currency, or that is not a number, is refused and says so (for JPY: the currency has no decimals); an empty field says the amount is required. The message goes away on the next valid key. The refused key leaves the amount as it was.
- Touch: every control is at least 44px by 44px (the sign and reset buttons span the box height).

## Accent

Ultramarine (`--accent`) marks three things only: main actions (the primary button), the current navigation item, and section numbers. Nothing else is accent-coloured (secondary buttons and links are ink). In the documentation, links in running text keep the accent so they stay recognisable.

The user's palette is eight named swatches, in this order: `--swatch-blue`, `--swatch-teal`, `--swatch-ochre`, `--swatch-plum`, `--swatch-violet`, `--swatch-olive`, `--swatch-brick`, `--swatch-slate`. Workspaces use them first, categories later. Only the swatch key is stored, never a hex value. Each has a value per theme and keeps at least 3:1 against `--bg-paper` and `--bg-card`.

- The dot (pastille) is a square with `--radius` corners (never a circle), decorative, next to the name and never alone: the name always carries the meaning too.
- A 3px strip in the swatch colour runs along the top of the header.
- Surfaces are never tinted: no coloured background, card or band.

## Operations

Everything below applies to the operations of an account: the table on the account page and the two lists on the home page. All measures come from tokens; amounts follow the rules of "Amounts". Interface strings are given in French, then English in brackets where the wording matters; the app always shows them in the language of the app. In the interface an operation is always called "Transaction(s)" (French and English), never "Opération"; "operation" is the word of the code and of this file only.

### Dates

- Entry: the browser's native date field (`type="date"`), so the picker and the order of day, month and year follow the browser. Its value is an ISO day (`2026-12-01`), read and written as a calendar day, never shifted by a time zone.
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

### Keyboard shortcuts

- `j` / `k` or the down / up arrows move the focus from row to row; rows are focusable by script (`tabindex="-1"`), the row's own controls (pointing box, description button) stay in the normal tab order. Space or `x` toggles the pointing of the focused row; Enter opens its edit dialog; Delete or Backspace deletes it (toast with "Annuler"). `n` opens the new-operation dialog; `/` focuses the search field.
- They are ignored while typing in a field, with Ctrl, Cmd or Alt held, and while a dialog is open. Inside the dialog, Ctrl+Enter or Cmd+Enter saves and Escape closes.
- A mono hint line under the command bar lists them ("Raccourcis : j k déplacer · espace pointer · entrée modifier · n ajouter · / chercher"); it is `aria-hidden`, hidden on touch widths, and the "Ajouter" button carries a `kbd` "n" (mono `--text-xs`, 1px border in the text colour, `--radius`).
- Clicking a row outside its controls opens the edit dialog.

### Operation dialog (bottom sheet)

A modal `dialog`, a sheet fixed to the bottom of the screen at every width, for creation and edit.

- Surface: `--bg-card`, 1px `--ink` border except at the bottom, top corners `--radius-card`, no shadow. Width `min(34rem, 100vw)`, centred on a wide screen, full width on mobile; maximum height 92dvh; the body scrolls, the header and the footer stay in view. The backdrop is `--overlay`; a click on it closes the dialog.
- Header: the title (Space Grotesk `--text-xl`: new or edit) and a 44px close button "Fermer" at the end, with a 1px `--line` rule under it. Footer: a 1px `--line` rule above, "Supprimer" (danger button, only when editing) on the left, then "Annuler" and "Enregistrer" (primary) on the right; it keeps the bottom safe area on phones.
- **Field order**: 1. amount, 2. description, 3. date, 4. account, 5. pointed. Two columns on a wide sheet: amount, description and the pointed box take the full width, date and account share a row; one column on mobile.
- Amount: the amount field of the charter ("Entry"), first and focused when opening a new operation (when editing, focus lands on the amount as well). **The sign starts negative** on a new operation (most operations are expenses) and shows "Négatif" in the sign tag; editing starts from the stored sign. Zero is refused: "Le montant est obligatoire et ne peut pas être zéro." The currency is the one of the chosen account and follows it.
- Description: text field, up to 200 characters, with a live counter `0/200` at the end of the field (`--ink-muted`, `--alert-danger` past the limit; it is never the only sign, the error text says it too).
- Date: native date field, today by default. Account: a select; the account of the current page by default, the first one on the home page; when editing, only accounts in the same currency are offered, with the hint "Seuls les comptes de même monnaie sont proposés."
- Pointed: a checkbox with its label "Pointée", unchecked by default, 44px high including the label.
- Errors: under their field, `role="alert"`, `--alert-danger` text and border, `aria-invalid` and `aria-describedby` on the input. Saving with an error keeps the sheet open and moves the focus to the first invalid field (in field order).
- Closing returns the focus to the element that opened the dialog (the row's description button, or the "Ajouter" button).
- After a save, the sheet closes, the list is redrawn and the saved row flashes (`--bg-active` fading to nothing over 1.6s) and a toast without action says "Transaction enregistrée."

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
- **Transition when pointing**: 1. the box turns busy (dashed border, a slow pulse, `aria-busy="true"`) while the change is saved, and the live region says "Pointage en cours…"; 2. once saved, the row **stays in its section for 1.2 seconds**, on `--bg-note`, with the annotation "→ Passe dans « Pointées récemment »" (or "→ Repasse dans « À pointer »" when un-pointing) in mono `--text-xs`, `role="status"`; 3. then it moves to the other section and flashes (`--bg-active` fading to nothing over 1.6s). Pointing another row during the 1.2 seconds ends the wait of the first at once. Under `prefers-reduced-motion` the pulse, the flash and the fade are dropped; the 1.2 seconds of annotation stay, because they carry information.
- **Leaving the page**: a not-pointed operation older than 7 days belongs to "À pointer" but not to "Pointées récemment" once pointed. When it is pointed from the home page it therefore goes to neither list: after the 1.2 seconds it simply disappears and the "Pointée" toast says why. The annotation of the first step reads "→ Sort de cette page" in that case. The same operation pointed from the account page needs none of this.

### Pointing box

- A native `input type="checkbox"` restyled with `appearance: none`: 22px square, 1.5px `--line-input` border (3:1 against `--bg-input`, `--bg-paper` and `--bg-band` in both themes), `--radius`, `--bg-input` fill. Checked: `--ink` fill and border, with a tick drawn in `--bg-paper`.
- The hit area is 44px by 44px (the 44px first cell of the row; a pseudo-element extends it by 11px on each side wherever the cell is smaller). It is never smaller than that, on any pointer.
- Accessible name: "Pointée : <description>" ("Cleared: <description>"); the state is the native `checked`; `aria-busy="true"` while saving. A change is announced through a polite live region: "Pointage en cours…", then "Pointée : <description>" or "Non pointée : <description>". The control keeps the focus when the row moves between sections.
- Focus: the focus ring of the charter. Colour is never alone: the tick, the dashed border and the text of the announcement all carry the state.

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
