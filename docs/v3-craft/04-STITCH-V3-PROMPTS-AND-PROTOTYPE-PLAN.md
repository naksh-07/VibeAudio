# VibeAudio v3 — Stitch Editorial Prompts & Prototype Plan

---

## 1. Ready-to-Use Google Stitch Prompts ("Zoom-Out → Zoom-In" Anti-Generic Formula)

> **Design Lock Block (Paste into EVERY Stitch prompt for multi-screen consistency):**  
> *Aesthetic: Apple Books editorial warmth meets iOS 26 Liquid Glass. Substrate: fine-grain archival alabaster paper (#EFEAE0) for day or anodized obsidian velvet (#12100F) for night — ZERO pure #FFFFFF or #000000. Book covers are UNBOXED 3D hardcover jackets with realistic spine crease, subtle diagonal sheen, right paper-edge bevel, and soft directional cast shadow — NEVER wrapped in bordered white/gray cards. Liquid Glass (frosted blur + specular top rim) ONLY on floating bottom capsule nav, mini-player dock, and modal sheets. Typography: dramatic Newsreader editorial serif headlines (italic accents allowed) + tiny tracked-out uppercase Inter metadata (10px, +0.16em) + JetBrains Mono tabular timecodes. Single muted burnt-cognac (#C24E19 light) / brushed-brass (#E89B54 dark) accent. Zero emojis, zero prices, zero generic card grids.*

### Screen 1 — Home Sanctuary (Archival Alabaster Light)
> *Editorial audiobook magazine home screen on fine-grain warm alabaster linen (#EFEAE0). Minimal header: tracked-out date stamp 'TUESDAY · EVENING' with bold Newsreader serif title 'Sanctuary' (italic accent) and tiny frosted search & moon orbs. Hero spread: asymmetric edge-to-edge editorial stage where a dramatic 3D hardcover audiobook jacket (with spine crease, paper-edge depth, cast shadow) overlaps a soft desaturated cover-tinted watercolor wash; right side features oversized Newsreader title, italic author, hairline progress rule, speed-adjusted time left in JetBrains Mono ('1h 04m left at 1.25×'), and tactile burnt-cognac Play pill. Thin 1px editorial horizontal divider rule. Section 'Picked Up': staggered asymmetric horizontal bookshelf of UNBOXED 3D hardcover jackets with subtle bottom silk bookmark ribbons showing progress. Section 'On This Phone': tactile overlapping stack preview of local .m4b/.m4a folders with minimal brass folder glyph. Bottom: floating optical Liquid Glass Mini-Player capsule (animated 3-bar waveform, cover, title, Play) hovering over a sleek frosted 4-icon capsule tab bar.*

### Screen 2 — Full Now Playing Sanctuary (Anodized Obsidian Dark + Aurora Mesh)
> *Full-screen audiobook Now Playing sanctuary on anodized obsidian (#12100F) bathed in an organic multi-blob blurred aurora mesh gradient sampled from the book cover art (deep terracotta, muted indigo, warm gold). Ultra-minimal floating top bar (down chevron, 'CH 4 OF 15' tracked eyebrow, live acoustic download dot). Large centered 3D hardcover book jacket with realistic spine crease, paper edge thickness, subtle diagonal sheen, and deep floating shadow. Left-aligned editorial Newsreader serif title, soft author subtitle, current chapter accent line. Signature graduated-ruler precision scrubber (fine vertical tick marks, chapter dots, luminous tall playhead needle, floating frosted pill readout '14:22 · Fine scrub') with tabular elapsed and speed-adjusted chapter remaining timecodes. Sculpted transport row: chapter prev, sleek -15s arc glyph, 76px warm brushed-brass Play/Pause orb with breathing halo, +30s arc glyph, chapter next. Minimal Liquid Glass pill strip underneath (1.25×, 30m arc ring, EQ wave icon, Bookmark ribbon, Undo, Drive). Bottom hairline handle peeking 'Chapters · Notes · Cast'.*

### Screen 3 — Studio Audio Effects Sheet (EQ Curve + Arc Dial + Detent Speed)
> *Premium slide-up Liquid Glass sheet over dimmed Now Playing. Drag pill, serif title 'Audio Studio' with subtle 'Reset' link. Above the 5 vertical studio faders (60Hz, 250Hz, 1kHz, 4kHz, 16kHz), draw a glowing smooth Bezier frequency-response SVG curve in warm brass responding to fader positions. Preset chips ('Flat', 'Voice Clarity', 'Crisp Narrator', 'Night Soft', 'Warm Bass'). Tactile Volume Boost track (0 to +15 dB) with tiny 'Limiter Engaged' brass indicator. Clean custom iOS pill toggle rows (zero raw checkboxes!) for 'Skip Silence' (with segmented Gentle/Normal/Aggressive), 'Smart Auto-Rewind', and 'Shake to Reset Sleep'.*

### Screen 4 — Library (Curated Editorial Bookshelf)
> *Editorial audiobook library on warm alabaster paper (#EFEAE0). Floating header with serif 'Library', sleek segmented pill ('Cloud' / 'Local'), minimal search capsule. Unboxed horizontal hairline filter tabs with subtle animated brass underline ('All', 'Reading', 'Unread', 'Finished', 'Offline'). Instead of boxy uniform cards, display clean 3D hardcover jackets floating directly on linen with soft shadows, tiny serif title + author underneath, and circular progress ring / brass ribbon for started books. Top compact editorial strip to mount in-place local .m4b/.m4a folder.*

---

## 2. Prototype-First Execution Strategy (Zero Backend Risk!)

1. **Keep the live Cloudflare Worker + D1 + Android Kotlin Media3 layer untouched** — backend is already clean & verified!
2. Build the **v3 Flagship UI Prototype** directly inside `apps/web` (reusing existing store hooks + real live 176-book catalog + mock/local audio state so it works instantly in browser & on phone!).
3. Run **Playwright Visual QA at `390×844`** in **both** *Archival Alabaster* (Light) & *Anodized Obsidian* (Dark) — capture & inspect **every single screen** directly via `read_file`!
4. Iterate on visual polish until it genuinely hits *"OH DAMN, APPLE DESIGN AWARD!"* level.
5. Rebuild **8 MB Android APK** and push to `/sdcard/Documents/VibeAudio-v3.apk` for real-phone feel check (touch, spring morph, haptics, aurora blur, ruler scrubber)!
