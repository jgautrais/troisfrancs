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
- Section numbers `01`, `02`... in mono, in the accent colour, in a box with a rule on its right.
- Fonts are self-hosted woff2 (`design/fonts/`, licences in `design/OFL.txt`). No external font service, no CDN.

## Amounts

- Tabular figures (`font-variant-numeric: tabular-nums`), right-aligned in columns.
- Real minus sign `−` (U+2212), never a hyphen. French format: `1 234,56 €`, with a narrow no-break space (U+202F) between thousands.
- Spending: plain ink (`--amount-neg` equals `--ink`). Income: muted green (`--amount-pos`). Red (`--amount-over`, `--alert-danger`) only for an overrun or an alert.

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
