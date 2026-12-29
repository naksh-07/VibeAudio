# VibeAudio v3 — Interaction, Physics & Bespoke Controls Spec

Every interaction must feel **physical, springy, reversible, and eyes-up friendly**.

---

## 1. Shared-Element Morphing & Sheet Choreography

### Mini-Player Dock → Full Now Playing Sanctuary
- Use `motion` / `framer-motion` `layoutId` choreography:
  - `layoutId="va-player-surface"` — floating capsule dock physically expands edge-to-edge into the full Now Playing sanctuary.
  - `layoutId="va-player-cover"` — `44×44px` dock jacket smoothly zooms into the centered `246×369px` 3D hardcover jacket.
  - `layoutId="va-player-title"` — title glides seamlessly into editorial serif header position.
- Spring baseline: `{ type: 'spring', stiffness: 310, damping: 32, mass: 0.9 }`.
- **Elastic Downward Drag-to-Dismiss:** Dragging the Full Player downward resists with `dragElastic: 0.45`, subtly scales the jacket to `0.94`, and collapses cleanly into the Mini-Player if offset > `110px` OR velocity > `650px/s`.

### Tactile Play/Pause Orb
- Custom **animated SVG Play ↔ Pause icon morph** + radial warm ambient halo that gently breathes (`scale: 1 → 1.04`) while audio is playing.
- Micro-animated **3-bar acoustic waveform indicator** inside the Mini-Player & active chapter row (pauses flat when paused!).
- Crisp `Haptics.impact({ style: ImpactStyle.Light })` on Android native.

---

## 2. The Signature Component: Graduated-Ruler Precision Scrubber

Audiobooks are 10–40 hours long — a dumb range slider is unusable. Build `RulerScrubber.tsx`:
1. **Graduated tick ruler** directly under the active track (minor ticks + bold chapter marker dots across total book/chapter timeline).
2. **Dynamic magnifying playhead:** While touching/dragging, playhead stretches vertically (`18px → 32px`), thumb glows warm brass/vermilion, and a **floating frosted pill tooltip** appears above the thumb showing exact timestamp + current chapter name.
3. **Vertical-drag precision gear ratio:**
   - Dragging straight along the bar = **1× normal speed**
   - Dragging `40px` downward/upward = **0.25× fine scrub** (*"Fine Scrubbing"*)
   - Dragging `90px+` away = **0.1× ultra-precise** (*"Sentence Scrubbing"*)
4. **Contextual speed-adjusted remaining time:** Displays `-42:18 left (at 1.25×)` when speed ≠ `1.0×`!
5. **Haptic detents:** Fires a subtle tick every time the dragged playhead crosses a chapter boundary or 5% mark.
6. **Auto-rewind ghost marker:** Subtle translucent tick shows the *pre-rewind* spot if auto-rewind triggered.

---

## 3. Bespoke Audio Studio Controls (Zero Native Browser Form Elements)

### A. Tactile Spring Pill Toggle (`VibeToggle.tsx`)
- Replaced every `<input type="checkbox">` with a physical `50×30px` pill switch featuring spring thumb travel, stretch compression on tap, and subtle haptic click.

### B. Vertical 5-Band Studio Fader EQ + Live SVG Response Curve (`StudioEqualizer.tsx`)
- 5 calibrated vertical tracks (`60 Hz`, `250 Hz`, `1 kHz`, `4 kHz`, `16 kHz`) with custom metallic/matte thumb caps, center `0 dB` detent notch, AND a **live smooth Catmull-Rom / Bezier SVG frequency-response curve** glowing above the faders as you drag!
- One-tap presets morph all 5 faders and the SVG curve simultaneously with spring physics!

### C. Circular Arc Sleep Timer Dial (`SleepArcDial.tsx`)
- Interactive SVG arc ring (`0 → 90 min`) with tick marks at every 5 minutes + center large `JetBrains Mono` countdown readout + quick *End of Chapter* pill below.
- Shows live shrinking ring progress when active on the Now Playing quick-bar!

### D. Detent Speed Ruler (`SpeedRuler.tsx`)
- Horizontal draggable ruler (`0.50× → 3.00×` in `0.05×` ticks) with magnified active tick, snap presets (`1.0×`, `1.25×`, `1.5×`, `2.0×`), and **estimated chapter/book finish time** updating live as you slide!

### E. Circular Cover Progress Rings (Home & Shelf)
- Unfinished audiobooks on the **Hero / Continue** rail show a razor-thin circular progress arc or hairline bookmark ribbon protruding subtly from the bottom edge of the 3D book jacket!
