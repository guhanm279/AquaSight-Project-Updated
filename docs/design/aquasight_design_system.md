---
name: "AquaSight — Deep Ocean Intelligence"
description: "Smart-city urban flood hazard mapping, citizen reporting, and real-time early-warning command center design system."
---

## Overview

AquaSight ("See the Water. Predict the Risk. Protect the City.") is an AI-powered urban flood monitoring, citizen reporting, GIS mapping, and early-warning platform. The visual language—**Deep Ocean Intelligence**—is engineered for municipal emergency operations centers, hydrologists, and citizens reporting street-level waterlogging in under a minute.

The interface follows a **dark-first, technical precision** aesthetic inspired by professional GIS platforms and environmental telemetry systems. It relies on disciplined tonal layering, crisp 1px structural borders, tabular numerical alignment, and restrained semantic risk signaling—avoiding excessive glows, oversized radii, or decorative gradients.

## Colors

The palette anchors on three deep marine surface tiers (**Midnight Navy**, **Deep Ocean**, and **Surface Blue**) paired with **Ocean Teal** and **Electric Cyan** for active intelligence, **Soft White** and **Muted Slate** for high-legibility typography, and strict semantic risk colors (**High Risk**, **Moderate Risk**, **Low Risk**) reserved exclusively for flood severity, hazard scores, and operational alerts.

- **Surfaces:** `midnight-navy` (`#071827`) forms the primary application canvas; `deep-ocean` (`#0B2538`) structures the persistent sidebar, top bar, and primary panels; `surface-blue` (`#102F43`) elevates interactive cards, tables, and popovers.
- **Accents:** `ocean-teal` (`#14B8A6`) drives primary actions and active navigation states; `electric-cyan` (`#22D3EE`) highlights live telemetry, active map selection, and AI verification indicators.
- **Risk Semantics:** `high-risk` (`#EF4444`), `moderate-risk` (`#F59E0B`), and `low-risk` (`#22C55E`) never appear decoratively; they always pair with an icon or text label.

```yaml
colors:
  midnight-navy: "#071827"
  on-midnight-navy: "#F1F7FA"
  deep-ocean: "#0B2538"
  on-deep-ocean: "#F1F7FA"
  surface-blue: "#102F43"
  on-surface-blue: "#F1F7FA"
  surface-elevated: "#163B54"
  on-surface-elevated: "#F1F7FA"
  ocean-teal: "#14B8A6"
  on-ocean-teal: "#00201C"
  electric-cyan: "#22D3EE"
  on-electric-cyan: "#001F25"
  soft-white: "#F1F7FA"
  muted-slate: "#94A3B8"
  high-risk: "#EF4444"
  on-high-risk: "#410004"
  moderate-risk: "#F59E0B"
  on-moderate-risk: "#2A1700"
  low-risk: "#22C55E"
  on-low-risk: "#002109"
  teal-container: "#0B3538"
  on-teal-container: "#71F8E4"
  cyan-container: "#0A3647"
  on-cyan-container: "#A2EEFF"
  high-risk-container: "#3B1219"
  on-high-risk-container: "#FFDAD7"
  moderate-risk-container: "#33220B"
  on-moderate-risk-container: "#FFDDB8"
  low-risk-container: "#0B2E1B"
  on-low-risk-container: "#C5FFC9"
  neutral-container: "#162A3A"
  on-neutral-container: "#CBD5E1"
  outline: "#1E425B"
  outline-subtle: "#143044"
  scrim: "#040E17"
```

## Typography

AquaSight pairs **Manrope** for crisp geometric headings and KPI readouts, **Inter** for high-legibility operational UI and form controls, and **JetBrains Mono** for report IDs, GPS coordinates, timestamps, and telemetry metrics. All numeric readouts, hazard scores, and timestamps use `tabular-nums`.

Icons: Lucide

```yaml
typography:
  display-lg:
    fontFamily: "Manrope"
    fontSize: 36px
    fontWeight: 700
    lineHeight: 42px
    letterSpacing: -0.75px
  display-lg-mobile:
    fontFamily: "Manrope"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.5px
  headline-lg:
    fontFamily: "Manrope"
    fontSize: 24px
    fontWeight: 700
    lineHeight: 30px
    letterSpacing: -0.4px
  headline-md:
    fontFamily: "Manrope"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.2px
  title-md:
    fontFamily: "Manrope"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: -0.1px
  body-lg:
    fontFamily: "Inter"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 22px
    letterSpacing: 0px
  body-md:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 18px
    letterSpacing: 0.1px
  label-md:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.2px
  label-sm:
    fontFamily: "Inter"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.4px
  mono-md:
    fontFamily: "JetBrains Mono"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
  mono-sm:
    fontFamily: "JetBrains Mono"
    fontSize: 11px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.2px
```

## Layout & Spacing

Desktop layouts use a persistent `256px` left sidebar and a compact `64px` top navigation bar framing a fluid, 12-column analytical workspace (`16px`–`24px` gutters). On tablet (`<1024px`) and mobile (`<768px`), the sidebar collapses behind a drawer toggle, multi-column grids stack cleanly into a single column, and touch targets expand to at least `44px` height. A strict `4px`/`8px` spatial grid governs all padding and gaps.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 40px
  page-margin: 24px
```

## Elevation & Depth

Hierarchy is communicated through **tonal surface stepping** (`midnight-navy` → `deep-ocean` → `surface-blue` → `surface-elevated`) combined with **crisp 1px `outline` / `outline-subtle` borders**. Floating map controls, marker popups, and confirmation modals may use subtle translucent `deep-ocean` fills with restrained `backdrop-blur` (`8px`–`12px`) and `1px` `outline` strokes. Heavy drop shadows and neon outer glows are prohibited.

## Shapes

Corners are architectural and disciplined—tight enough to feel like a professional GIS instrument rather than a consumer toy.

```yaml
rounded:
  sm: 4px
  DEFAULT: 8px
  md: 10px
  lg: 12px
  xl: 16px
  full: 9999px
```

## Motion & Micro-interaction

Interactions are crisp, immediate, and functional. Hover and active state transitions complete within `120ms`, while drawer and modal transitions decelerate smoothly over `220ms`. Telemetry indicators may subtly reflect live status without distracting pulsing blobs. Respect `prefers-reduced-motion`.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone:** Calm, authoritative, clear, and action-oriented. Never alarmist, never marketing-fluffy.
- **Capitalisation:** Sentence case for all headings, labels, alerts, and table headers; uppercase only for compact `11px` telemetry/risk tags (`HIGH RISK`, `VERIFIED`, `DEMO DATA`).
- **Action Labels:** Verb-first outcomes (`Submit Flood Report`, `Approve Report`, `Recompute Hotspots`, `Download CSV`).
- **Demo Data Disclosure:** Sample metrics and demonstration scenarios are explicitly tagged (`DEMO DATA` / `Demonstration sample`) and operational metrics without live backend values display explicit `—` or `Awaiting live telemetry` placeholders rather than fabricated numbers.
- **Formatting:** Coordinates in decimal degrees (`19.0760° N, 72.8777° E`), hazard scores out of 10 (`8.4 / 10`), rainfall in `mm/hr`, timestamps in 24-hour local or relative format (`2m ago`, `14:22 IST`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Table** → `@components/table.html` — `table-standard`, `table-interactive`, `table-selectable`
