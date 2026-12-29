# VibeAudio v3 — Design System & Materiality Bible ("Atelier Editorial × Liquid Glass")

**Rule Zero:** If a screen looks like a boxed Tailwind dashboard, **delete it and redo it.** Every pixel should feel like **an Apple Design Award–winning literary audio studio**.

---

## 1. Materiality Layers (4 Physical Planes)

1. **Plane 0 — Physical Substrate (Warm Linen / Anodized Graphite + Procedural Grain)**
   - Never a flat digital hex! Layer an ultra-subtle inline SVG `feTurbulence` noise overlay (`opacity: 0.035` light / `0.045` dark, `pointer-events: none`) so the viewport feels like fine archival paper stock (day) or bead-blasted dark titanium/velvet (night).
2. **Plane 1 — Unboxed Editorial Content & 3D Hardcover Jackets**
   - Book covers sit **directly on the canvas** — **NO white/card wrapper box around every grid item!**
   - Realistic physical book styling:
     - **Spine crease fold (`::before`)**: subtle vertical shadow/highlight valley at `left: 8px` simulating hardcover board bending.
     - **Lamination sheen (`::after`)**: delicate `135deg` diagonal specular wash (`mix-blend-mode: overlay`).
     - **Paper-edge thickness**: `2px` warm-ivory right edge bevel (`box-shadow: 3px 0 0 -1px rgba(235,228,214,0.85)`) on Hero/Player jackets.
     - **Two-tier cast contact shadow**: tight grounding shadow + wide soft directional ambient occlusion shadow.
3. **Plane 2 — Live Cover-Art Aurora Canvas (Now Playing & Hero Only)**
   - Extract **3–4 dominant chromatic colors** from the active book cover via downsampled `24×24` offscreen canvas (Median/bucket quantization — ignoring washed-out whites & muddy blacks).
   - Render 4 softly pulsing, heavily blurred overlapping radial blobs (`filter: blur(56px) saturate(140%)`) scaled via GPU `transform: translate3d(...) rotate(...)` — paused automatically when player is closed or screen hidden.
4. **Plane 3 — True Optical Liquid Glass Chrome (Strictly Floating Controls)**
   - Applied **only** to: Floating Capsule Navigation Bar, Floating Mini-Player Dock, Player Utility Pill Strip, and Slide-Up Sheets.
   - 3-layer stack:
     - Base frosted saturation tint: `backdrop-filter: blur(28px) saturate(200%)` (with progressive `@supports` hook for subtle Chromium SVG `feDisplacementMap` edge refraction!).
     - Specular rim highlight: `inset 0 1px 0 rgba(255,255,255,0.55)` (light) / `inset 0 1px 0 rgba(255,255,255,0.16)` (dark) + soft inner bottom depth shadow.
     - Exterior elevation shadow so glass genuinely floats over scrolling book jackets.

---

## 2. Color Architecture (Zero Pure `#FFFFFF` / Zero Pure `#000000`)

| Token | Day — *Archival Alabaster* | Night — *Anodized Obsidian Velvet* | Usage |
|---|---|---|---|
| `--canvas` | `#EFEAE0` | `#12100F` | Global substrate (with grain) |
| `--surface-elevated` | `#F8F4EC` | `#1C1917` | Grouped setting rows, sheets |
| `--surface-sunken` | `#E4DDD0` | `#26221F` | Segmented tracks, search wells |
| `--ink-primary` | `#1C1814` | `#F5EFE6` | Headlines, book titles, active labels |
| `--ink-secondary` | `#5B5248` | `#ABA197` | Authors, body copy |
| `--ink-tertiary` | `#7E7368` | `#7E756C` | Eyebrows, tabular counters |
| `--accent` | `#C24E19` *(Burnt Vermilion-Cognac)* | `#E89B54` *(Warm Brushed Brass)* | Active play orb, scrubber fill, focus |
| `--accent-secondary` | `#8F3710` | `#F4BA7F` | Gradient highlight on orbs/dials |
| `--hairline` | `rgba(28, 24, 20, 0.09)` | `rgba(245, 239, 230, 0.09)` | 1px magazine editorial rules |
| `--rule-strong` | `rgba(28, 24, 20, 0.16)` | `rgba(245, 239, 230, 0.16)` | Active borders |
| `--success` | `#2B7A4B` | `#63C987` | Offline / Synced |
| `--danger` | `#B83227` | `#F26E65` | Destructive |

**Dynamic Artwork Accent Harmony:** On the **Now Playing** sanctuary, `--player-c1`, `--player-c2`, `--player-c3` shift organically to match the book cover (clamped for guaranteed ≥ 4.5:1 text legibility!).

---

## 3. Editorial Typography Scale (Dramatic Print Contrast)

| Role | Font | Size / Weight | Tracking / Leading |
|---|---|---|---|
| **Masthead / Date Stamp** | `Inter` | `10.5px` / `700` UPPER | `+0.18em` / `1.0` |
| **Editorial Hero Title** | `Newsreader` | `36px` / `500–600` (italic emphasis!) | `-0.035em` / `1.02` |
| **Now Playing Title** | `Newsreader` | `31px` / `600` | `-0.03em` / `1.08` |
| **Shelf Section Heading** | `Newsreader` | `23px` / `500` | `-0.02em` / `1.15` |
| **Book Caption (Unboxed)** | `Newsreader` | `15px` / `600` | `-0.015em` / `1.18` |
| **Author Caption** | `Inter` | `12px` / `500` | `0` / `1.3` |
| **Timecodes / Dials / dB** | `JetBrains Mono` | `12px` / `500` `tabular-nums` | `+0.02em` / `1.1` |

---

## 4. Strict "Anti-Basic" Ban List (Enforced in Visual QA)

- **BANNED:** Wrapping every book cover in a white/dark bordered rounded card box.
- **BANNED:** Default HTML `<input type="checkbox">` or ugly unstyled `<input type="range">` sliders.
- **BANNED:** Flat single-color background on Now Playing.
- **BANNED:** Uniform repetitive 2-column grid from top to bottom on Home (Home MUST use **editorial pacing**: Full-bleed Featured Spread → Thin Hairline Rule → Asymmetric "Picked Up" Spotlight → Horizontal 3D Hardcover Shelf → Staggered Local M4B Stack!).
- **BANNED:** Emojis in UI chrome.
- **BANNED:** Sterile `#FFFFFF` or pitch `#000000`.
