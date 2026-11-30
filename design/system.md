# Ignit — Design System (synced)

Synced read-only from the project's two design sources. Values below exist only in these files; nothing is invented.

Sources: `web/src/app/styles/global.css`, `web/src/features/book/reader/reader-tokens.css`, and — for the selectable `noche-azul` palette — `design/ignit-inmersiva/04-lampara-brutalista.html`.

## Colors — Papel / light theme (`:root`, `web/src/app/styles/global.css`)

| Token | Value | Usage |
| --- | --- | --- |
| `--background` | `#f4efe4` | Page background (warm paper) |
| `--foreground` | `#23201a` | Primary ink text |
| `--card` | `#fbf8f0` | Card surfaces |
| `--card-foreground` | `#23201a` | Card text |
| `--popover` | `#fbf8f0` | Popover surface |
| `--popover-foreground` | `#23201a` | Popover text |
| `--primary` | `#23201a` | Primary buttons / emphasis |
| `--primary-foreground` | `#f4efe4` | Text on primary |
| `--secondary` | `#ece5d4` | Secondary surfaces |
| `--secondary-foreground` | `#23201a` | Text on secondary |
| `--muted` | `#ebe4d2` | Muted surfaces |
| `--muted-foreground` | `#6f6657` | Muted text |
| `--accent` | `#e9e1cd` | Accent surfaces |
| `--accent-foreground` | `#23201a` | Text on accent |
| `--destructive` | `#a6362f` | Danger |
| `--border` | `#ddd2bc` | Hairline borders |
| `--input` | `#ddd2bc` | Input borders |
| `--ring` | `#2f5aa8` | Focus ring (ink blue) |
| `--aka` | `#2f5aa8` | Brand ink blue (hanko, selection, scrollbar hover) |
| `--aka-deep` | `#224485` | Deep brand blue |
| `--aka-foreground` | `#f8fafc` | Text/ink on `--aka` surfaces |
| `--ink-soft` | `#57503f` | Soft ink |
| `--radius` | `0.375rem` | Base radius |

## Colors — Tinta / dark theme (`.dark`, `web/src/app/styles/global.css`)

| Token | Value | Usage |
| --- | --- | --- |
| `--background` | `#14110d` | Dark page background (warm near-black) |
| `--foreground` | `#eae3d3` | Light warm text on dark |
| `--card` | `#1c1812` | Dark card surface |
| `--card-foreground` | `#eae3d3` | Card text |
| `--popover` | `#1c1812` | Popover surface |
| `--popover-foreground` | `#eae3d3` | Popover text |
| `--primary` | `#eae3d3` | Primary (inverted ink) |
| `--primary-foreground` | `#14110d` | Text on primary |
| `--secondary` | `#241f17` | Secondary surfaces |
| `--secondary-foreground` | `#eae3d3` | Text on secondary |
| `--muted` | `#231e16` | Muted surfaces |
| `--muted-foreground` | `#a29681` | Muted text |
| `--accent` | `#2a241a` | Accent surfaces |
| `--accent-foreground` | `#eae3d3` | Text on accent |
| `--destructive` | `#d95448` | Danger |
| `--border` | `#322b20` | Hairline borders |
| `--input` | `#322b20` | Input borders |
| `--ring` | `#9fc0ee` | Focus ring |
| `--aka` | `#5f86c9` | Brand blue on dark |
| `--aka-deep` | `#43649e` | Deep brand blue |
| `--aka-foreground` | `#04050a` | Text/ink on `--aka` surfaces |
| `--ink-soft` | `#b3a78e` | Soft ink on dark |

## Colors — `noche-azul` palette (`html[data-palette="noche-azul"]`, `web/src/app/styles/global.css`)

Second selectable palette, always dark blue monochrome: it declares its own surfaces and overrides `.dark` so OS light mode never leaks warm paper into it. Values taken verbatim from `design/ignit-inmersiva/04-lampara-brutalista.html`.

| Token | Value | Usage |
| --- | --- | --- |
| `--background` | `#04050a` | Artboard `--negro` |
| `--foreground` | `#e6edf7` | Artboard `--fg` |
| `--card` | `#060810` | Artboard `--panel` |
| `--card-foreground` | `#e6edf7` | Card text |
| `--popover` | `#080c17` | Artboard `--panel-2` |
| `--popover-foreground` | `#e6edf7` | Popover text |
| `--primary` | `#e6edf7` | Primary (light ink) |
| `--primary-foreground` | `#04050a` | Text on primary |
| `--secondary` | `#080c17` | Secondary surfaces |
| `--secondary-foreground` | `#e6edf7` | Text on secondary |
| `--muted` | `#0b1020` | Muted surfaces (blue-black step) |
| `--muted-foreground` | `#8296b8` | Artboard `--faint` |
| `--accent` | `#10172b` | Accent surfaces |
| `--accent-foreground` | `#e6edf7` | Text on accent |
| `--destructive` | `#d96b73` | Danger (blue-compatible red) |
| `--border` | `#232941` | Artboard `--border` |
| `--input` | `#344064` | Artboard `--border-strong` |
| `--ring` | `#9fc0ee` | Artboard `--azul-claro` (focus) |
| `--aka` | `#5f86c9` | Artboard `--azul` (brand blue) |
| `--aka-deep` | `#43649e` | Deep brand blue |
| `--aka-foreground` | `#04050a` | Ink on `--aka` |
| `--ink-soft` | `#b9c6dd` | Artboard `--body` (soft ink) |

Grain veil: `html[data-palette="noche-azul"] body::after` drops noise opacity to `0.5` (from `0.6` under `.dark`).

## Colors — reader Papel scene (`body.vigilia-body`, `web/src/features/book/reader/reader-tokens.css`)

Accessible light Papel mode with ink-blue accent:

| Token | Value | Usage |
| --- | --- | --- |
| `--w-bg` | `#f4efe4` | Reader scene background |
| `--w-bar` | `rgba(244,239,228,.94)` | Top/bottom bar glass |
| `--w-panel` | `rgba(251,248,240,.97)` | Reader panel glass |
| `--w-foreground` | `#1e1b16` | Reader emphasis text |
| `--w-body` | `#2c2720` | Reader body text |
| `--w-faint` | `#5e5547` | Faint reader text |
| `--w-ghost` | `#786e5e` | Ghost reader text |
| `--w-border` | `#d8ccb4` | Reader hairline borders |
| `--w-border-hover` | `#8b7f6c` | Strong hover border |
| `--w-border-muted-hover` | `#2f5aa8` | Accent hover border |
| `--aka` | `#2f5aa8` | Reader accent (ink blue) |
| `--aka-deep` | `#224485` | Deep ink blue |
| `--bronce` | `#224485` | Secondary accent (quotes, code, calm callouts) |
| `--niebla` | `#5b697d` | Mist blue-grey accent |
| `--w-dust` | `#2f5aa8` | Drifting dust motes |
| `--w-dialogue-bg` | `rgba(47,90,168,.06)` | Dialogue block background |
| `--w-code-bg` | `#ece5d4` | Code block background |
| `--w-saved` | `#2b6a4b` | Saved state |
| `--w-del` / `--w-warn` | `#b43a35` | Destructive / warning |
| `--glow-espera` | `rgba(47,90,168,.07)` | Ambient lamp glow (mood-driven) |

## Colors — reader `noche-azul` scene (`html[data-palette="noche-azul"] body.vigilia-body`, `web/src/features/book/reader/reader-tokens.css`)

| Token | Value | Usage |
| --- | --- | --- |
| `--w-bg` | `#060913` | Reader scene background |
| `--w-bar` | `rgba(6,9,19,.94)` | Reader top/bottom bar glass |
| `--w-panel` | `rgba(6,8,16,.96)` | Reader panel glass |
| `--w-border` | `#232941` | Reader hairline borders |
| `--w-border-hover` | `#344064` | Strong hover border |
| `--w-foreground` | `#e6edf7` | Reader emphasis text |
| `--w-body` | `#b9c6dd` | Reader body text |
| `--w-faint` | `#8296b8` | Faint reader text |
| `--w-ghost` | `#67779a` | Ghost reader text |
| `--w-wire-1` | `#5f86c9` | Progress wire start |
| `--w-wire-2` | `#9fc0ee` | Progress wire end |
| `--aka` | `#5f86c9` | Reader accent |
| `--aka-deep` | `#43649e` | Deep blue accent |
| `--bronce` | `#9fc0ee` | Secondary luminous blue highlight |
| `--w-dust` | `#9fc0ee` | Drifting dust motes |
| `--w-saved` | `#8fd0b4` | Saved state |
| `--w-del` / `--w-warn` | `#d96b73` | Destructive / warning |
| `--glow-espera` | `rgba(95,134,201,.15)` | Ambient lamp glow (mood-driven via `[data-mood]`) |

## Colors — reader AAA high-contrast overrides (`[data-contrast="aaa"]`, `web/src/features/book/reader/reader-tokens.css`)

- **Papel AAA**: `--w-bg #fcfaf4`, `--w-foreground #0a0907`, `--w-body #14120e`, `--w-faint #3f3a31`, `--w-border #9b907c`, `--aka #1d4285`, `--aka-foreground #ffffff`.
- **Noche azul AAA**: `--w-bg #020307`, `--w-foreground #ffffff`, `--w-body #eef3fb`, `--w-faint #c6d4ec`, `--w-border #4d5c86`, `--aka #9fc0ee`, `--aka-foreground #020307`, `--bronce #ffd479`.

## Typography (`web/src/app/styles/global.css`, `web/src/features/book/reader/reader-tokens.css`)

| Token | Value | Usage |
| --- | --- | --- |
| `--font-zen` → `--font-sans` | Zen Kaku Gothic New stack (`system-ui, sans-serif` in artboards) | UI, navigation, buttons |
| `--font-shippori` → `--font-mincho` | Shippori Mincho stack (`Georgia, 'Times New Roman', serif` in artboards) | Editorial headings, reader passages, quotes |
| `--font-geist-mono` → `--font-mono` | Geist Mono stack (`ui-monospace, 'SF Mono', monospace` in artboards) | Metadata, progress, ratios, code |
| `font-feature-settings` | `"palt" 1` on body | Proportional metrics |

## Spacing, radius, motion (`web/src/app/styles/global.css`, `web/src/features/book/reader/reader-tokens.css`)

| Token / Rule | Value |
| --- | --- |
| `--radius` | `0.375rem` (`sm` `-4px`, `md` `-2px`, `lg` `+0`, `xl` `+4px`) |
| `.reveal` | `0.7s cubic-bezier(0.21,0.47,0.32,0.98)`, fade + 20px rise |
| `.breathe` | `9s ease-in-out infinite` ambient glow breathing |
| `.drift` | `22–29s linear infinite` dust motes |
| `prefers-reduced-motion` | All animation and transition durations zeroed globally |

## Component rules (found in sources)

- **Hanko seal** (`.hanko`): inline-flex square in `--aka` with `--aka-foreground` text and `inset 0 1px 0 0 rgb(0 0 0 / 0.15)` shadow; seals and stamps.
- **Toggle / segmented control** (`.tema-toggle` / `PaletteToggle.astro`): 1px `--border` frame on `--card`, mono uppercase `10px` with wide tracking; active option is `--aka` background with `--aka-foreground` text.
- **Noise grain veil**: fixed full-screen SVG `feTurbulence` overlay (`opacity: 0.045` base, `0.6` dark, `0.5` `noche-azul`).
- **Focus**: `:focus-visible` `2px solid var(--aka)`, `3px` offset; `--ring`-based outline globally.
- **Selection**: `--aka` background with `--aka-foreground` text.
- **Scrollbar**: transparent track, `color-mix` muted thumb, `999px` radius, `3px` background border; `--aka` on hover.
- **Active chips**: ink-on-ink swap (`--foreground` bg, `--background` text), `--aka` on hover.
- **View transitions**: `navigation: auto` cross-document.
- **Ambient scene** (reader): fixed radial `--glow` breathing at top, elliptical vignette, drifting dust motes.
