# RHW interface style

Shared values live in `css/tokens.css`. Edit the owning theme/layout/component
sources and regenerate assets with `python3 scripts/build_app_assets.py`.

- Teko for page and section headings and prominent stock figures.
  Barlow for card titles, controls and explanatory copy.
  The shared title and figure tokens live in `css/tokens.css`.
- Share Tech Mono for prices, limits, detailed quantities and technical IDs.
- The Forum document uses Georgia, its own palette and RHW crest artwork.
- Gold marks navigation, selected controls and primary actions. Green, amber
  and red retain their ready, warning and critical meanings.
- Cards use the same dark surfaces, restrained borders, 6 px corners and shared
  shadows. Panel spacing is 16 px; inner card spacing is 12 px.
- Primary controls have 44 px targets. Compact production actions may use
  36 px on desktop and expand to 44 px on phones. Inline stock links and icons
  keep their distinct, compact treatment. Utility-dialog actions retain their
  larger 48 px phone targets.

## Crown and Foundry

The small seven-day graphs open the selected commodity in Stock History.
Keep the last-sync quantity change beside the stock figure so it has a
separate time reference. Show a gap when the commodity is absent or two
observations are more than eight hours apart. The light movement on stock
updates and button feedback follows the system setting for reduced motion.

On phones and tablets, Quick view uses the same inventory and task controls
as the full briefing. Preserve the 44 px touch targets, the connection state
and access to Price Check when adjusting its layout.

The masthead pairs the RHW crest with a serif wordmark, New London and
Bretonia. On narrow screens the crest sits to the left of the wordmark.
The header, export tiles and Production cards crop the same local artwork
from `assets/production-module-art.webp`. The app uses navy panels and brass
accents. The forum letter and exported BBCode retain their own styling.

The status board starts with exports, available hulls and facility supplies.
The Full view pairs current burn rates with remaining days. Details expands the
capacity meters, limits and reference forecasts. Population still exposes
the headcount source and local fallback form. The task shortcut beside Stock
history opens and focuses the task queue after the last stock section. The
queue shows one priority on phones and up to three on desktop before expansion.
Quick view starts with the first task open.

The three export cards have separate actions. The picture selects a next
batch preview, the name opens the recipe and the route icon opens Trade
Desk. The preview uses the same pooled inputs, next uncovered batch and
limiting material as Production. Missing data stays unknown. Selection
persists across a stock refresh but does not write to device storage. A second
press closes the preview. Plan delivery opens Logistics with that recipe and
material. Show the post-delivery stock separately from potential output and
the reserve. Each Trade Desk route uses its actual modeled delivery.

Above 1100 px the sidebar sticks to the left as the masthead scrolls away.
On smaller screens the four Command destinations and Tools share one
bottom bar. Calculator, Price Check and Forum remain available through
Tools. The measured bar height includes the device safe area and reserves
space for focus scrolling. Logistics uses the top of the bar as the lower
edge of its usable viewport.

Production is a comparison list with stock, material-covered output and the
limiting input. Details use one native modal: a right-side panel on desktop and
a bottom sheet on phones. Recipe timing, materials, byproducts and reusable
prerequisites share that surface with material connections and TW conversion.
Stock refreshes preserve the selected item; Escape restores the original action.
Nested Trade Desk dialogs return focus to their material trigger.

All nine public routes have one shared page heading and description, followed by
the same component scale. Shipyard uses compact division tabs, selection cards,
material metrics and prerequisite panels. Production highlights material-covered
output. Logistics highlights the lowest priced offer in each commodity channel.
Price Check leads with estimated hourly profit next to each commodity name.
On phones, search and profit targets appear above the offers. The Filters panel
contains sort, quantity and hauler controls. The Overview station card uses a
steel border and a thin brass accent. Calculator uses the same form controls,
summary strips, quote flow and comparison surfaces.
Inventory History reads the public RHW quantity archive on demand. The 7-day
and 30-day views show the first and last recorded values for each commodity.
Gaps remain visible when samples are missing.
Forum editor, generated-code controls, drafts, sender cards and their editor use
readable Barlow labels and common actions. The preview's TO line opens the To ·
Recipient field in the editor. The salutation below it can use the recipient's
name. The crest, location and subject lead the forum
letter, with dispatch details above the body and the lily and motto below the
signature. Tools, Backup, System and Discovery use matching inner
cards and separators, rather than only matching outer dialog backgrounds.

Layout responds to available workspace width: Calculator and Forum use container
queries so the desktop sidebar cannot squeeze their columns. The packaged browser
suite covers every public route at nine widths, including Backup and Senders.
