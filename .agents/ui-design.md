# UI Design System & Style Guide

## 1. Layout & Navigation
- **Shell**: Persistent left sidebar (`w-64`, `bg-brand-900`, `text-white`) + main content area (`flex-1 min-w-0`, `bg-slate-100`).
- **Top Header**: White bar (`bg-white border-b px-6 py-4`) with page title and subtitle.
- **Content Area**: `p-6` padding around route views.
- **Navigation**: `NavLink` items in sidebar; active state uses `bg-white/15 text-white`, inactive uses `text-blue-100 hover:bg-white/10`.

## 2. Color Palette (Tailwind `brand` & Slate)
- **Brand Primary**:
  - `brand-50`: `#f2f7ff`
  - `brand-100`: `#e1ecff`
  - `brand-500`: `#2f6fed`
  - `brand-600`: `#1f5bd6`
  - `brand-700`: `#1847a8`
  - `brand-900`: `#102a5c` (sidebar background)
- **Neutrals**: `slate-100` (page background), `white` (cards & header), `slate-900` (primary text), `slate-500` (secondary text).

## 3. Typography & Assets
- **Intranet-only**: Use system/local font stacks only — **no** Google Fonts or external font CDNs.
- **Hierarchy**:
  - Page title: `text-xl font-semibold`
  - Section/card title: `text-lg font-semibold`
  - Body / nav: `text-sm`
  - Captions / metadata: `text-xs`

## 4. Data Visualization & Components
- **Charts**: `recharts` for KPIs, forecasts, and scenario comparisons.
- **Cards**: White surface (`bg-white`), subtle border, rounded corners (`rounded-md` / `rounded-lg`), consistent padding.
- **Forms & Tables**: Clean, dense enterprise tables with clear status badges and explicit action buttons.
