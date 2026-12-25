# Dictation Admin — Design System (MASTER)

Source of truth for the look and behaviour of the **administration area** (`apps/web/src/admin`,
routes under `/admin`). The learner app keeps its own style and is out of scope.

- Visual reference: [`preview.html`](./preview.html). Open it in a browser. It loads Google Fonts
  for the preview only; the app self-hosts the fonts.
- Page overrides: `pages/<page>.md`. When a page file exists, its rules win over this file.
- Generated with the `ui-ux-pro-max` skill (v2.15.0), then adjusted by TECHVIFY and the project
  owner (2026-12-20). The adjustments are listed under **Decisions**.
- Required by the constitution, section "Administration UI".

## 1. Direction

| Item | Value |
|---|---|
| Pattern | App Shell: sidebar + topbar + page header + (KPI strip) + filter toolbar + data table / form + dialog |
| Style | Minimalism & Swiss Style: clean, grid-based, high contrast, functional |
| Density | 8/10 (dense dashboard; spacing scale 4–32px) |
| Motion | 2/10 (subtle: 150–250ms hover/colour transitions; no scroll animation) |
| Theme | Light by default; dark mode as a user choice, remembered on the device |
| Language | Vietnamese UI text (unchanged wording from the specs' `ui-text.md`) |

## 2. Colour

### 2.1 Brand palette — WGSN × Coloro S/S 27 key colours

WGSN and Coloro publish **Coloro codes only**. The hex values are **approximations** converted with
`tools/coloro.py` (Coloro hue → LCh angle `(H-1)×2.25+10°`, L = lightness, C = chroma×2,
gamut-clipped). Check them against the official Coloro library before any print or brand use.

| Token | Name | Coloro | Light | Dark | Role |
|---|---|---|---|---|---|
| `--luminous-blue` | Luminous Blue (Colour of the Year 2027) | 125-28-38 | `#023E8F` | `#8DB4F5` | **Primary**: main buttons, links, active menu item, info |
| `--energy-orange` | Energy Orange | 018-57-34 | `#DF6430` | `#F49A6E` | **Accent**: logo dot, active-menu bar, KPI accents, charts |
| `--pop-pink` | Pop Pink | 151-73-22 | `#F695C6` | `#F7A8D0` | Moderator role, categories, charts |
| `--meadow` | Meadowland Green | 050-61-19 | `#869B58` | `#AFC283` | Categories / topics, charts — **never "success"** |
| `--clay` | Clay (light terracotta) | 014-60-13 | `#BC8375` | `#D8A99E` | Learner role, warm neutral background tint |

Brand colours are **decorative**. They never carry a status meaning.

### 2.2 Brand tints (badge / chip / avatar backgrounds)

Orange, pink, meadow and clay are too light for text on white (2.1–3.5:1). Text on them always
uses the `-ink` token on the `-soft` background:

| Pair | Light (bg / text) | Contrast | Dark (bg / text) |
|---|---|---|---|
| Blue | `#E6EEFA` / `#023E8F` | 8.6:1 | `#1C2D4F` / `#8DB4F5` |
| Orange | `#FDEEE6` / `#A8441A` | 5.3:1 | `#3A2418` / `#F49A6E` |
| Pink | `#FDECF5` / `#9E2A66` | 6.2:1 | `#3A1C2E` / `#F7A8D0` |
| Meadow | `#EEF3E4` / `#4F6127` | 6.1:1 | `#262F1A` / `#AFC283` |
| Clay | `#F6ECE8` / `#8A5246` | 5.4:1 | `#33231F` / `#D8A99E` |

### 2.3 Status colours (semantic, unchanged meaning)

| Status | Light text / bg | Dark text / bg | Icon |
|---|---|---|---|
| Success | `#166534` / `#E7F6EC` | `#4ADE80` / `#14321F` | check |
| Error / danger | `#B91C1C` / `#FDECEC` | `#F87171` / `#3B1A1A` | x / alert |
| Warning / pending | `#B45309` / `#FDF3E4` | `#FBBF24` / `#3A2C10` | clock / alert |
| Info | primary / primary-soft | primary / primary-soft | info |

**Rule (`color-not-only`)**: a status is always shown with **icon + text**, never by colour alone.

### 2.4 Neutrals

| Token | Light | Dark |
|---|---|---|
| `--bg` (page) | `#FAF8F6` (clay-tinted) | `#0E1628` |
| `--panel` (cards, sidebar, topbar) | `#FFFFFF` | `#172238` |
| `--text` | `#141A26` | `#F8FAFC` |
| `--muted` (secondary text, 5.6:1) | `#5B6475` | `#94A3B8` |
| `--line` (borders) | `#E4DFDB` | `#2C3A55` |
| `--hover` | `#F3EFEC` | `#1F2C46` |
| `--focus` (focus ring) | `#2563EB` | `#93C5FD` |

## 3. Typography

| Use | Font | Weights | Notes |
|---|---|---|---|
| Headings, brand, KPI values | **Be Vietnam Pro** | 500, 600, 700 | Strong Vietnamese diacritics |
| Body, forms, tables | **Inter** (variable) | 400–600 | |
| Numbers, times, timeline, codes | **Fira Code** | 400, 500 | Tabular data and `mm:ss.mmm` times |

- Self-hosted with `@fontsource` packages (OFL-1.1), Latin + Vietnamese subsets, imported only in
  the admin chunk. **No Google Fonts CDN** in the app (constitution Principle I: no third-party
  calls that expose users).
- Sizes: base 14px in tables and dense views, 16px in forms; h1 22px, h2 17px; never below 12px.
- Line height 1.5.

## 4. Layout

```
┌──────────────┬──────────────────────────────────────────┐
│ Logo · Quản trị│ [≡] Quản trị / <Trang>      [☾]  email │  topbar 56px, sticky
│ ──────────── ├──────────────────────────────────────────┤
│ QUẢN LÝ      │  H1 + mô tả ngắn              [Actions]  │  page header
│ Người dùng   │  KPI strip (optional, 2–4 cards)          │
│ Thư viện     │  ┌ toolbar: search · filters · bulk bar ┐ │
│ Đề xuất      │  ├ data table / form card ──────────────┤ │
│ Chủ đề       │  └ pager ───────────────────────────────┘ │
│ Báo lỗi (n)  │                                          │
│ ──────────── │                                          │
│ Đăng xuất    │                                          │
└──────────────┴──────────────────────────────────────────┘
```

- Sidebar 248px; can collapse to 64px (icons only, each link keeps its accessible name and a
  tooltip `title`). At ≤ 768px it is collapsed by default.
- Content uses the full width next to the sidebar (no max width; changed 2026-12-25, fast 20261225-114838), padding 24px (16px on mobile). Form fields keep their own max widths so lines stay readable.
- Active menu item: blue soft background, blue text, 3px orange bar on the left, `aria-current="page"`.
- Report count badge on "Báo lỗi bài học" keeps its screen-reader text.
- Login page: centred card on the `--bg` background, brand logo above the form.
- Lesson editor: keeps the shell; the timeline editor itself is not restyled (it is shared with
  learners).

## 5. Components

| Component | Rules |
|---|---|
| Button | Primary (blue), secondary/outline, ghost, danger (red). Min height 36px (40px in forms). Icon-only buttons need `aria-label`. Disabled = 60% opacity + `not-allowed`. |
| Input / select | Visible `<label>` (never placeholder-only); helper text under the field; error text under the field in red with icon. |
| Select | `appearance: none`; panel background, line border, 8px radius, 36px height; own chevron (Lucide chevron-down in `--color-muted`, from `--select-chevron`: a data URL cannot read CSS variables, so the light and dark chevrons are the only raw colour values); hover border `--color-muted`; focus ring + primary border; disabled 60%. Multi-line selects have no chevron. |
| Action menu | For a table row with more than two actions: the row keeps at most its main action (e.g. "Duyệt" on a pending account) and one "Thao tác" button (`ui/ActionMenu`). The menu is a disclosure: `aria-expanded`, the actions stay buttons with their own names; opening focuses the first action, ↑/↓/Home/End move, Esc closes and returns focus, a click outside or scrolling closes. Destructive actions use red text + their icon. The panel is `position: fixed` so the table's scroll area cannot clip it. |
| Card | `--panel` background, 1px `--line` border, 8px radius, no heavy shadow. |
| KPI card | Label (muted), value (Be Vietnam Pro 24px), delta; 3px top border in a brand colour. |
| Toolbar | Search with icon, filters, and a bulk-action bar that appears when rows are selected. |
| Table | Semantic `<table>` with `<thead>`; header row muted 12px on `--bg`; row hover; selected row blue soft; numbers in Fira Code and right-aligned; horizontal scroll wrapper on small screens. |
| Badge | Pill. Status badge = semantic colour + icon + text. Brand badge = `-soft` bg + `-ink` text. Roles: admin = blue, moderator = pink, learner = clay. |
| Dialog | Native `<dialog>`; title, close button with `aria-label`, body, footer actions right-aligned (cancel then confirm). Focus goes into the dialog; Esc closes. |
| Alert | `alert-error` / `alert-success` / `alert-info` / `alert-warning` with icon + text, `role="alert"` or `role="status"`. `alert-warning` (approved by the owner 2026-12-23, spec 006) uses the §2.3 "Warning / pending" colours — light `#B45309` text on `#FDF3E4`, dark `#FBBF24` on `#3A2C10` — and the alert icon; use it for a temporary problem that does not stop the work (for example the YouTube cool-down). |
| Empty / loading | Muted text in a card; loading uses skeleton or "Đang tải…" text with `aria-busy`. |
| Icons | Inline SVG, Lucide paths, 18px, stroke 2, `aria-hidden="true"`. **No emoji as icons.** |

## 6. Accessibility and interaction (must pass)

- Text contrast ≥ 4.5:1 in light **and** dark; UI graphics ≥ 3:1.
- Visible focus ring everywhere (`:focus-visible`, 3px `--focus`).
- Every page has one `<h1>`; landmarks: `aside` (sidebar navigation), `header`, `main`.
- Keyboard: everything reachable with Tab; dialogs trap focus and close with Esc.
- `prefers-reduced-motion: reduce` turns transitions off.
- Responsive check at 375 / 768 / 1024 / 1440px; no horizontal page scroll (tables scroll inside).
- Existing accessible names, `data-testid` values and Vietnamese texts stay unchanged unless a spec
  changes them (tests depend on them).

## 7. Implementation rules

- Tokens live in one admin theme stylesheet, scoped to the admin root element, and also set the
  global tokens (`--color-primary`, …) inside the admin area so shared classes (`.btn`, `.input`,
  `.alert-*`) follow the theme.
- Components use tokens, never raw hex values.
- No CSS framework or UI kit is added for this (constitution Principle V); plain CSS Modules.
- Shared admin primitives live in `apps/web/src/admin/ui/`; page-specific styles in
  `<Page>.module.css` next to the page.

## Decisions

| Decision | Chosen | Rejected and why |
|---|---|---|
| Palette | WGSN × Coloro S/S 27 (owner's choice) | Skill default "dark slate + green": too close to the success colour, and the app is light-first |
| Theme default | Light | Dark default (skill): the learner app is light; admins switch between both |
| Fonts | Be Vietnam Pro + Inter + Fira Code, self-hosted | Fira Sans only (skill); Google Fonts CDN (sends admin IPs to Google) |
| Implementation | CSS Modules + tokens | shadcn/ui + Tailwind: a new build tool and global reset for 6 pages; can be revisited later |
