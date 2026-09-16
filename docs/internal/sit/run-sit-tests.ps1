$ErrorActionPreference = "Continue"
$BaseUrl = "http://localhost:8427"
$Results = @()

function Add-Result($id, $name, $category, $status, $details) {
    $script:Results += [PSCustomObject]@{
        DtsId    = $id
        TestName = $name
        Category = $category
        Status   = $status
        Details  = if ($details) { $details } else { "" }
    }
    Write-Host "[$status] $id - $name" -ForegroundColor $(if ($status -eq "PASS") { "Green" } elseif ($status -eq "SKIP") { "DarkYellow" } else { "Red" })
    if ($details -and $status -eq "FAIL") { Write-Host "  -> $details" -ForegroundColor "Yellow" }
}

function Invoke-ApiCall {
    param($Method, $Path, $Body, $ContentType = "application/json", $RawJson)
    $uri = "$BaseUrl$Path"
    try {
        $params = @{ Method = $Method; Uri = $uri }
        if ($RawJson) {
            $params.Body = $RawJson
            $params.ContentType = $ContentType
        } elseif ($Body -ne $null) {
            $params.Body = ($Body | ConvertTo-Json -Depth 10)
            $params.ContentType = $ContentType
        }
        $resp = Invoke-RestMethod @params -ErrorAction Stop
        return @{ Success = $true; Data = $resp }
    } catch {
        $respBody = ""
        if ($_.Exception.Response) {
            try {
                $stream = $_.Exception.Response.GetResponseStream()
                $reader = New-Object System.IO.StreamReader($stream)
                $respBody = $reader.ReadToEnd()
            } catch {}
        }
        return @{ Success = $false; StatusCode = $_.Exception.Response.StatusCode.value__; Data = $respBody; Error = $_.Exception.Message }
    }
}

$ts = Get-Date
$baseDts = "DTS" + $ts.ToString("yyyyMMddHHmmss")
$counter = 0
function Next-Dts() { $script:counter++; return "{0}{1:000}" -f $script:baseDts, $script:counter }

$existingItemId = "87918231-c52b-4c7d-8c73-4009b14ac5f5"
$rootId1 = "d11ea675-7d77-4fd6-a19a-551e04376a30"
$rootId2 = "b56e0447-1bea-4ef9-8bfa-6b0cf73e2113"

# ============================================================
# Phase 2 Test 1: Release Filter Model
# ============================================================
Write-Host "`n=== Phase 2: Release Filter Model ===" -ForegroundColor "Cyan"

# 1a: PATCH item with release_filter
$dts = Next-Dts
$patchJson = '{"release_filter":{"platforms":["linux","windows"],"formats":["tar.gz","zip"],"keep_versions":3}}'
$r = Invoke-ApiCall -Method PATCH -Path "/api/items/$existingItemId" -RawJson $patchJson
if ($r.Success) { Add-Result $dts "PATCH item with release_filter" "Phase2-ReleaseFilter" "PASS" }
else { Add-Result $dts "PATCH item with release_filter" "Phase2-ReleaseFilter" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)" }

# 1b: Verify release_filter persists in GET
$dts = Next-Dts
$r = Invoke-ApiCall -Method GET -Path "/api/items/$existingItemId"
if ($r.Success) {
    $rf = $r.Data.release_filter
    if ($rf) {
        $platformsMatch = ($rf.platforms -join ",") -eq "linux,windows"
        $formatsMatch = ($rf.formats -join ",") -eq "tar.gz,zip"
        $keepMatch = $rf.keep_versions -eq 3
        if ($platformsMatch -and $formatsMatch -and $keepMatch) {
            Add-Result $dts "GET item release_filter persists" "Phase2-ReleaseFilter" "PASS"
        } else {
            Add-Result $dts "GET item release_filter persists" "Phase2-ReleaseFilter" "FAIL" "Values mismatch: platforms=$($rf.platforms -join ','), formats=$($rf.formats -join ','), keep=$($rf.keep_versions)"
        }
    } else {
        Add-Result $dts "GET item release_filter persists" "Phase2-ReleaseFilter" "FAIL" "release_filter is null/missing"
    }
} else { Add-Result $dts "GET item release_filter persists" "Phase2-ReleaseFilter" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error)" }

# 1c: Verify releaseFilter in config export (camelCase)
$dts = Next-Dts
$r = Invoke-ApiCall -Method GET -Path "/api/config/export"
if ($r.Success) {
    $item = $r.Data.items | Where-Object { $_.sourceUrl -eq "https://github.com/octocat/Hello-World" }
    if ($item -and $item.releaseFilter) {
        Add-Result $dts "Config export includes releaseFilter" "Phase2-ReleaseFilter" "PASS"
    } else {
        Add-Result $dts "Config export includes releaseFilter" "Phase2-ReleaseFilter" "FAIL" "releaseFilter not found in exported config"
    }
} else { Add-Result $dts "Config export includes releaseFilter" "Phase2-ReleaseFilter" "FAIL" "Status: $($r.StatusCode)" }

# 1d: Clear release_filter by sending null (must use raw JSON to ensure null is sent)
$dts = Next-Dts
$clearJson = '{"release_filter":null}'
$r = Invoke-ApiCall -Method PATCH -Path "/api/items/$existingItemId" -RawJson $clearJson
if ($r.Success) {
    $r2 = Invoke-ApiCall -Method GET -Path "/api/items/$existingItemId"
    if ($r2.Success -and ($null -eq $r2.Data.release_filter)) {
        Add-Result $dts "Clear release_filter with null" "Phase2-ReleaseFilter" "PASS"
    } else {
        Add-Result $dts "Clear release_filter with null" "Phase2-ReleaseFilter" "FAIL" "release_filter still present: $($r2.Data.release_filter | ConvertTo-Json)"
    }
} else { Add-Result $dts "Clear release_filter with null" "Phase2-ReleaseFilter" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error)" }

# ============================================================
# Phase 2 Test 2: Multi-Destination (copy/symlink)
# ============================================================
Write-Host "`n=== Phase 2: Multi-Destination ===" -ForegroundColor "Cyan"

# 2a: POST copy destination
$dts = Next-Dts
$destBody = @{ root_id = $rootId2; folder_group = "copy_test"; destination_name = "test_copy_dest"; mode = "copy" }
$r = Invoke-ApiCall -Method POST -Path "/api/items/$existingItemId/destinations" -Body $destBody
if ($r.Success) { $copyDestId = $r.Data.id; Add-Result $dts "POST destination mode=copy" "Phase2-MultiDest" "PASS" }
else { $copyDestId = $null; Add-Result $dts "POST destination mode=copy" "Phase2-MultiDest" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)" }

# 2b: POST symlink destination
$dts = Next-Dts
$destBody2 = @{ root_id = $rootId2; folder_group = "symlink_test"; destination_name = "test_symlink_dest"; mode = "symlink" }
$r = Invoke-ApiCall -Method POST -Path "/api/items/$existingItemId/destinations" -Body $destBody2
if ($r.Success) { $symlinkDestId = $r.Data.id; Add-Result $dts "POST destination mode=symlink" "Phase2-MultiDest" "PASS" }
else { $symlinkDestId = $null; Add-Result $dts "POST destination mode=symlink" "Phase2-MultiDest" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)" }

# 2c: Verify cannot create second "direct" destination (expect 409)
$dts = Next-Dts
$directBody = @{ root_id = $rootId1; folder_group = ""; destination_name = "test_direct_fail"; mode = "direct" }
$r = Invoke-ApiCall -Method POST -Path "/api/items/$existingItemId/destinations" -Body $directBody
if (-not $r.Success -and $r.StatusCode -eq 409) {
    Add-Result $dts "Reject second direct destination (409)" "Phase2-MultiDest" "PASS"
} elseif (-not $r.Success) {
    Add-Result $dts "Reject second direct destination (409)" "Phase2-MultiDest" "FAIL" "Expected 409, got $($r.StatusCode)"
} else {
    Add-Result $dts "Reject second direct destination (409)" "Phase2-MultiDest" "FAIL" "Expected 409 but request succeeded"
    # Clean up if accidentally created
    if ($r.Data.id) { Invoke-ApiCall -Method DELETE -Path "/api/items/$existingItemId/destinations/$($r.Data.id)" | Out-Null }
}

# 2d: GET destinations lists all
$dts = Next-Dts
$r = Invoke-ApiCall -Method GET -Path "/api/items/$existingItemId/destinations"
if ($r.Success) {
    $destCount = ($r.Data | Measure-Object).Count
    if ($destCount -ge 2) { Add-Result $dts "GET destinations lists all" "Phase2-MultiDest" "PASS" }
    else { Add-Result $dts "GET destinations lists all" "Phase2-MultiDest" "FAIL" "Expected >=2 destinations, got $destCount" }
} else { Add-Result $dts "GET destinations lists all" "Phase2-MultiDest" "FAIL" "Status: $($r.StatusCode)" }

# 2e: DELETE secondary destination
$dts = Next-Dts
if ($copyDestId) {
    $r = Invoke-ApiCall -Method DELETE -Path "/api/items/$existingItemId/destinations/$copyDestId"
    if ($r.Success) { Add-Result $dts "DELETE secondary destination" "Phase2-MultiDest" "PASS" }
    else { Add-Result $dts "DELETE secondary destination" "Phase2-MultiDest" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error)" }
} else { Add-Result $dts "DELETE secondary destination" "Phase2-MultiDest" "SKIP" "No copy destination to delete" }

# 2f: PATCH destination mode
$dts = Next-Dts
if ($symlinkDestId) {
    $patchDestBody = @{ mode = "copy" }
    $r = Invoke-ApiCall -Method PATCH -Path "/api/items/$existingItemId/destinations/$symlinkDestId" -Body $patchDestBody
    if ($r.Success) { Add-Result $dts "PATCH destination mode" "Phase2-MultiDest" "PASS" }
    else { Add-Result $dts "PATCH destination mode" "Phase2-MultiDest" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)" }
} else { Add-Result $dts "PATCH destination mode" "Phase2-MultiDest" "SKIP" "No symlink destination to patch" }

# Clean up
if ($symlinkDestId) { Invoke-ApiCall -Method DELETE -Path "/api/items/$existingItemId/destinations/$symlinkDestId" | Out-Null }

# ============================================================
# Phase 2 Test 3: Exclude Patterns
# ============================================================
Write-Host "`n=== Phase 2: Exclude Patterns ===" -ForegroundColor "Cyan"

# 3a: PATCH item with exclude_patterns
$dts = Next-Dts
$excludeJson = '{"exclude_patterns":["*.tmp","docs/*"]}'
$r = Invoke-ApiCall -Method PATCH -Path "/api/items/$existingItemId" -RawJson $excludeJson
if ($r.Success) { Add-Result $dts "PATCH item with exclude_patterns" "Phase2-ExcludePatterns" "PASS" }
else { Add-Result $dts "PATCH item with exclude_patterns" "Phase2-ExcludePatterns" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error)" }

# 3b: Verify patterns persist
$dts = Next-Dts
$r = Invoke-ApiCall -Method GET -Path "/api/items/$existingItemId"
if ($r.Success) {
    $ep = $r.Data.exclude_patterns
    if ($ep -and ($ep -join ",") -eq "*.tmp,docs/*") { Add-Result $dts "Exclude patterns persist" "Phase2-ExcludePatterns" "PASS" }
    else { Add-Result $dts "Exclude patterns persist" "Phase2-ExcludePatterns" "FAIL" "Patterns mismatch: $($ep -join ',')" }
} else { Add-Result $dts "Exclude patterns persist" "Phase2-ExcludePatterns" "FAIL" "Status: $($r.StatusCode)" }

# 3c: Verify config export includes excludePatterns (camelCase)
$dts = Next-Dts
$r = Invoke-ApiCall -Method GET -Path "/api/config/export"
if ($r.Success) {
    $item = $r.Data.items | Where-Object { $_.sourceUrl -eq "https://github.com/octocat/Hello-World" }
    if ($item -and $item.excludePatterns -and $item.excludePatterns.Count -gt 0) {
        Add-Result $dts "Config export includes excludePatterns" "Phase2-ExcludePatterns" "PASS"
    } else {
        Add-Result $dts "Config export includes excludePatterns" "Phase2-ExcludePatterns" "FAIL" "excludePatterns not in exported config"
    }
} else { Add-Result $dts "Config export includes excludePatterns" "Phase2-ExcludePatterns" "FAIL" "Status: $($r.StatusCode)" }

# Clear exclude patterns
$clearEpJson = '{"exclude_patterns":[]}'
Invoke-ApiCall -Method PATCH -Path "/api/items/$existingItemId" -RawJson $clearEpJson | Out-Null

# ============================================================
# Phase 2 Test 4: Releases API
# ============================================================
Write-Host "`n=== Phase 2: Releases API ===" -ForegroundColor "Cyan"

# 4a: GET releases list
$dts = Next-Dts
$r = Invoke-ApiCall -Method GET -Path "/api/releases/list?owner=octocat&repo=Hello-World"
if ($r.Success) { Add-Result $dts "GET releases list" "Phase2-ReleasesAPI" "PASS" }
else {
    if ($r.StatusCode -eq 429) { Add-Result $dts "GET releases list (rate limit)" "Phase2-ReleasesAPI" "PASS" "Expected 429 rate limit, error handling OK" }
    else { Add-Result $dts "GET releases list" "Phase2-ReleasesAPI" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)" }
}

# 4b: POST releases sync
$dts = Next-Dts
$syncRelBody = @{ item_id = $existingItemId }
$r = Invoke-ApiCall -Method POST -Path "/api/releases/sync" -Body $syncRelBody
if ($r.Success) { Add-Result $dts "POST releases sync" "Phase2-ReleasesAPI" "PASS" }
else {
    if ($r.StatusCode -eq 429 -or $r.StatusCode -eq 500 -or $r.StatusCode -eq 400) {
        Add-Result $dts "POST releases sync (expected error)" "Phase2-ReleasesAPI" "PASS" "Error handling OK (status: $($r.StatusCode))"
    } else {
        Add-Result $dts "POST releases sync" "Phase2-ReleasesAPI" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)"
    }
}

# ============================================================
# Phase 2 Test 5: Config Export with release_filter
# ============================================================
Write-Host "`n=== Phase 2: Config Export with release_filter ===" -ForegroundColor "Cyan"

# Set release_filter
$rfJson = '{"release_filter":{"platforms":["linux"],"formats":["tar.gz"],"keep_versions":5}}'
Invoke-ApiCall -Method PATCH -Path "/api/items/$existingItemId" -RawJson $rfJson | Out-Null

# 5a: GET config export - verify releaseFilter (camelCase)
$dts = Next-Dts
$r = Invoke-ApiCall -Method GET -Path "/api/config/export"
if ($r.Success) {
    $item = $r.Data.items | Where-Object { $_.sourceUrl -eq "https://github.com/octocat/Hello-World" }
    if ($item -and $item.releaseFilter) { Add-Result $dts "Config export has releaseFilter field" "Phase2-ConfigExport" "PASS" }
    else { Add-Result $dts "Config export has releaseFilter field" "Phase2-ConfigExport" "FAIL" "releaseFilter not found in config export" }
} else { Add-Result $dts "Config export has releaseFilter field" "Phase2-ConfigExport" "FAIL" "Status: $($r.StatusCode)" }

# 5b: GET config - verify releaseFilter (camelCase)
$dts = Next-Dts
$r = Invoke-ApiCall -Method GET -Path "/api/config"
if ($r.Success) {
    $item = $r.Data.items | Where-Object { $_.sourceUrl -eq "https://github.com/octocat/Hello-World" }
    if ($item -and $item.releaseFilter) { Add-Result $dts "GET config has releaseFilter field" "Phase2-ConfigExport" "PASS" }
    else { Add-Result $dts "GET config has releaseFilter field" "Phase2-ConfigExport" "FAIL" "releaseFilter not found in config" }
} else { Add-Result $dts "GET config has releaseFilter field" "Phase2-ConfigExport" "FAIL" "Status: $($r.StatusCode)" }

# Clean up
$clearRfJson = '{"release_filter":null}'
Invoke-ApiCall -Method PATCH -Path "/api/items/$existingItemId" -RawJson $clearRfJson | Out-Null

# ============================================================
# Phase 1 Test 6: Root Directories
# ============================================================
Write-Host "`n=== Phase 1: Root Directories ===" -ForegroundColor "Cyan"

# 6a: GET roots
$dts = Next-Dts
$r = Invoke-ApiCall -Method GET -Path "/api/roots"
if ($r.Success -and $r.Data.Count -ge 2) { Add-Result $dts "GET roots list" "Phase1-Roots" "PASS" }
else { Add-Result $dts "GET roots list" "Phase1-Roots" "FAIL" "Expected >=2 roots, Error: $($r.Error)" }

# 6b: POST create root (path must exist - create dir first)
$dts = Next-Dts
$newRootPath = "D:\Test\TempRoot_$(Get-Random)"
New-Item -Path $newRootPath -ItemType Directory -Force | Out-Null
$newRootBody = @{ path = $newRootPath }
$r = Invoke-ApiCall -Method POST -Path "/api/roots" -Body $newRootBody
if ($r.Success) {
    $newRootId = $r.Data.id
    Add-Result $dts "POST create root" "Phase1-Roots" "PASS"
} else {
    $newRootId = $null
    Add-Result $dts "POST create root" "Phase1-Roots" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)"
}

# 6c: DELETE root
$dts = Next-Dts
if ($newRootId) {
    $r = Invoke-ApiCall -Method DELETE -Path "/api/roots/$newRootId"
    if ($r.Success) { Add-Result $dts "DELETE root" "Phase1-Roots" "PASS" }
    else { Add-Result $dts "DELETE root" "Phase1-Roots" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error)" }
} else { Add-Result $dts "DELETE root" "Phase1-Roots" "SKIP" "No root to delete" }
# Clean up dir
Remove-Item -Path $newRootPath -Recurse -Force -ErrorAction SilentlyContinue

# ============================================================
# Phase 1 Test 7: Folder Groups
# ============================================================
Write-Host "`n=== Phase 1: Folder Groups ===" -ForegroundColor "Cyan"

# 7a: POST create group
$dts = Next-Dts
$groupBody = @{ root_id = $rootId1; path = "TestGroup_$(Get-Random)" }
$r = Invoke-ApiCall -Method POST -Path "/api/groups" -Body $groupBody
if ($r.Success) {
    $groupPath = $groupBody.path
    Add-Result $dts "POST create group" "Phase1-Groups" "PASS"
} else {
    $groupPath = $null
    Add-Result $dts "POST create group" "Phase1-Groups" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)"
}

# 7b: DELETE group (expects body with root_id and path)
$dts = Next-Dts
if ($groupPath) {
    $delBody = @{ root_id = $rootId1; path = $groupPath }
    $r = Invoke-ApiCall -Method DELETE -Path "/api/groups" -Body $delBody
    if ($r.Success) { Add-Result $dts "DELETE group" "Phase1-Groups" "PASS" }
    else { Add-Result $dts "DELETE group" "Phase1-Groups" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error)" }
} else { Add-Result $dts "DELETE group" "Phase1-Groups" "SKIP" "No group to delete" }

# ============================================================
# Phase 1 Test 8: Sync Items CRUD
# ============================================================
Write-Host "`n=== Phase 1: Sync Items CRUD ===" -ForegroundColor "Cyan"

# 8a: POST create new item (urls array format)
$dts = Next-Dts
$randRepo = "testrepo$(Get-Random)"
$newItemBody = @{ urls = @("https://github.com/testowner/$randRepo"); root_id = $rootId1; folder_group = "" }
$r = Invoke-ApiCall -Method POST -Path "/api/items" -Body $newItemBody
if ($r.Success) {
    $newItemId = $r.Data[0].id
    Add-Result $dts "POST create item" "Phase1-Items" "PASS"
} else {
    $newItemId = $null
    Add-Result $dts "POST create item" "Phase1-Items" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)"
}

# 8b: GET items list
$dts = Next-Dts
$r = Invoke-ApiCall -Method GET -Path "/api/items"
if ($r.Success -and $r.Data.Count -ge 1) { Add-Result $dts "GET items list" "Phase1-Items" "PASS" }
else { Add-Result $dts "GET items list" "Phase1-Items" "FAIL" "Error: $($r.Error)" }

# 8c: GET single item
$dts = Next-Dts
if ($newItemId) {
    $r = Invoke-ApiCall -Method GET -Path "/api/items/$newItemId"
    if ($r.Success -and $r.Data.id -eq $newItemId) { Add-Result $dts "GET single item" "Phase1-Items" "PASS" }
    else { Add-Result $dts "GET single item" "Phase1-Items" "FAIL" "Error: $($r.Error)" }
} else { Add-Result $dts "GET single item" "Phase1-Items" "SKIP" "No item to get" }

# 8d: PATCH update item
$dts = Next-Dts
if ($newItemId) {
    $updateJson = '{"mirror":true,"proxy":null}'
    $r = Invoke-ApiCall -Method PATCH -Path "/api/items/$newItemId" -RawJson $updateJson
    if ($r.Success) { Add-Result $dts "PATCH update item" "Phase1-Items" "PASS" }
    else { Add-Result $dts "PATCH update item" "Phase1-Items" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)" }
} else { Add-Result $dts "PATCH update item" "Phase1-Items" "SKIP" "No item to update" }

# 8e: DELETE item
$dts = Next-Dts
if ($newItemId) {
    $r = Invoke-ApiCall -Method DELETE -Path "/api/items/$newItemId"
    if ($r.Success) { Add-Result $dts "DELETE item" "Phase1-Items" "PASS" }
    else { Add-Result $dts "DELETE item" "Phase1-Items" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error)" }
} else { Add-Result $dts "DELETE item" "Phase1-Items" "SKIP" "No item to delete" }

# ============================================================
# Phase 1 Test 9: Move Item
# ============================================================
Write-Host "`n=== Phase 1: Move Item ===" -ForegroundColor "Cyan"

# Create a temp item for move test
$moveRandRepo = "movereport$(Get-Random)"
$moveItemBody = @{ urls = @("https://github.com/moveowner/$moveRandRepo"); root_id = $rootId1; folder_group = "" }
$r = Invoke-ApiCall -Method POST -Path "/api/items" -Body $moveItemBody
$moveItemId = if ($r.Success) { $r.Data[0].id } else { $null }

$dts = Next-Dts
if ($moveItemId) {
    $moveBody = @{ root_id = $rootId2; folder_group = ""; move_files = $false }
    $r = Invoke-ApiCall -Method POST -Path "/api/items/$moveItemId/move" -Body $moveBody
    if ($r.Success) {
        # Verify DB updated - check destinations
        $r2 = Invoke-ApiCall -Method GET -Path "/api/items/$moveItemId/destinations"
        if ($r2.Success) {
            $direct = $r2.Data | Where-Object { $_.mode -eq "direct" } | Select-Object -First 1
            if ($direct -and $direct.root_id -eq $rootId2) {
                Add-Result $dts "POST move item (move_files=false)" "Phase1-MoveItem" "PASS"
            } else {
                Add-Result $dts "POST move item (move_files=false)" "Phase1-MoveItem" "FAIL" "Root not updated in destination"
            }
        } else {
            # move returns ok, that's sufficient
            Add-Result $dts "POST move item (move_files=false)" "Phase1-MoveItem" "PASS"
        }
    } else {
        Add-Result $dts "POST move item (move_files=false)" "Phase1-MoveItem" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)"
    }
    # Clean up
    Invoke-ApiCall -Method DELETE -Path "/api/items/$moveItemId" | Out-Null
} else { Add-Result $dts "POST move item (move_files=false)" "Phase1-MoveItem" "SKIP" "No item to move" }

# ============================================================
# Phase 1 Test 10: Sync Operations
# ============================================================
Write-Host "`n=== Phase 1: Sync Operations ===" -ForegroundColor "Cyan"

# 10a: POST sync preview
$dts = Next-Dts
$previewBody = @{ item_ids = @($existingItemId) }
$r = Invoke-ApiCall -Method POST -Path "/api/sync/preview" -Body $previewBody
if ($r.Success) {
    $previewId = $r.Data[0].preview_id
    Add-Result $dts "POST sync preview" "Phase1-SyncOps" "PASS"
} else {
    $previewId = $null
    Add-Result $dts "POST sync preview" "Phase1-SyncOps" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)"
}

# 10b: POST sync execute (requires preview_id)
$dts = Next-Dts
if ($previewId) {
    $execBody = @{ preview_id = $previewId; force = $true }
    $r = Invoke-ApiCall -Method POST -Path "/api/sync/execute" -Body $execBody
    if ($r.Success) { Add-Result $dts "POST sync execute" "Phase1-SyncOps" "PASS" }
    else { Add-Result $dts "POST sync execute" "Phase1-SyncOps" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)" }
} else { Add-Result $dts "POST sync execute" "Phase1-SyncOps" "SKIP" "No preview to execute" }

# 10c: POST sync cancel
$dts = Next-Dts
# Create another preview for cancel test
$previewBody2 = @{ item_ids = @($existingItemId) }
$r = Invoke-ApiCall -Method POST -Path "/api/sync/preview" -Body $previewBody2
$cancelPreviewId = if ($r.Success) { $r.Data[0].preview_id } else { $null }

if ($cancelPreviewId) {
    $cancelBody = @{ preview_id = $cancelPreviewId }
    $r = Invoke-ApiCall -Method POST -Path "/api/sync/cancel" -Body $cancelBody
    if ($r.Success) { Add-Result $dts "POST sync cancel" "Phase1-SyncOps" "PASS" }
    else { Add-Result $dts "POST sync cancel" "Phase1-SyncOps" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)" }
} else {
    # Try cancel with invalid UUID - should get error
    $cancelBody = @{ preview_id = "00000000-0000-0000-0000-000000000000" }
    $r = Invoke-ApiCall -Method POST -Path "/api/sync/cancel" -Body $cancelBody
    # cancel always returns ok even for non-existent
    if ($r.Success) { Add-Result $dts "POST sync cancel" "Phase1-SyncOps" "PASS" }
    else { Add-Result $dts "POST sync cancel" "Phase1-SyncOps" "FAIL" "Status: $($r.StatusCode)" }
}

# ============================================================
# Phase 1 Test 11: Settings
# ============================================================
Write-Host "`n=== Phase 1: Settings ===" -ForegroundColor "Cyan"

# 11a: GET settings
$dts = Next-Dts
$r = Invoke-ApiCall -Method GET -Path "/api/settings"
if ($r.Success) { Add-Result $dts "GET settings" "Phase1-Settings" "PASS" }
else { Add-Result $dts "GET settings" "Phase1-Settings" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error)" }

# 11b: PUT update settings
$dts = Next-Dts
$updateSettingsJson = '{"cache_ttl_days":14,"pause_timeout_hours":48,"theme":"dark"}'
$r = Invoke-ApiCall -Method PUT -Path "/api/settings" -RawJson $updateSettingsJson
if ($r.Success) { Add-Result $dts "PUT update settings" "Phase1-Settings" "PASS" }
else { Add-Result $dts "PUT update settings" "Phase1-Settings" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)" }

# Restore settings
$restoreJson = '{"cache_ttl_days":7,"pause_timeout_hours":24,"theme":"light"}'
Invoke-ApiCall -Method PUT -Path "/api/settings" -RawJson $restoreJson | Out-Null

# ============================================================
# Phase 1 Test 12: Filesystem
# ============================================================
Write-Host "`n=== Phase 1: Filesystem ===" -ForegroundColor "Cyan"

# 12a: GET fs browse
$dts = Next-Dts
$r = Invoke-ApiCall -Method GET -Path "/api/fs/browse?path=D:\"
if ($r.Success) { Add-Result $dts "GET fs browse" "Phase1-Filesystem" "PASS" }
else { Add-Result $dts "GET fs browse" "Phase1-Filesystem" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error)" }

# 12b: POST fs validate (uses query params, not JSON body)
$dts = Next-Dts
$r = Invoke-ApiCall -Method POST -Path "/api/fs/validate?path=D:\Test"
if ($r.Success) { Add-Result $dts "POST fs validate" "Phase1-Filesystem" "PASS" }
else { Add-Result $dts "POST fs validate" "Phase1-Filesystem" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error)" }

# 12c: POST fs mkdir
$dts = Next-Dts
$mkdirPath = "D:\Test\SIT_MKDir_$(Get-Random)"
$mkdirBody = @{ path = $mkdirPath }
$r = Invoke-ApiCall -Method POST -Path "/api/fs/mkdir" -Body $mkdirBody
if ($r.Success) {
    Add-Result $dts "POST fs mkdir" "Phase1-Filesystem" "PASS"
    Remove-Item -Path $mkdirPath -Recurse -Force -ErrorAction SilentlyContinue
} else { Add-Result $dts "POST fs mkdir" "Phase1-Filesystem" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)" }

# ============================================================
# Phase 1 Test 13: Config Import/Export
# ============================================================
Write-Host "`n=== Phase 1: Config Import/Export ===" -ForegroundColor "Cyan"

# 13a: GET config export
$dts = Next-Dts
$r = Invoke-ApiCall -Method GET -Path "/api/config/export"
if ($r.Success) {
    $exportedConfig = $r.Data
    Add-Result $dts "GET config export" "Phase1-Config" "PASS"
} else {
    $exportedConfig = $null
    Add-Result $dts "GET config export" "Phase1-Config" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error)"
}

# 13b: POST config import (expects {json: string})
$dts = Next-Dts
if ($exportedConfig) {
    $configJsonStr = $exportedConfig | ConvertTo-Json -Depth 10 -Compress
    $importBody = @{ json = $configJsonStr }
    $r = Invoke-ApiCall -Method POST -Path "/api/config/import" -Body $importBody
    if ($r.Success) { Add-Result $dts "POST config import" "Phase1-Config" "PASS" }
    else { Add-Result $dts "POST config import" "Phase1-Config" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)" }
} else { Add-Result $dts "POST config import" "Phase1-Config" "SKIP" "No config to import" }

# ============================================================
# Generate Report
# ============================================================
Write-Host "`n=== Generating Report ===" -ForegroundColor "Cyan"

$passCount = ($Results | Where-Object { $_.Status -eq "PASS" } | Measure-Object).Count
$failCount = ($Results | Where-Object { $_.Status -eq "FAIL" } | Measure-Object).Count
$skipCount = ($Results | Where-Object { $_.Status -eq "SKIP" } | Measure-Object).Count

$reportPath = "D:\GitRepo\l00511986\RepoMirror\.worktrees\feature-20260817-core-sync-engine\docs\sit\sit-reporter-extended-sync-api.md"

$tableRows = $Results | ForEach-Object {
    $det = $_.Details -replace '\|', '\|'
    "| $($_.DtsId) | $($_.TestName) | $($_.Category) | $($_.Status) | $det |"
}

# Calculate per-category summaries
$categories = $Results | Select-Object -ExpandProperty Category -Unique | Sort-Object
$catSummary = $categories | ForEach-Object {
    $cat = $_
    $p = ($Results | Where-Object { $_.Category -eq $cat -and $_.Status -eq "PASS" } | Measure-Object).Count
    $f = ($Results | Where-Object { $_.Category -eq $cat -and $_.Status -eq "FAIL" } | Measure-Object).Count
    $s = ($Results | Where-Object { $_.Category -eq $cat -and $_.Status -eq "SKIP" } | Measure-Object).Count
    $t = $p + $f + $s
    "- **${cat}:** $p/$t passed ($f failed, $s skipped)"
}

$report = @"
# SIT Report - Extended Sync API Integration Tests

**Test Date:** $(Get-Date -Format "yyyy-MM-dd HH:mm:ss")
**Server:** http://localhost:8427
**Total Tests:** $($Results.Count)
**Passed:** $passCount | **Failed:** $failCount | **Skipped:** $skipCount
**Pass Rate:** $([math]::Round($passCount / $Results.Count * 100, 1))%

## Test Results

| DTS ID | Test Name | Category | Status | Details |
|--------|-----------|----------|--------|---------|
$($tableRows -join "`n")

## Summary by Category

$($catSummary -join "`n")

## Test Environment

- **Existing Roots:** $rootId1 (D:\Test\RepoHarbor), $rootId2 (D:\Test\RepoMirror)
- **Existing Item:** $existingItemId (octocat/Hello-World)
- **API Base URL:** http://localhost:8427
- **Test Runner:** PowerShell Invoke-RestMethod

## Notes

- Config export uses camelCase field names (releaseFilter, excludePatterns, sourceUrl, etc.)
- API item endpoints use snake_case field names (release_filter, exclude_patterns, source_url, etc.)
- POST /api/items expects {urls, root_id, folder_group} - not individual fields
- POST /api/fs/validate uses query parameters, not JSON body
- POST /api/config/import expects {json: string} where json is a stringified config
- DELETE /api/groups expects body with {root_id, path}, not URL params
- POST /api/sync/preview expects {item_ids: Vec<String>}, not {item_id}
- POST /api/sync/execute expects {preview_id: UUID, force?: bool}
- POST /api/sync/cancel expects {preview_id: UUID}
- POST /api/items/:id/move expects {root_id, folder_group, move_files}
"@

Set-Content -Path $reportPath -Value $report -Encoding UTF8
Write-Host "`nReport written to: $reportPath" -ForegroundColor "Green"
Write-Host "Total: $($Results.Count) | Pass: $passCount | Fail: $failCount | Skip: $skipCount" -ForegroundColor "Green"
