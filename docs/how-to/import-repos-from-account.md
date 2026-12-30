# Importing Repositories from an Account

Add a GitHub account, read its starred or watched list, and add many of those repositories to a dock in one run — or narrow the repository list to what the account has starred or watched.

## Add an Account

Open **Settings**, go to the **Sync** tab, and find the **Accounts** section below the platform tokens. Paste the account's personal access token and click **Add and verify**. GitHub is the platform with an account implementation today; with a single platform there is no platform selector.

The token needs at least the read permissions *Starring* and *Watching* — the button sends the token to the platform first and asks who it belongs to, then whether it may read both lists; only when all three answers are in is the account stored. Adding the same login again (for example with a refreshed token) updates its token and profile instead of creating a second account. A token the platform rejected, or one without the two permissions, is reported as an error and cleared from the form; every other failure keeps the input, because the same token is worth another attempt.

Every account row carries the login, the platform, and the time it was last verified, with two actions:

| Action | Behavior |
|--------|----------|
| **Verify again** | Repeats the three checks of an add and refreshes the profile and the "Verified {time}" line. When the platform refuses, the stored token and profile stay as they are |
| **Remove account** | Asks for confirmation, then deletes the account's token and its saved starred and watched lists. Repositories that were already added to a dock are kept |

Accounts are saved the moment an action is done — they take no part in the **Save All** flow of the settings page.

### Where the token is stored

The account token is stored server-side, in RepoHarbor's database, and never appears anywhere else: it is sent only in the body of the add request, no API response contains it, and the server masks it in its logs. See [Settings Reference](../reference/settings.md#platform-accounts) for how accounts relate to the platform tokens above them.

## Import into a Dock

The **Import from account** button opens the dialog from two places: the toolbar of the repositories page, and the toolbar of a dock's page — the dialog then starts with that dock selected. Either way the dock can be changed inside the dialog.

Choose an **Account**, one of its lists (**Starred** or **Watched**), and a **Dock**. The state of every row is computed against that dock.

### Fetch the list on demand

Nothing is fetched automatically — RepoHarbor never reads a list from the platform on its own, and the scheduler has nothing to do with accounts. A list that was never fetched shows **Not fetched yet** with a **Fetch list** button; afterwards the dialog shows **Last fetched: {time}** with **Refresh list**. A fetch reads every page of the list (at most 100 pages of 100 entries) and replaces the whole snapshot in one go. A fetch that fails — a page that errors, or the 60-second budget running out — leaves the previous snapshot untouched.

A list longer than the 100-page limit is marked incomplete: the dialog warns that only its first part is available, and repositories beyond the limit are part of neither the import nor the account filter.

### The states of a row

| State | Meaning |
|-------|---------|
| **Not in library** | RepoHarbor does not hold this repository yet — it is created when imported |
| **In this dock** | The repository is already in the chosen dock; the row cannot be ticked, because adding it again would be a conflict |
| **In another dock** | The repository is in a different dock. The import never moves a repository between docks, so "Add all to dock" skips it; the row can still be ticked to add it to this dock as well |
| **In no dock** | The repository is in the library but in no dock |

The chips above the table count the whole list in these states — the counts follow the whole list, not the search term or the view. The view can be switched between **All** and **Only repositories that can be added** (the rows **Not in library** and **In no dock**).

The search box filters the rows by name once typing pauses. The pager moves through the rows that were read, 50 per page; the next page is read from the server only once you get to it ("{loaded} of {total} loaded").

### What is ticked by default

When a list is first shown, the rows **Not in library** and **In no dock** are ticked — the ones an import would add. The rows already in this dock are not tickable, the rows in another dock are tickable but not ticked. New pages load with the same rule as they appear. After a run has ended, or after another account, list or dock is chosen, nothing is ticked, because every earlier tick described rows that have changed since.

### Create default sync items

The switch **Create default sync items for the repositories added to the dock** is on by default. It applies to repositories that have no sync item in this dock yet, and the created item uses the repository's default branch as the platform reports it (`main`, `master`, `develop`, …); without a usable branch the item falls back to `main`. Turning the switch off adds the repositories to the dock without creating any sync item.

### Add selected, or add all

**Add selected to dock** adds the ticked rows. Each row costs one or two requests: a repository that is **Not in library** is created first, then added to the dock.

**Add all to dock** asks for confirmation and then adds every row of the whole list that can be added — the rows **Not in library** and **In no dock**. Neither the search term nor the "Only repositories that can be added" view narrows it, and rows **In another dock** are excluded on purpose. The confirmation shows the two counts by name and states the exclusion; on an incomplete list it also warns that repositories beyond the limit are not part of the import. Before the first request is sent, the whole list is read again from the server, with its own progress line ("Reading the whole list: {loaded} of {total}") — a read that fails adds nothing.

The rows are added through a queue: a few requests at a time, in order, each row showing **Not processed**, **Adding…**, **Added**, or **Failed** with its reason. When the run ends with failures, the line sums them up ("{succeeded} added, {failed} failed.") and **Retry failed** sends the failed rows again. **Stop** ends the run on purpose — rows still in flight return to **Not processed**, and rows never started are not sent.

## Why "Add all" needs the page kept open

The run is driven by the open page: the queue lives in the browser, and each row is a request from the browser to RepoHarbor. While a run is in progress the dialog cannot be lost to a stray click — Escape, the backdrop and the Cancel button are all inert; **Stop** ends it on purpose. Reloading or leaving the page — the browser warns before it unloads — also stops it: rows in flight return to **Not processed** and nothing further is sent. What already finished stays finished, so a run that ended with failures keeps the dialog open for **Retry failed**; keep the page open until the progress line reports the end.

Large imports are also slower when RepoHarbor is used over the network: the server rate-limits every client that is not on the same machine to 120 requests per 60 seconds, and each imported repository costs one or two of them. The queue is not failed by this — it pauses for 60 seconds with a countdown ("RepoHarbor is limiting the rate of requests. The import continues in {seconds} seconds."), and continues on its own once the wait is over. Accessed from the same machine (localhost), no rate limit applies.

## Filter the Repository List by an Account

The repositories page has an account filter above the table. Pick an **Account** — the first choice starts with its **Starred** list — and switch between **Starred** and **Watching**; **All accounts** clears the filter. Choosing another account keeps the list that was chosen.

The filter works on the saved snapshot, so it never calls the platform by itself. A list that was never fetched says so ("This list has not been fetched yet, so the filter cannot be applied.") and offers **Fetch now**, which fetches it and applies the filter to the fresh snapshot; the same button re-fetches an outdated one. The filter narrows the repositories that are in the library — a starred repository RepoHarbor does not hold is not invented for the list.

The choice lives in the URL, so it survives a refresh and a shared link carries it. When the other filters of the page leave nothing, the empty state says so and offers **Clear filters**, which clears the status, the search, the account filter, the fleet filter and the size range at once.

## Timeouts and Rate Limits

| Situation | Behavior |
|-----------|----------|
| A fetch runs long | One account request to the platform is given 10 s to connect and 20 s in total; a whole-list fetch has a 60-second budget. A timeout fails the request with a timeout error and keeps the previous snapshot |
| The platform throttles the account | The failure names the wait when the platform announced one ("The platform is rate limiting this account. Retry in about {seconds} seconds."); lists cannot be re-read faster than the platform allows |
| RepoHarbor throttles the browser | 120 requests per 60 seconds per client that is not on the same machine — the import queue pauses 60 s and continues on its own (see above) |
| Two account operations collide | Adding, verifying, syncing and deleting run one at a time; a second one waits up to 10 s and then answers "Another account operation is still running, please retry shortly" without doing anything |

## Accounts, Tokens and Your Data

- **Account token vs platform token:** the account token belongs to one login and serves only to read its starred and watched lists. The platform token (Settings → Sync, above the accounts) is the credential RepoHarbor itself uses for everything else — mirroring repositories, checking releases, classifying them. Neither is used in place of the other.
- **Private repositories:** a starred private repository is imported like any other, but its later syncs run with the platform token — an account token never authenticates a sync. The platform token needs access to the repository for it to sync.
- **Configuration export:** accounts, their tokens and their saved lists are not part of the configuration export; importing a configuration on another installation brings no account along.
- **Factory reset:** a reset deletes every account together with its token and its lists.

New to the feature, the repositories page offers a one-stop guided tour on the **Import from account** button. It appears automatically at most once; automatic tours can be turned off under Settings → General → **Help & guidance**.

## Related Docs

- [Settings Reference](../reference/settings.md) — the Accounts section of the settings page
- [API Reference](../reference/api.md) — the platform account endpoints
- [Error Reference](../reference/errors.md) — the account error codes
- [Advanced Sync Options](advanced-sync-options.md) — exclude patterns, path overrides, proxy
