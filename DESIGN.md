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

Also `--bg-card` (cards, sign-in card), `--bg-input`, `--bg-code`, `--bg-note`.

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
