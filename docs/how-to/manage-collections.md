# Managing Fleets (Collections)

Group repositories by topic with fleets: nested, many-to-many tags that organize the library without touching a single file. This guide covers the two entry points, adding and removing repositories, filtering by a fleet, the fleet center page, the fleet settings, the error messages and the limits.

## Fleets versus Docks

A **dock** is a berth: it decides *where* a repository's files live (its root path and naming strategy), and editing a dock or moving a sync item to another dock can migrate files. A **fleet** is a register: it decides *which repositories belong together* — by topic, project or team — and nothing else. As the repositories page puts it: **"Fleets only tag repositories; no files are ever moved."**

| | Dock | Fleet |
|---|---|---|
| Answers | Where do the files live? | Which repositories belong together? |
| Structure | Flat list | Nested tree, up to 10 levels |
| Repository relation | Through sync items — one sync item belongs to one dock | Direct membership, many-to-many — a repository can be in any number of fleets |
| Moves files? | Yes — editing a dock or moving a sync item may migrate files | **Never** — creating, renaming, moving or deleting a fleet, and adding or removing members, send no sync and touch no file |

Two things follow from this:

- A drop has two meanings. Drop a repository row on a **fleet tree node** and it is tagged, i.e. added to that fleet; drop it on the **DockBar** at the bottom of the window and it is moved between docks, which may migrate files (see [Move Sync Item](move-sync-item.md)). The fleet tree carries the reminder **"Repositories dropped here are only tagged, never moved."**
- A repository that belongs to no fleet is normal. Every repository added by URL or imported from an account starts out that way, and **All repositories** always lists everything.

## Two Entry Points

| Entry point | Where | Best for |
|---|---|---|
| Fleet panel | A collapsible column left of the repository table on the **Repositories** page; the collapsed state is remembered per browser | Filtering the list while browsing, tagging rows in passing |
| Fleet center | **Fleets** in the sidebar's **Management** group (`/collections`) | Building the fleet tree, reading a fleet's metrics, working on its members in bulk |

Both show the same fleet tree with the same create, rename, delete and drag behavior, so the steps below apply to either. The panel can be hidden under Settings → General → **Fleet** (see [Fleet Settings](#fleet-settings)); the fleet center and the sidebar entry stay available either way.

## Create, Nest, Rename and Delete Fleets

### Create a fleet

1. Click **+** (**New fleet**) in the header of the fleet panel, or of the fleet center's tree column, for a root fleet. To create a fleet under an existing one, open that node's **⋯** menu and choose **New sub-fleet**.
2. Type a name and press Enter or click **Confirm**.

The fleet appears in the tree at once. A name is 1–64 characters after trimming and must be unique among its siblings, ignoring case — `Firmware` and `firmware` under the same parent are a clash. Nesting is limited to 10 levels, the root counting as level 0; beyond that **New sub-fleet** is refused with "Fleets cannot be nested more than 10 levels deep."

### Nest and reorder by dragging

Drag a fleet node onto another node. Dropped on a sibling — a fleet with the same parent — it takes that sibling's slot and lands in front of it; dropped on any other node, it becomes that fleet's sub-fleet (appended after its existing sub-fleets) and reports **Moved into "{name}"**. A fleet cannot be dropped onto itself or onto one of its own sub-fleets — the tree refuses it up front with "A fleet cannot be dropped into itself or one of its sub-fleets."

### Rename a fleet

Double-click a node, or choose **Rename** in its **⋯** menu. Press Enter, or click elsewhere, to commit; Escape cancels. An empty or unchanged name sends nothing. The sibling-uniqueness rule applies to renames as well: a clash reports "A fleet with this name already exists at this level. Choose another name."

### Delete a fleet

Choose **Delete** in a node's **⋯** menu. The **Delete fleet** dialog names the fleet and spells out what happens: **"Sub-fleets will move up one level and their member relations will be removed. Repositories and files are not affected."** Click **Confirm** to delete.

Deleting a fleet never touches a repository: its sub-fleets move up one level, its member relations are released, and the repositories stay in the library — and in every other fleet they belong to. A filter on the deleted fleet is cleared.

## Add Repositories to a Fleet

A repository can be in any number of fleets. Nothing asks for a single "owning" fleet, and adding a repository to a second fleet changes nothing about the first. There are four ways to add:

| Way | How |
|---|---|
| Drag rows onto the tree | Drag one repository row onto a fleet node. To add several at once, tick their checkboxes first and drag one of the ticked rows — the drag image shows "{count} repositories" and all of them land in the fleet. Dragging an unticked row adds that repository alone |
| Batch toolbar | Tick rows and click **Add to Fleet…** |
| Repository drawer | Click a repository name to open its drawer; in the **Fleets** row click **Add to fleet** |
| The "Add to fleet" picker | The dialog the toolbar and the drawer open. It shows "{count} repositories selected", lists every fleet with its member count, narrows the list through the **Search fleets** box, and adds on a click. **Create & add** creates a new root-level fleet from the name field below the list and adds the repositories to it in one go |

Every way reports the outcome:

- One repository: **Added to "{name}"**, or **Already in "{name}"** when it was a member.
- Several repositories: **Added {added} repositories ({skipped} already members)**.
- A failure shows the error copy listed under [Error Messages](#error-messages). An add is all-or-nothing: a repository that no longer exists refuses the whole batch, and nothing is added.

The number beside each node is the fleet's direct member count; hovering over it shows "Direct members: {direct} · with sub-fleets: {recursive}".

## Filter the Repository List by a Fleet

Click a fleet node — in the repositories page's panel or in the fleet center's tree — to narrow the list to that fleet's members.

- The choice lives in the URL as `collection=<id>`, so it survives a refresh and a shared link carries it.
- It combines with the page's other filters: status, search, dock, size range and account filter all narrow together.
- The filter row above the table shows the fleet as a chip; its **×** (**Clear fleet filter**) or the **All repositories** row at the top of the tree returns to every repository. **Clear filters** in the filtered-empty state clears it as well.
- A fleet named in a URL that no longer exists is cleared with the notice "This fleet no longer exists; the filter was cleared."
- By default the filter includes the members of all sub-fleets. Turn off **Include sub-fleets when filtering by a fleet** (Settings → General → Fleet) to list a fleet's direct members only.

The fleet filter exists on the Repositories page and in the fleet center only — the sync-item, dock, dashboard and storage pages do not filter by fleet.

## Remove from a Fleet versus Delete a Repository

Three things are separate: a repository's **membership** in a fleet (pure metadata), its **sync assets** (sync items, task records and the local files), and the **repository record** in the library.

**Removing a repository from a fleet only ever removes the membership.** No sync item, task record or file is deleted — not even when the repository leaves its last fleet, since "in no fleet" is a normal state. Remove repositories through:

- the **×** of a fleet chip in the repository drawer (**Remove from fleet**);
- **Remove from Fleet** in the batch toolbar, shown while a fleet filter is active on the repositories page or a fleet is selected in the fleet center — the ticked rows leave that fleet.

A removal reports **Removed {count} repositories from "{name}"**.

By default a removal happens at once. To be asked first, set **Default when removing from a fleet** to **Ask every time** (Settings → General → Fleet). The **Remove from fleet?** dialog then describes what will happen — "{count} repositories will be removed from "{name}" only. Nothing is deleted: repositories, sync items and files stay untouched." — and offers **Remove only**, **Cancel**, or **View delete options**, which only opens a delete confirmation and deletes nothing yet: for a single repository, the **Delete Repository** dialog described next, with its "Removed from {count} fleets" preview; for several repositories, the established batch delete confirmation. Nothing is ever deleted silently.

**Deleting a repository is a separate, explicit action** — the row's delete action, or **Delete** in the batch toolbar, on either page. Its **Delete Repository** dialog previews what goes with the repository: its sync items and local files, its task records, its size, and — when the repository belongs to any fleet — the line **Removed from {count} fleets**. The checkbox **Also delete local files** decides whether the files go too. Deleting a fleet never opens this dialog.

## Use the Fleet Center

Open **Fleets** under **Management** in the sidebar. The page title is the selected fleet's name, or **Fleets** when none is selected, with a breadcrumb through its parent fleets.

### The metrics bar

Selecting a fleet shows its metrics. They cover the whole subtree — the fleet and all its sub-fleets. **All repositories** shows no metrics.

| Metric | Meaning |
|---|---|
| **Members** | "Direct {direct} · with sub-fleets {recursive}" — the direct member count and the count over the whole subtree |
| **Storage** | The total local size of the member repositories |
| **Sync health** | One colored dot and count per state: Synced (green), Failed (red), In progress (blue), Paused and Other (grey). Every member repository counts in exactly one state — failed takes precedence over in progress, which takes precedence over paused, which takes precedence over synced; repositories never synced, only partly synced, or without sync items count as Other |
| **Last Synced** | How long ago the most recent sync among the members' sync items ran, or **Never synced** |

When the metrics cannot be read, the bar shows **Failed to load fleet metrics** with a **Retry** button; the member list below keeps working.

### The member grid

The grid lists the selected fleet's members — headed "Members ({count})" — or every repository under **All repositories**, in the familiar repository table: sortable columns, hover actions (sync/stop, pause/resume, delete) and checkboxes that open the batch toolbar with **Sync**, **Pause**, **Resume**, **Add to Fleet…**, **Remove from Fleet** and **Delete**. Clicking a member's name opens its repository drawer on the Repositories page. Dragging a member row onto another fleet in the tree adds it to that fleet as well.

With no fleet yet, the page shows **No fleets yet** with a **New fleet** button and the reminder "Fleets only tag repositories; no files are ever moved." A fleet without members shows **No members yet** and suggests dragging repositories onto the fleet tree or selecting rows and choosing **Add to Fleet…**.

## Fleet Settings

Settings → General → **Fleet**, a separate block below the other general settings. Each control saves immediately; there is no Save All step for them.

| Setting | Default | Effect |
|---|---|---|
| **Default when removing from a fleet** | Remove only | Whether removing from a fleet happens at once or asks first; either way removal never deletes anything |
| **Show fleet panel on the repositories page** | On | Shows or hides the fleet panel; the fleet center and the sidebar entry are unaffected |
| **Include sub-fleets when filtering by a fleet** | On | Whether clicking a fleet — in the panel or in the fleet center — also lists the members of its sub-fleets |

The three settings are not part of the configuration export; a full import resets them to their defaults (see [Limits and Planned Features](#limits-and-planned-features)).

## Error Messages

| Message | Cause | What to do |
|---|---|---|
| "A fleet with this name already exists at this level. Choose another name." | Two siblings share a name, ignoring case | Choose another name, or create the fleet under a different parent |
| "Fleets cannot be nested more than 10 levels deep." | The tree is at its depth limit | Create the fleet at a shallower level |
| "A fleet cannot be moved under itself or one of its descendants." | A move would make a fleet its own ancestor | Drop it somewhere else |
| "This fleet no longer exists. Refresh the list and try again." | The fleet was deleted in the meantime | Refresh the page; a filter on that fleet is cleared automatically |
| "The parent fleet no longer exists. Refresh the list and try again." | The target parent fleet was deleted in the meantime | Refresh the page and retry |
| "One of the repositories no longer exists. Refresh the list and try again." | An add named a repository that was deleted; nothing was added | Refresh the page and select again |
| "Up to 100 repositories can be added or removed at once. Split the selection and retry." | More than 100 repositories in one add or removal | Work in batches of at most 100 |

## Limits and Planned Features

- **Hierarchy:** up to 10 levels; names of 1–64 characters, unique among siblings ignoring case.
- **Batch size:** at most 100 repositories per add or removal.
- **Configuration export:** fleets — the tree, the memberships and the three fleet settings — are not part of a configuration. A full import rebuilds the repository table, which clears every membership (the fleet tree itself is kept) and resets the three settings to their defaults; an incremental import leaves the settings untouched. A factory reset deletes every fleet. See [Config Import/Export](config-import-export.md) and the [Settings Reference](../reference/settings.md#fleets).
- **Not available yet:** fleets do not filter the sync-item, dock, dashboard or storage pages; repository rows carry no fleet badge; members have no order inside a fleet; a fleet and a dock cannot be converted into each other.
- **Planned, not implemented:** **Buoys** — automatic, suggestion-style topic tags that are adopted in batches and never rewrite a fleet (Phase 2) — and the Phase 1b candidates: a fleet list on the storage statistics page, a fleet-health card on the dashboard, quick actions in the fleet center header, an "Add to fleet" action on the add-repository toast and a `g f` shortcut.

## Related Docs

- [Domain Model](../explanation/domain-model.md#collection-fleet) — the Collection entity and its place beside Dock, SyncItem and GitRepository
- [Design Philosophy](../explanation/design-philosophy.md#metaphor-system) — the fleet and buoy metaphors
- [Settings Reference](../reference/settings.md#fleets) — the fleet settings and their export behavior
- [API Reference](../reference/api.md#collections-fleets) — the collections endpoints and fleet stats
- [Error Reference](../reference/errors.md#collection-error-codes) — the collection error codes
- [Move Sync Item](move-sync-item.md) — what a drop on the DockBar does
- [Edit Dock](edit-dock.md) — when editing a dock migrates files
