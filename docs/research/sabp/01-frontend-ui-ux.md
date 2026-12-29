# 01 — Frontend & UI/UX Specification

> Exhaustive inventory of Smart AudioBook Player (v11.7.8) activities, layouts, playback presets, themes, custom views, dialogs, fragments, list items, menus, widgets, notifications, and accessibility ergonomics.

---

## 1. Activities & Navigation Architecture

SABP declares **20 `<activity>` components** in `AndroidManifest.xml`: 13 primary/feature activities (using AppCompat/MaterialComponents layouts) and 7 preference screens (constructed programmatically via Android `PreferenceActivity`).

### 1.1 Activity → Layout → Menu Mapping

| Activity Class | Label String (`@string/...`) | Layout XML(s) | Menu XML | Notes |
| --- | --- | --- | --- | --- |
| `PlayerActivity` *(LAUNCHER)* | `app_name` | `activity_player.xml`, `activity_player_with_navigation_drawer.xml` | `player.xml` | `exported="true"`; handles `MAIN`/`LAUNCHER` & `MEDIA_PLAY_FROM_SEARCH` |
| `LibraryActivity` | `library` | `activity_library.xml` | `library.xml` | Includes `transition_library_2_player.xml` |
| `BookQueueActivity` | `book_queue` | `activity_book_queue.xml` | `book_queue.xml` | Drag-reorderable queue of New/Started books |
| `BookmarksActivity` | `bookmarks` | `activity_bookmarks.xml` | `bookmarks.xml` | Searchable + filename toggle + playback FABs |
| `CharactersActivity` | `list_of_characters` | `activity_characters.xml` | `characters.xml` | Searchable + import from Finished book + playback FABs |
| `HistoryActivity` | `history_of_playback` | `activity_history.xml` | — | Playback rescue timeline (`history.dat`) |
| `SubtitlesActivity` | `subtitles` | `activity_subtitles.xml` | `subtitles.xml` | Synchronized `.srt` list with search + playback FABs |
| `PlaybackStatisticsActivity` | `playback_statistics` | `activity_playback_statistics.xml` | `playback_statistics.xml` | ViewPager (monthly/yearly) + sort & search |
| `PlaybackStatisticsForBookActivity` | `playback_statistics` | `activity_playback_statistics_for_book.xml` | — | Per-book monthly breakdown |
| `HelpActivity` | `help` | `activity_help.xml` | `help.xml` | Tabbed help (`Features`, `Library`, `Player`, `FAQ`, `Translation`, `Version`) |
| `SearchCoverActivity` | `search_cover` | `activity_search_cover.xml` | `search_cover.xml` | WebView cover picker (Google / Bing Images) |
| `SearchDescriptionActivity` | `search_description` | `activity_search_description.xml` | `search_description.xml` | Goodreads WebView text selection -> `info.txt` |
| `ConvertMp3ToOpusActivity` | `convert_mp3_to_opus` | `activity_convert_mp3_to_opus.xml` | `convert_mp3_to_opus.xml` | Backup confirmation + folder picker + progress |
| `LibrarySettingsActivity` | `settings` | *(PreferenceActivity)* | `library_settings.xml` | Root folders + USB backup + Library preferences |
| `PlayerSettingsActivity` | `settings` | *(PreferenceActivity)* | — | Hub linking to 5 sub-settings activities |
| `PlayerSettingsPlaybackActivity` | `playback` | *(PreferenceActivity)* | — | Auto-rewind, headset connect, call/focus, watchdogs |
| `PlayerSettingsSleepActivity` | `sleep` | *(PreferenceActivity)* | — | Sleep duration, shake force, motion window, audio cues, Android Auto |
| `PlayerSettingsFullVersionSettingsActivity` | `full_version_settings` | *(PreferenceActivity)* | — | Toolbar button toggles, progress format, back action, defaults |
| `PlayerSettingsTroubleshootingActivity` | `troubleshooting` | *(PreferenceActivity)* | — | Decoder, default notification, Wear OS/headset fixes, word clipping |
| `PlayerSettingsAdvancedActivity` | `advanced` | *(PreferenceActivity)* | — | Theme, lock screen cover, portrait lock, keep screen on |

### 1.2 Navigation Flowchart

```mermaid
flowchart LR
    Launcher["Launcher / Android Auto\nMEDIA_PLAY_FROM_SEARCH"] --> PA["PlayerActivity\n(+ Nav Drawer: Started Books)"]

    PA -->|"ivOpenLibrary / Menu"| LA["LibraryActivity\n(New | Started | Finished | All)"]
    PA -->|"ivBookmarks"| BM["BookmarksActivity"]
    PA -->|"ivCharacterList"| CH["CharactersActivity"]
    PA -->|"convertMp3ToOpusView"| OPUS["ConvertMp3ToOpusActivity"]
    PA -->|"Menu -> More -> History"| HIST["HistoryActivity"]
    PA -->|"Menu -> More -> Subtitles / tvSrt"| SRT["SubtitlesActivity"]
    PA -->|"Menu -> More -> Search Cover"| COV["SearchCoverActivity"]
    PA -->|"Menu -> Settings"| PS["PlayerSettingsActivity"]
    PA -->|"Menu -> Help"| HELP["HelpActivity"]

    PS --> PSP["PlayerSettingsPlaybackActivity"]
    PS --> PSS["PlayerSettingsSleepActivity"]
    PS --> PSF["PlayerSettingsFullVersionSettingsActivity"]
    PS --> PST["PlayerSettingsTroubleshootingActivity"]
    PS --> PSA["PlayerSettingsAdvancedActivity"]

    LA -->|"menu_book_queue"| BQ["BookQueueActivity"]
    LA -->|"menu_settings"| LS["LibrarySettingsActivity"]
    LA -->|"menu_playback_statistics"| STATS["PlaybackStatisticsActivity"]
    LA -->|"menu_help"| HELP
    LA -->|"Book Info / Context Menu"| DESC["SearchDescriptionActivity"]
    LA -->|"Context Menu -> Search Cover"| COV
    LA -->|"Select Book"| PA

    STATS -->|"Select Book"| STATSB["PlaybackStatisticsForBookActivity"]
```

---

## 2. Player Screen Anatomy & Layout Presets

`activity_player_with_navigation_drawer.xml` wraps `activity_player.xml` inside a `DrawerLayout` (`@id/drawer_layout`) paired with a left `ListView` (`@id/left_drawer`, width `@dimen/navigation_drawer_width` = `340.0dip`) showing **Started books** for rapid switching.

Inside `activity_player.xml` (`RelativeLayout` `#rlRoot`), visual layers stack bottom-to-top:
1. `ivBlurredCover` (`ImageView`) — blurred book cover backdrop (suppressed in `blackWithoutBlur` mode).
2. `ivGradient_100_80` (`ImageView`, `@drawable/gradient_100_80`) + `ivGradient_8015_8060` (`GradientView_8015_8060`) — contrast scrims behind text/controls.
3. `topButtonsLayout` (`TopButtonsLayout`) — inflates 1, 2, or 3 rows of top action buttons.
4. `titleAndFilenameLayout` (`TitleAndFilenameLayout`) — displays book title, overall book progress, `.srt` subtitle snippet, file/chapter selectors, and file seekbar.
5. `mpControls` (`MediaPlaybackControls`) — inflates one of 6 cover + transport control presets.
6. `@layout/player_controls_debug` (`LinearLayout`, `tvDebugInfo1..5`) — included overlay for debug telemetry.

### 2.1 Six Playback Control Layout Presets

| Preset Layout XML | Cover (`ivCover`) vs Transport Arrangement | Transport Controls Included |
| --- | --- | --- |
| `widget_playback_controls_above_cover.xml` | `llRewFF` (`rlPrev`, `rfvRewBig`, `rfvRewSmall`, `rfvFwdSmall`, `rfvFwdBig`, `rlNext`) + Play/Pause (`rlStartStop0` / `rlStartStop1`) placed **above** `ivCover` | `ivCover`, `llRewFF`, `pnvPrev`, `rfvRewBig`, `rfvRewSmall`, `rfvFwdSmall`, `rfvFwdBig`, `pnvNext`, `ssvStartStop0`, `ssvStartStop1` |
| `widget_playback_controls_above_and_around_cover.xml` | `llRewFF` (`rfvRewBig`, `rfvRewSmall`, `rfvFwdSmall`, `rfvFwdBig`) **above** cover; `rlPrev`, `rlStartStop0`, `rlNext` arranged **around** cover + `rlStartStop1` | Same control IDs split above & flanking cover |
| `widget_playback_controls_below_cover.xml` | `ivCover` on top; `rlStartStop0`, `llRewFF` (with `rlPrev` + `rlNext`), and `rlStartStop1` positioned **below** cover | Same control IDs grouped below cover |
| `widget_playback_controls_below_cover_2.xml` | `ivCover` on top, followed by `rlStartStop0`, `llRewFF` (4 seek buttons only), and `@layout/player_controls_filename` **embedded directly inside** (`rlPrev`/`rlNext` sit in filename row) | `ivCover`, `rlStartStop0`, `llRewFF` (4 seek views) + `@layout/player_controls_filename` |
| `widget_playback_controls_below_and_around_cover.xml` | `ivCover` flanked by `rlPrev`, `rlStartStop0`, `rlNext`, with `llRewFF` + `rlStartStop1` **below** cover | All standard transport + dual `StartStopView` |
| `widget_playback_controls_on_cover.xml` | `rlPrev`, `rlStartStop0`, `rlNext`, `llRewFF`, `rlStartStop1` overlaid directly **on top of** `ivCover` | All standard transport overlaid on cover |

> **Design Note:** Having dual `StartStopView` containers (`rlStartStop0` / `rlStartStop1`) allows `MediaPlaybackControls` to render Play/Pause either centered on/around the cover or below it depending on lock mode and `Buttons layout` preferences (`dialog_buttons_layout.xml`).

### 2.2 Title, Filename & Seekbar Sub-Layouts

- **`player_controls_title.xml`**: `tvFolderName`, `pbProgress` (`ProgressBar`), `tvProgress`, `tvSrt` (live synchronized subtitle text line).
- **`player_controls_filename.xml`**: `rlPrev`/`pnvPrev` (`@string/accessibility__previous_file`), `tvFile` (`TextWithExpandImage`), `tvChapter` (`TextWithExpandImage`), `rlNext`/`pnvNext` (`@string/accessibility__next_file`), `tvFilePosition`, `tvFileLeftTime`, `psbFilePosition` (`ProgressSeekBar`).
- **`player_controls_title_and_filename.xml`**: Combined non-cover-preset layout containing `tvFolderName`, `pbProgress`, `tvProgress`, `tvSrt`, `tvFile`, `tvChapter`, `psbFilePosition`, `tvFilePosition`, `tvFileLeftTime`.

### 2.3 Three Top Toolbar Row Layouts (`TopButtonsLayout`)

Depending on how many optional toolbar icons are enabled in `PlayerSettingsFullVersionSettingsActivity`, SABP swaps between 1, 2, or 3 rows (`@dimen/top_button_size` = `48.0dip`, `@dimen/top_button_size_x2` = `96.0dip`):

1. **`player_controls_top_buttons_1_row.xml`** (`LinearLayout`, single row of all 16 controls):
   `ivOpenNavigationDrawer` → `ivOpenLibrary` → `svSleep` (`SleepView`) → `convertMp3ToOpusView` → `skipStartEndView` → `id3TitlesView` → `rvRotate` → `rvRepeat` → `media_route_button` (`MyMediaRouteButton`) → `bvvBoostVolume` → `evEqualizer` → `psvPlaybackSpeed` → `ivCharacterList` → `ivBookmarks` → `lvLock` → `vMenuDummy` / `ivMenu`.
2. **`player_controls_top_buttons_2_rows.xml`** (`RelativeLayout`):
   - **Row 1 (`llPlayerControls00`):** `ivOpenNavigationDrawer`, `ivOpenLibrary`, `convertMp3ToOpusView`, `skipStartEndView`, `id3TitlesView`, `rvRotate`, `rvRepeat`, `media_route_button`, `vMenuDummy`/`ivMenu`.
   - **Row 2:** `svSleep`, `bvvBoostVolume`, `evEqualizer`, `psvPlaybackSpeed`, `ivCharacterList`, `ivBookmarks`, `lvLock`.
3. **`player_controls_top_buttons_3_rows.xml`** (`RelativeLayout`):
   - **Row 1 (`llPlayerControls00`):** `ivOpenNavigationDrawer`, `ivOpenLibrary`, `media_route_button`, `vMenuDummy`/`ivMenu`.
   - **Row 2 (`llPlayerControls01`):** `convertMp3ToOpusView`, `skipStartEndView`, `id3TitlesView`, `rvRotate`, `rvRepeat`.
   - **Row 3:** `svSleep`, `bvvBoostVolume`, `evEqualizer`, `psvPlaybackSpeed`, `ivCharacterList`, `ivBookmarks`, `lvLock`.

---

## 3. Themes, Colors, Styles, Dimensions & Qualifier Overrides

### 3.1 Themes (`res/values/styles.xml`)

SABP supports **Light**, **Dark**, **AMOLED Black**, **AMOLED Black without blur**, and **System Default** (`theme_v3`), implemented via two theme families (standard `Theme.Material` for PreferenceActivities and `Theme.MaterialComponents` / `Overlay` for AppCompat activities):

| Theme Name | Parent | Key Attributes |
| --- | --- | --- |
| `AppThemeLight` | `@android:style/Theme.Material.Light` | `windowBackground`=`@color/background_light` (`#ffffffff`), `colorAccent`=`@color/theme_color_1` (`#ff33b5e5`), `windowLightStatusBar`=`true`, `windowLightNavigationBar`=`true` |
| `AppThemeDark` | `@android:style/Theme.Material` | `windowBackground`=`@color/background_dark` (`#ff1f1f1f`), `colorPrimary`=`@color/background_dark`, `colorAccent`=`@color/theme_color_1` |
| `AppThemeBlack` | `@android:style/Theme.Material` | `windowBackground`=`@color/background_black` (`#ff000000`), `colorPrimary`=`@color/background_black`, `navigationBarColor`=`@color/background_black` |
| `AppThemeCompatNoActionBarLight/Dark/Black` | `Theme.MaterialComponents.{Light.}NoActionBar.Bridge` | Same background/accent tokens, `actionBarSize`=`@dimen/action_bar_size` (`44.0dip`) |
| `AppThemeCompatOverlayLight/Dark/Black` | `Theme.MaterialComponents.{Light.}Bridge` | `windowActionBarOverlay`=`true`, `actionBarStyle`=`@style/OverlaidActionBar` (`background=@android:color/transparent`) |
| `button_borderless` | — | `android:background="?android:selectableItemBackground"` |

### 3.2 App-Specific Colors (`res/values/colors.xml`, 16 entries)

| Token | Hex | Purpose |
| --- | --- | --- |
| `background_black` | `#ff000000` | True AMOLED black theme surface |
| `background_dark` | `#ff1f1f1f` | Standard dark theme surface |
| `background_light` | `#ffffffff` | Light theme surface |
| `dark_gray_opaque` | `#ff222222` | Opaque dark card/dialog background |
| `background_highlighted_dark` | `#30ffffff` | Dark list item / active selection tint |
| `background_highlighted_light` | `#2f000000` | Light list item / active selection tint |
| `separator_dark` | `#1fffffff` | 12% white divider in dark/black themes |
| `separator_light` | `#1f000000` | 12% black divider in light theme |
| `theme_color_1` | `#ff33b5e5` | Primary Holo-cyan accent |
| `theme_color_2` | `#ff0099cc` | Secondary darker cyan accent |
| `red` | `#fff44336` | Error / warning / delete highlight |
| `white` / `transparent` | `#ffffffff` / `#00000000` | Pure white / transparent |
| `white_transparent_15` / `60` / `80` | `#22ffffff` / `#99ffffff` / `#ccffffff` | Translucent overlays on cover art |

### 3.3 Custom Dimensions (`res/values/dimens.xml`, 29 entries)

| Dimension | Value | Usage |
| --- | --- | --- |
| `action_bar_size` | `44.0dip` | Compact toolbar height across all themes |
| `navigation_drawer_width` | `340.0dip` | Started books slide-out drawer width |
| `top_button_size` / `top_button_size_x2` | `48.0dip` / `96.0dip` | Top player toolbar button touch targets |
| `repeat_view_buttons_size` | `42.0dip` | `dialog_repeat.xml` selector chips |
| `equalizer_band_height` / `side_space` | `180.0dip` / `8.0dip` | Vertical EQ slider track height & horizontal spacing |
| `player_height_force_locked` / `no_top_buttons` | `320.0dip` / `370.0dip` | Threshold heights for compact/locked player layouts |
| `progress_height` / `corner_radius` / `notification_height` | `4.0dip` / `2.0dip` / `2.0dip` | Seek/progress bar geometry |
| `speed_view_padding` | `16.0dip` | Speed control badge padding |
| `thumbnail_width` / `thumbnail_tall_height` | `120.0dip` / `200.0dip` | Library grid/simple cover card dimensions |
| `text_size_medium` / `small` / `notification_micro` | `18.0sp` / `14.0sp` / `9.0sp` | Core typography scale |
| `padding_small` / `medium` / `medium_negative` / `20` / `25` | `5.0` / `10.0` / `-10.0` / `20.0` / `25.0dip` | Spacing tokens |

### 3.4 Qualifier Directories & Layout Overrides

Resource directories include: `anim`, `animator`, `color`, `color-night`, `drawable`, `drawable-anydpi`, `drawable-hdpi`, `drawable-large`, `drawable-ldrtl-xxxhdpi`, `drawable-nodpi`, `drawable-v33`, `drawable-watch`, `drawable-xhdpi`, `drawable-xxhdpi`, `drawable-xxxhdpi`, `interpolator`, `layout`, `layout-land`, `layout-sw600dp`, `layout-watch`, `menu`, `mipmap-anydpi`, `raw`, `values` (+ `en-rAU/CA/GB/IN/XC`, `h360dp-land`, `h480dp-land`, `h720dp`, `hdpi`, `land`, `large`, `ldrtl`, `night`, `port`, `small`, `sw600dp`, `sw720dp`, `w320dp-land`, `w360dp-port`, `w400dp-port`, `w600dp-land`, `watch`, `xlarge`), `xml`.

Layout overrides observed in non-default buckets belong exclusively to Material/AppCompat library resources:
- `res/layout-land/` (3): `material_clock_period_toggle_land.xml`, `material_timepicker.xml`, `mtrl_picker_header_dialog.xml`
- `res/layout-sw600dp/` (2): `design_layout_snackbar.xml`, `mtrl_layout_snackbar.xml`
- `res/layout-watch/` (2): `abc_alert_dialog_button_bar_material.xml`, `abc_alert_dialog_title_material.xml`

---

## 4. Custom Views & Preference Widgets

### 4.1 Custom UI Views (`Lak/alizandro/widget/...` & Layout References)

| Class / Tag | Role |
| --- | --- |
| `GradientView_8015_8060` | Dynamic translucent scrim overlay on cover backdrop (`ivGradient_8015_8060`) |
| `TopButtonsLayout` | Hosts 1–3 row adaptive top player toolbar (`topButtonsLayout`) |
| `TitleAndFilenameLayout` | Book title, overall progress, `.srt` line, file/chapter pickers, seekbar (`titleAndFilenameLayout`) |
| `MediaPlaybackControls` | Switches between 6 cover/transport layouts and toggles lock state (`mpControls`) |
| `StartStopView` | Dual-instance Play/Pause button (`ssvStartStop0`, `ssvStartStop1`) |
| `RewFwdView` | Seek button (`rfvRewBig`, `rfvRewSmall`, `rfvFwdSmall`, `rfvFwdBig`) with tap + long-press |
| `PrevNextView` | File/chapter skip button (`pnvPrev`, `pnvNext`) with long-press file picker |
| `ProgressSeekBar` | Compound `ProgressBar` (`pbFilePosition`) + `SeekBar` (`sbFilePosition`) (`widget_progress_seek_bar.xml`) |
| `TextWithExpandImage` | `TextView` (`tvText`) + expand caret (`ivExpandImage`, `ic_expand`) for clickable file/chapter selectors (`widget_text_with_expand_image.xml`) |
| `SleepView` | Sleep timer toggle + countdown badge (`svSleep`) |
| `BoostVolumeView` | Animated 0–3 level volume boost badge (`bvvBoostVolume`) |
| `EqualizerView` | EQ active state indicator button (`evEqualizer`) |
| `PlaybackSpeedView` | Speed multiplier badge (`psvPlaybackSpeed`) |
| `ConvertMp3ToOpusView` | Animated conversion progress/status icon (`convertMp3ToOpusView`) |
| `SkipStartEndView` | Intro/outro skip active indicator (`skipStartEndView`) |
| `Id3TitlesView` | ID3 vs filename toggle indicator (`id3TitlesView`) |
| `RotateView` | Accelerometer flip/tilt gesture active toggle (`rvRotate`) |
| `RepeatView` | Current File/Book loop badge (`rvRepeat`) |
| `LockView` | Button-lock toggle (`lvLock`) |
| `MyMediaRouteButton` | Custom Cast button routing through Local Network Permission check (`media_route_button`) |
| `VerticalSeekBar` | Custom vertical slider used for 5-band EQ (`sbLevel0..4`) and edge fast-scroll (`seekBar`) |
| `RecyclerViewWithFastScroll` | `FrameLayout` pairing `RecyclerView` + `VerticalSeekBar` (`widget_recycler_view_with_fast_scroll.xml`) |
| `SearchCoverWebView` | Custom `WebView` extracting high-res enlarged bitmap for Google/Bing (`SearchCoverActivity`) |

### 4.2 Custom `ListPreference` Subclasses (13 classes)

`a7.smali`, `c7.smali`, `d7.smali`, `n6.smali`, `q6.smali`, `r6.smali`, `s6.smali`, `t6.smali`, `v6.smali`, `x6.smali`, `y6.smali`, `z6.smali` all extend `android.preference.ListPreference` (for example `d7.smali` renders the `preventWordClippingLevel` preference in `PlayerSettingsTroubleshootingActivity`), alongside `l7.smali` extending `android.webkit.WebViewClient`.

---

## 5. Complete Dialog Inventory

### 5.1 Feature & Settings Dialogs (23 layouts)

| Layout XML | Root | Interactive Elements & IDs | Purpose |
| --- | --- | --- | --- |
| `dialog_bluetooth_headset_control.xml` | `RelativeLayout` | `llPreviousFile`, `tvPreviousFile`, `spPreviousFile`, `llNextFile`, `tvNextFile`, `spNextFile`, `cbSwapButtons` | Remap BT Prev/Next actions & swap buttons |
| `dialog_wired_headset_control.xml` | `RelativeLayout` | `llDoublePress`/`spDoublePress`, `llTriplePress`/`spTriplePress`, `llQuadruplePress`/`spQuadruplePress` | Remap wired headset 2x/3x/4x click actions |
| `dialog_bookmark_edit.xml` | `LinearLayout` | `etTitle`, `etDescription`, `tvFileName`, `ivRew`, `tvFileTime`, `ivFF`, `ivPlayPause` | Edit bookmark with **inline audio preview mini-player** |
| `dialog_buttons_layout.xml` | `ScrollView` | `cbShowPrevNextFileButtons`, `spRewindButtonsPosition`, `spSmallRewind`, `spBigRewind` | Configure transport layout & seek intervals |
| `dialog_character_edit.xml` | `LinearLayout` | `etName`, `etDescription` | Add/edit story character entry |
| `dialog_create_nomedia_files.xml` | `LinearLayout` | `rvRootFolders`, warning `TextView` (`to_unhide_books`) | Select root folders for `.nomedia` creation |
| `dialog_delete_files.xml` | `RelativeLayout` | `svMessage`/`tvMessage`, `cbDeleteBookmarkedFiles` | Confirm file deletion with safety guard (unchecked by default) |
| `dialog_delete_folder.xml` | `RelativeLayout` | `svMessage`/`tvMessage`, `cbDeleteFiles` | Confirm folder deletion from device |
| `dialog_end_of_book_action.xml` | `RadioGroup` | `rbShowListOfNewBooks`, `rbSwitchToNextBook`, `rbSwitchToNextBookStartPlayback`, `rbSwitchToNextBookStartPlaybackSameSpeedVolume` | 4 end-of-book behaviors |
| `dialog_equalizer.xml` | `ScrollView` | `tvLoad`, `tvSave`, `tvReset`; 5 `VerticalSeekBar` (`sbLevel0..4` for `60 Hz`, `230 Hz`, `910 Hz`, `4 kHz`, `14 kHz`, `+15 dB` to `-15 dB`); `sbBalance`, `cbMono`, `sbPitch`, `cbDenoise` | Full audio DSP rack |
| `dialog_note.xml` | `LinearLayout` | `etNote` | Add/edit personal note in playback statistics |
| `dialog_notification_and_android_auto.xml` | `LinearLayout` | `rbShowAuthorNameAndBookTitle`, `rbShowBookTitleAndFileName`, `rbShowPositionInBook`, `rbShowPositionInFile` | Customize Notification & Android Auto metadata/progress |
| `dialog_playback_speed.xml` | `LinearLayout` | `tvSpeed`, `ivMinus`, `sbSpeed`, `ivPlus`, preset chips (`tvSpeed100` `1.0x`, `tvSpeed125` `1.25x`, `tvSpeed150` `1.5x`, `tvSpeed175` `1.75x`, `tvSpeed200` `2.0x`), `cbSkipSilence`, `spSkipSilence` | Speed slider, preset chips, and skip-silence selector |
| `dialog_repeat.xml` | `RelativeLayout` | File chips (`tvFile2..5`, `tvFile1000`=`∞`), Book chips (`tvBook2..5`, `tvBook1000`=`∞`) | Language-learning file/book loop repeat |
| `dialog_rotate_settings.xml` | `RelativeLayout` | `tvRotateButtonSummary`, `spRotateLeft`, `spRotateRight` | Configure tilt left/right actions |
| `dialog_select_chapter.xml` | `LinearLayout` | `lvChapters`, `cbLength`, `cbPosition` | Chapter picker with optional length/position columns |
| `dialog_select_file.xml` | `LinearLayout` | `lvFiles`, `cbLength`, `cbPosition` | File picker with optional length/position columns |
| `dialog_select_cover.xml` | `RecyclerView` | `rvCovers` | Local/cached cover art gallery picker |
| `dialog_select_text_file.xml` | `ListView` | `lvFiles` | Companion document picker (`.pdf`/`.epub`/`.fb2`/`.doc`) |
| `dialog_skip_start_end.xml` | `RelativeLayout` | `spSkipStart`, `spSkipEnd` | Per-book intro/outro trim duration |
| `dialog_sleep_schedule.xml` | `RelativeLayout` | `etTurningOn`, `swEnabled`, `etTurningOff` | Daily scheduled sleep timer window |
| `dialog_sleep_settings.xml` | `ScrollView` | `tv5m`, `tv10m`, `tv15m`, `tv20m`, `tv30m`, `tv45m`, `tv60m`, `tv75m`, `tv90m`, `tvEndOfFile` | Sleep timer presets + end of file (chapter) |
| `dialog_sort_started_books.xml` | `RadioGroup` | `rbByPath`, `rbByRecentlyPlayed` | Sort mode for Player Nav Drawer |

### 5.2 Contextual Tip Dialogs (14 layouts)

All 14 onboarding tips explain tap vs. long-press micro-interactions directly at first use (suppressible globally via `dont_show_tips`):
- `dialog_tip_book_queue_usage.xml` — Explains long-pressing New/Started books in Library to add to queue.
- `dialog_tip_bookmarks_button.xml` — Tap: Bookmarks; **Long press: add bookmark**.
- `dialog_tip_boost_volume_button.xml` — Tap: Boost volume; **Long press: decrease volume**.
- `dialog_tip_equalizer_button.xml` — Tap: Equalizer; **Long press: set default equalizer levels**.
- `dialog_tip_id3_button.xml` — Tap: Show ID3 titles; **Long press: set default value**.
- `dialog_tip_lock_button.xml` — Tap: Lock buttons; **Long press: change rewind buttons position**.
- `dialog_tip_playback_speed_button.xml` — Tap: Playback speed; **Long press: set default playback speed**.
- `dialog_tip_prev_next_file_button.xml` — **Long press: select file**.
- `dialog_tip_rewind_fast_forward_button.xml` — **Long press: very big rewind**.
- `dialog_tip_rewind_finished_book.xml` — Instructs long-pressing a Finished book and selecting *"Mark as New"* to rewind.
- `dialog_tip_rotate_button.xml` — Tap: Rotate; **Long press: rotate settings**.
- `dialog_tip_save_description.xml` — Instructs selecting text in Goodreads WebView to save in `info.txt`.
- `dialog_tip_sleep_button.xml` — Tap: Sleep timer; **Long press: sleep settings**.
- `dialog_tip_started_books.xml` — Tap: Started books drawer; **Long press: sort started books**.

---

## 6. Fragments & List Item Templates

### 6.1 Fragments (8 layouts)

| Fragment XML | Root & Elements | Purpose |
| --- | --- | --- |
| `fragment_library_page.xml` | `FrameLayout`: `rvBooksFolders` (`RecyclerViewWithFastScroll`), `tvPleaseBuyFullVersion` | Displays New / Started / Finished / All books or Trial-expired notice |
| `fragment_playback_statistics_page.xml` | `RecyclerView` (`rvBooks`) | Monthly / Yearly playback totals list |
| `fragment_help_features.xml` | `ScrollView`: `tvBasicVersionFeatures`, `tvFullVersionFeatures`, `tvTaskerIntents` | Populated by `k1.smali` with Basic vs Full feature split & Tasker actions |
| `fragment_help_library.xml` | `ScrollView`: `tvSupportedAudioFiles`, `tvSupportedCoverArtFiles`, `tvMergeFoldersSummary`, folder hierarchy & stats path notes | Populated by `l1.smali` with supported formats & `Audiobooks/Author Name/Book Title/*.mp3` guide |
| `fragment_help_player.xml` | `ScrollView` with icons + tap/long-press guides separated by `vSeparator1..15` | Complete visual key to every player toolbar icon |
| `fragment_help_faq.xml` | `RecyclerView` (`rvFaq`) | Expandable FAQ covering missing books, `All Files Access`, lock-screen controls, walking pauses, locked buttons, and restoring Full version |
| `fragment_help_translation.xml` | `ScrollView`: `tvTranslation`, email CTA (`smart.abp@gmail.com`), credits (*Design ideas: Casey Robinson*, *Icons design: Ahmad AbdulNabi*) | Translation credits & contribution call |
| `fragment_help_version.xml` | `ScrollView`: `tvVersion`, `tvBillingServiceError`, `spItems`, `btnBuy` | In-app purchase & donation selector (`full_version`, `donate_1..5`) |

### 6.2 List Item Templates (20 layouts)

- **Library & Queue:**
  - `list_item_library_book.xml` (`vBackground`, `llThumb`, `ivState`, `ivCoverThumb`, `ivInfo`, `pbProgress`, `tvFolderName`, `tvParentFolderPathShort`, `tvPlaybackTime`, `vSeparatorBottom`)
  - `list_item_library_book_simple.xml` (grid/cover card: `ivCoverThumb`, `ivInfo`, `ivState`, `tvFolderName`)
  - `list_item_library_folder.xml` (folder row: `ivState`, `tvFolderName`)
  - `list_item_library_folder_covers.xml` (folder header + nested `rvSimpleBooks` horizontal/grid `RecyclerView`)
  - `list_item_library_folder_titles.xml` (folder + `tvChildTitles`)
  - `list_item_book_queue.xml` (adds `ivDragIndicator` for drag-and-drop ordering)
  - `list_item_started_book.xml` (Player Nav Drawer row: `ivCoverThumb`, `ivInfo`, `pbProgress`, `tvFolderName`)
  - `list_item_new_or_started_book.xml` (End-of-book chooser row: `ivState`, `ivCoverThumb`, `tvFolderName`)
- **Bookmarks, Characters, History, Subtitles:**
  - `list_item_bookmark.xml` (`tvTitle`, `tvDescription`, `tvFileName`, `tvFileTime`)
  - `list_item_character.xml` (`ivInsert`, `ivEdit`, `ivDelete`, `tvName`, `tvDescription`)
  - `list_item_history_node.xml` (`ivAction`, `tvSystemTime`, `tvPositionInBook`, `tvFileTime`, `tvFileName`)
  - `list_item_srt.xml` (`tvTitle`, `tvStartTime`)
- **Pickers, Stats, Help & Utility:**
  - `list_item_chapter.xml` (`tvName`, `tvTime`), `list_item_file.xml` (`tvName`, `tvTime`), `list_item_text_file.xml` (`tvName`)
  - `list_item_cover.xml` (`ivCoverThumb`, `ivDeleteButton`, `tvCoverName`)
  - `list_item_playback_statistics_book.xml` (`ivCoverThumb`, `tvFolderName`, `tvParentFolderPathShort`, `tvPlaybackTime`, `tvPlaybackTimeCentered`, `tvNote`)
  - `list_item_playback_statistics_month.xml` (`tvPlaybackTime`)
  - `list_item_faq.xml` (`tvQuestion`, `tvAnswer`, `tvLink`)
  - `list_item_checkbox.xml` (`checkBox`)

---

## 7. Complete Menu XML Inventory (12 files)

| Menu XML | Items (`@id/...` -> Title / Behavior) |
| --- | --- |
| `player.xml` | `menu_library` (`@string/library`), `menu_more` (`@string/more` -> `menu_history`, `menu_subtitles`, `menu_select_chapter`, `menu_select_file`, `menu_delete_files` [`menu_delete_finished_files`, `menu_delete_current_file`], `menu_select_cover`, `menu_search_cover`, `menu_open_text_file` [`@string/open_pdf_file`]), `menu_settings`, `menu_help`, `menu_exit` |
| `library.xml` | `menu_search` (`SearchView`, `always|collapseActionView`), `menu_sort` (single-check group: `menu_sort_by_path`, `menu_sort_by_title`, `menu_sort_by_recently_played`, `menu_sort_by_length`, `menu_sort_by_date_added`), `menu_library_layout` (`@string/folder_view_button`), `menu_book_queue`, `menu_full_scan`, `menu_settings`, `menu_playback_statistics`, `menu_help` |
| `library_settings.xml` | `menu_root_folder_remove`, `menu_root_folder_add`, `menu_backup_to_usb_drive` |
| `bookmarks.xml` | `menu_search` (`SearchView`), `menu_show_filenames`, `menu_hide_filenames` |
| `characters.xml` | `menu_search` (`SearchView`) |
| `subtitles.xml` | `menu_search` (`SearchView`) |
| `book_queue.xml` | `menu_help` (`always`) |
| `help.xml` | `menu_email` (`always`) |
| `playback_statistics.xml` | `menu_search` (`SearchView`), `menu_sort` (`menu_sort_by_path`, `menu_sort_by_title`, `menu_sort_by_playback_time`) |
| `search_cover.xml` | `menu_search_in_google` (`Google`), `menu_search_in_bing` (`Bing`) |
| `search_description.xml` | `menu_help` (`always`) |
| `convert_mp3_to_opus.xml` | `menu_with_embedded_cover` (`checkable="true"`), `menu_minimum_battery_level` (single-check group: `20%`, `30%`, `40%`, `50%`, `60%`, `70%`, `80%`), `menu_reset_saved_space` |

---

## 8. App Widgets & Notification Layouts

### 8.1 App Widgets (3 providers, 4 layouts)

All three widget providers use `updatePeriodMillis="0"`, `initialLayout="@layout/player_appwidget_loading"`, and update on-demand via `PlayerService` / `ActionSetupAppWidgetStarted`.

| Provider & XML | Dimensions & Resize | `widgetCategory` | Started Layout & Controls |
| --- | --- | --- | --- |
| `PlayerAppWidgetMicroProvider` (`player_appwidget_micro_info.xml`) | `40.0dip × 40.0dip` (non-resizable) | `home_screen` | `player_appwidget_micro_started.xml`: `ivCover`, `ivStartStop` |
| `PlayerAppWidgetSmallProvider` (`player_appwidget_small_info.xml`) | `250.0dip × 40.0dip`, `minResizeWidth="180.0dip"`, `resizeMode="horizontal"` | `home_screen` | `player_appwidget_small_started.xml`: `ivCover`, `ivExit`, `tvFolderName`, `layoutBackSmall` (`ivBackSmall`/`tvBackSmall`), `layoutStartStop` (`ivStartStop`) |
| `PlayerAppWidgetLargeProvider` (`player_appwidget_large_info.xml`) | `250.0dip × 110.0dip`, `minResizeWidth="180.0dip"`, `resizeMode="horizontal"` | `home_screen|keyguard` | `player_appwidget_large_started.xml`: `ivCover`, `ivExit`, `tvFolderName`, `layoutStartStop`, `layoutBackBig`, `layoutBackSmall`, `layoutFwdSmall`, `layoutFwdBig` |

### 8.2 Notification Layouts (6 layouts)

- **`notification.xml` (Collapsed):** `ivCoverThumb`, `tvBookName`, `tvAuthorName`, `ibBackSmall`, `ibStartStop`.
- **`notification_big.xml` (Expanded):** Adds `tvBookPosition`, `tvBookLeftTime`, `pbBookPosition`, `pbFilePosition`, `tvFilePosition`, `tvFileLeftTime`, `ibFwdSmall`, `ibAddBookmark`, `ibExit`.
- **Standard Compat Notification Templates:** `notification_action.xml`, `notification_action_tombstone.xml`, `notification_media_action.xml`, `notification_media_cancel_action.xml` (used when `defaultNotification_v2` system media-style notification is enabled).

---

## 9. Accessibility, Localization & UX Micro-Ergonomics

- **Explicit Accessibility Content Descriptions:** Dedicated `accessibility__*` strings ensure screen readers (TalkBack) announce stateful toggles accurately:
  - `accessibility__lock_button_turn_on` (`"Lock buttons"`) / `accessibility__lock_button_turn_off` (`"Unlock buttons"`)
  - `accessibility__sleep_button_turn_on` (`"Turns sleep timer on"`) / `accessibility__sleep_button_turn_off` (`"Turns sleep timer off"`)
  - `accessibility__play_pause` (`"Play or pause"`), `accessibility__previous_file` (`"Previous file"`), `accessibility__next_file` (`"Next file"`).
- **46 Locales:** Configured via `android:localeConfig="@xml/locales_config"`, covering LTR and RTL (`ldrtl`) layouts plus regional English variants (`en-rAU`, `en-rCA`, `en-rGB`, `en-rIN`, `en-rXC`).
- **UX Micro-Ergonomics:**
  - **Every top toolbar button has a secondary long-press shortcut** (e.g., long-press Speed resets to default speed and saves default; long-press Boost decreases volume; long-press Bookmarks adds an instant quick bookmark; long-press Lock flips rewind button position; long-press Started Books sorts the drawer).
  - **Button Lock Mode** hides transport clutter so pocket/bedside taps can only toggle Play/Pause.
  - **Quick Scroll** (`RecyclerViewWithFastScroll` + `VerticalSeekBar`) lets users scrub multi-hundred-book libraries along the right edge.
  - **Side-lying & Car Ergonomics:** `lockPortraitOrientation` prevents accidental rotation when lying on one's side; `keepScreenOnWhileCharging` keeps dashboard controls visible with an explicit AMOLED burn-in warning (`keep_screen_on_while_charging_summary`).
