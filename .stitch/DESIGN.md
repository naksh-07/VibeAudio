# Design System: VibeAudio v2 — Warm Editorial Liquid Glass

**Version:** 2.0.0 (Android-First Dual Theme)  
**Aesthetic:** Apple Books (warm paper stock + serif editorial calm) × Apple Music (Liquid Glass floating chrome + desaturated cover-art ambience)  
**Rule:** ZERO sterile pure `#FFFFFF`, ZERO flat pure `#000000`, ZERO external CDNs, ZERO emojis, ZERO store clutter.

---

## 1. Color Tokens

| Semantic Token | Light — *Warm Alabaster Paper* | Dark — *Warm Graphite Velvet* | Role |
|---|---|---|---|
| `--canvas` | `#F3EFE8` | `#151312` | Matte viewport background |
| `--surface-card` | `#FAF8F4` | `#1F1C1A` | Opaque tactile cards, chapter rows, panels |
| `--surface-sunken` | `#EAE3D8` | `#292522` | Search bar, inactive pills, EQ tray |
| `--surface-elevated` | `#FDFBF7` | `#2A2623` | Active pressed card / sheet surface |
| `--glass-chrome` | `rgba(250, 248, 244, 0.72)` | `rgba(31, 28, 26, 0.72)` | Floating topbar, mini-player dock, capsule tab bar (`blur(24px) saturate(185%)`) |
| `--glass-border` | `rgba(255, 255, 255, 0.65)` | `rgba(255, 255, 255, 0.11)` | Specular hairline edge |
| `--ink-primary` | `#1E1B18` | `#F2ECE4` | Titles & primary icons (WCAG AAA) |
| `--ink-secondary` | `#5E564E` | `#A89F96` | Authors, metadata, body (WCAG AA+) |
| `--ink-tertiary` | `#7A7168` | `#847B72` | Timecodes, counters, muted hints |
| `--accent` | `#B8531E` *(Terracotta Cognac)* | `#E2924C` *(Burnished Amber)* | Primary play CTA, scrubber fill, active tab |
| `--accent-hover` | `#9C4416` | `#EDAA6E` | Hover / pressed accent |
| `--accent-soft` | `rgba(184, 83, 30, 0.12)` | `rgba(226, 146, 76, 0.14)` | Active pill / active chapter fill |
| `--hairline` | `rgba(30, 27, 24, 0.08)` | `rgba(242, 236, 228, 0.08)` | Crisp subtle dividers |
| `--success` | `#2D7A47` | `#5CC27E` | Downloaded / Synced |
| `--warning` | `#B86B11` | `#F0A84B` | Pending sync |
| `--danger` | `#B9312A` | `#F26D66` | Failed / Delete |

## 2. Typography (100% Locally Bundled)

- **Display / Book Titles:** `Newsreader` (variable serif, optical size, tight `-0.025em` tracking)
- **UI / Controls / Body:** `Inter` (variable sans, crisp geometric spacing)
- **Timecodes / Storage / Stats:** `JetBrains Mono` (`font-variant-numeric: tabular-nums`)

## 3. Shape & Elevation

- **Radius:** Card `18px` · Cover Jacket `14px` · Sheet `28px` · Dock `24px` · Pill `999px`
- **Paper Elevation:** Soft warm ambient occlusion shadows (`0 8px 28px rgba(30, 27, 24, 0.08)` light / `0 12px 32px rgba(0, 0, 0, 0.42)` dark).
- **Liquid Glass Rule:** Strictly restricted to floating top bar, floating bottom capsule tab bar, floating mini-player dock, and modal/drawer sheets. Book cards and chapter rows remain **opaque & matte**.

## 4. Motion

- Tactile spring compression (`stiffness: 380, damping: 32`) on play buttons and tab switches.
- Smooth ambient cover-art cross-fade on Now Playing (clamped desaturated glow, `opacity: 0.28` light / `0.36` dark).
- Respect `prefers-reduced-motion: reduce`.
