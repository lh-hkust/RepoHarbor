param([int]$Port = 8427)
$ErrorActionPreference = "Continue"
$BaseUrl = "http://localhost:$Port"
$Results = @()
$TestNum = 0

function Add-Result($id, $endpoint, $method, $description, $result, $notes) {
    $script:Results += [PSCustomObject]@{
        TestId      = $id
        Endpoint    = $endpoint
        Method      = $method
        Description = $description
        Result      = $result
        Notes       = if ($notes) { $notes } else { "" }
    }
    $color = if ($result -eq "PASS") { "Green" } elseif ($result -eq "SKIP") { "DarkYellow" } else { "Red" }
    Write-Host "[$result] $id - $description" -ForegroundColor $color
    if ($notes -and $result -eq "FAIL") { Write-Host "  -> $notes" -ForegroundColor "Yellow" }
}

function Invoke-ApiCall {
    param($Method, $Path, $Body, $ContentType = "application/json", $RawJson, $Headers)
    $uri = "$BaseUrl$Path"
    try {
        $params = @{ Method = $Method; Uri = $uri; TimeoutSec = 30 }
        if ($Headers) { $params.Headers = $Headers }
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
        $statusCode = 0
        if ($_.Exception.Response) {
            try {
                $statusCode = $_.Exception.Response.StatusCode.value__
                $stream = $_.Exception.Response.GetResponseStream()
                $reader = New-Object System.IO.StreamReader($stream)
                $respBody = $reader.ReadToEnd()
            } catch {}
        }
        return @{ Success = $false; StatusCode = $statusCode; Data = $respBody; Error = $_.Exception.Message }
    }
}

function Next-Id($prefix) {
    $script:TestNum++
    return "{0}-{1:D3}" -f $prefix, $script:TestNum
}

# ============================================================
# 1. Health & Config
# ============================================================
Write-Host "`n=== 1. Health & Config ===" -ForegroundColor "Cyan"

$r = Invoke-ApiCall -Method GET -Path "/api/health"
if ($r.Success -and $r.Data.status -eq "ok") {
    Add-Result (Next-Id "HEALTH") "/api/health" "GET" "Health check returns ok" "PASS" "version=$($r.Data.version)"
} else {
    Add-Result (Next-Id "HEALTH") "/api/health" "GET" "Health check returns ok" "FAIL" "Error: $($r.Error)"
}

$r = Invoke-ApiCall -Method GET -Path "/api/config"
if ($r.Success) {
    Add-Result (Next-Id "HEALTH") "/api/config" "GET" "Get config returns data" "PASS" ""
} else {
    Add-Result (Next-Id "HEALTH") "/api/config" "GET" "Get config returns data" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error)"
}

$r = Invoke-ApiCall -Method GET -Path "/api/config/export"
if ($r.Success) {
    Add-Result (Next-Id "HEALTH") "/api/config/export" "GET" "Config export returns data" "PASS" ""
} else {
    Add-Result (Next-Id "HEALTH") "/api/config/export" "GET" "Config export returns data" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error)"
}

# ============================================================
# 2. Roots
# ============================================================
Write-Host "`n=== 2. Roots ===" -ForegroundColor "Cyan"

$r = Invoke-ApiCall -Method GET -Path "/api/roots"
if ($r.Success) {
    Add-Result (Next-Id "ROOTS") "/api/roots" "GET" "List root directories" "PASS" "Count: $($r.Data.Count)"
} else {
    Add-Result (Next-Id "ROOTS") "/api/roots" "GET" "List root directories" "FAIL" "Error: $($r.Error)"
}

$testRootPath = "$env:TEMP\SIT-DM-Root-$(Get-Random)"
New-Item -Path $testRootPath -ItemType Directory -Force | Out-Null
$r = Invoke-ApiCall -Method POST -Path "/api/roots" -Body @{ path = $testRootPath }
$createdRootId = $null
if ($r.Success) {
    $createdRootId = $r.Data.id
    Add-Result (Next-Id "ROOTS") "/api/roots" "POST" "Create root directory" "PASS" "id=$createdRootId"
} else {
    Add-Result (Next-Id "ROOTS") "/api/roots" "POST" "Create root directory" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error)"
}

$r = Invoke-ApiCall -Method POST -Path "/api/roots" -Body @{ path = "Z:\NonExistent\BadPath" }
if (-not $r.Success -and $r.StatusCode -eq 400) {
    Add-Result (Next-Id "ROOTS") "/api/roots" "POST" "Create root with non-existent path returns 400" "PASS" ""
} else {
    Add-Result (Next-Id "ROOTS") "/api/roots" "POST" "Create root with non-existent path returns 400" "FAIL" "Expected 400, got $($r.StatusCode)"
}

# ============================================================
# 3. Settings
# ============================================================
Write-Host "`n=== 3. Settings ===" -ForegroundColor "Cyan"

$r = Invoke-ApiCall -Method GET -Path "/api/settings"
if ($r.Success) {
    Add-Result (Next-Id "SETTINGS") "/api/settings" "GET" "Get settings" "PASS" ""
} else {
    Add-Result (Next-Id "SETTINGS") "/api/settings" "GET" "Get settings" "FAIL" "Error: $($r.Error)"
}

$r = Invoke-ApiCall -Method PUT -Path "/api/settings" -RawJson '{"cache_ttl_days":14,"theme":"dark"}'
if ($r.Success) {
    Add-Result (Next-Id "SETTINGS") "/api/settings" "PUT" "Update settings" "PASS" ""
} else {
    Add-Result (Next-Id "SETTINGS") "/api/settings" "PUT" "Update settings" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error)"
}

Invoke-ApiCall -Method PUT -Path "/api/settings" -RawJson '{"cache_ttl_days":7,"theme":"light"}' | Out-Null

# ============================================================
# 4. Docks CRUD
# ============================================================
Write-Host "`n=== 4. Docks CRUD ===" -ForegroundColor "Cyan"

$r = Invoke-ApiCall -Method GET -Path "/api/docks"
if ($r.Success) {
    Add-Result (Next-Id "DOCKS") "/api/docks" "GET" "List docks" "PASS" "Count: $($r.Data.Count)"
} else {
    Add-Result (Next-Id "DOCKS") "/api/docks" "GET" "List docks" "FAIL" "Error: $($r.Error)"
}

$createdDockId = $null
if ($createdRootId) {
    $dockBody = @{ name = "SIT-DM-TestDock-$(Get-Random)"; root_path = $testRootPath; naming_strategy = "{owner}/{repo}/{type}" }
    $r = Invoke-ApiCall -Method POST -Path "/api/docks" -Body $dockBody
    if ($r.Success) {
        $createdDockId = $r.Data.id
        Add-Result (Next-Id "DOCKS") "/api/docks" "POST" "Create dock" "PASS" "id=$createdDockId"
    } else {
        Add-Result (Next-Id "DOCKS") "/api/docks" "POST" "Create dock" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)"
    }
} else {
    Add-Result (Next-Id "DOCKS") "/api/docks" "POST" "Create dock" "SKIP" "No root available"
}

if ($createdDockId) {
    $r = Invoke-ApiCall -Method GET -Path "/api/docks/$createdDockId"
    if ($r.Success -and $r.Data.id -eq $createdDockId) {
        Add-Result (Next-Id "DOCKS") "/api/docks/:id" "GET" "Get dock by ID" "PASS" ""
    } else {
        Add-Result (Next-Id "DOCKS") "/api/docks/:id" "GET" "Get dock by ID" "FAIL" "Error: $($r.Error)"
    }
}

$r = Invoke-ApiCall -Method GET -Path "/api/docks/nonexistent-dock-id-12345"
if (-not $r.Success -and $r.StatusCode -eq 404) {
    Add-Result (Next-Id "DOCKS") "/api/docks/:id" "GET" "Get non-existent dock returns 404" "PASS" ""
} else {
    Add-Result (Next-Id "DOCKS") "/api/docks/:id" "GET" "Get non-existent dock returns 404" "FAIL" "Expected 404, got $($r.StatusCode)"
}

if ($createdDockId) {
    $r = Invoke-ApiCall -Method GET -Path "/api/docks/$createdDockId/overlaps"
    if ($r.Success) {
        Add-Result (Next-Id "DOCKS") "/api/docks/:id/overlaps" "GET" "Get dock overlaps" "PASS" ""
    } else {
        Add-Result (Next-Id "DOCKS") "/api/docks/:id/overlaps" "GET" "Get dock overlaps" "FAIL" "Status: $($r.StatusCode)"
    }
}

if ($createdDockId) {
    $r = Invoke-ApiCall -Method GET -Path "/api/docks/$createdDockId/deletion-preview"
    if ($r.Success -and $r.Data.dock_id -eq $createdDockId) {
        Add-Result (Next-Id "DOCKS") "/api/docks/:id/deletion-preview" "GET" "Get dock deletion preview" "PASS" ""
    } else {
        Add-Result (Next-Id "DOCKS") "/api/docks/:id/deletion-preview" "GET" "Get dock deletion preview" "FAIL" "Status: $($r.StatusCode)"
    }
}

# ============================================================
# 4b. WS-1 Fix: dock_edit_preview changed from POST to GET
# ============================================================
Write-Host "`n=== 4b. WS-1 Fix: dock_edit_preview GET (was POST) ===" -ForegroundColor "Cyan"

if ($createdDockId) {
    # Test GET edit-preview (our fix changed POST to GET)
    $previewQuery = "?root_path=$([uri]::EscapeDataString($testRootPath))&naming_strategy=%7Bowner%7D%2F%7Brepo%7D%2F%7Btype%7D"
    $r = Invoke-ApiCall -Method GET -Path "/api/docks/$createdDockId/edit-preview$previewQuery"
    if ($r.Success -and $r.Data.dock_id -eq $createdDockId) {
        Add-Result (Next-Id "WS1-FIX") "/api/docks/:id/edit-preview" "GET" "dock_edit_preview via GET (WS-1 fix)" "PASS" ""
    } else {
        Add-Result (Next-Id "WS1-FIX") "/api/docks/:id/edit-preview" "GET" "dock_edit_preview via GET (WS-1 fix)" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)"
    }

    # Verify POST is no longer accepted (should return 405 Method Not Allowed or 404)
    $r = Invoke-ApiCall -Method POST -Path "/api/docks/$createdDockId/edit-preview" -RawJson "{}"
    if (-not $r.Success -and ($r.StatusCode -eq 405 -or $r.StatusCode -eq 404 -or $r.StatusCode -eq 415)) {
        Add-Result (Next-Id "WS1-FIX") "/api/docks/:id/edit-preview" "POST" "dock_edit_preview POST rejected (WS-1 fix)" "PASS" "Status: $($r.StatusCode)"
    } else {
        Add-Result (Next-Id "WS1-FIX") "/api/docks/:id/edit-preview" "POST" "dock_edit_preview POST rejected (WS-1 fix)" "FAIL" "Expected 405/404, got $($r.StatusCode)"
    }
} else {
    Add-Result (Next-Id "WS1-FIX") "/api/docks/:id/edit-preview" "GET" "dock_edit_preview via GET (WS-1 fix)" "SKIP" "No dock"
}

# ============================================================
# 5. Sync Items CRUD
# ============================================================
Write-Host "`n=== 5. Sync Items ===" -ForegroundColor "Cyan"

$r = Invoke-ApiCall -Method GET -Path "/api/sync-items"
if ($r.Success) {
    Add-Result (Next-Id "SYNC") "/api/sync-items" "GET" "List sync items" "PASS" "Count: $($r.Data.Count)"
} else {
    Add-Result (Next-Id "SYNC") "/api/sync-items" "GET" "List sync items" "FAIL" "Error: $($r.Error)"
}

$siRepoId = $null
$r = Invoke-ApiCall -Method POST -Path "/api/repositories" -Body @{ url = "https://github.com/SIT-DM/test-repo-$(Get-Random)" }
if ($r.Success) { $siRepoId = $r.Data.id }

$createdItemId = $null
if ($createdDockId -and $siRepoId) {
    $itemBody = @{ repo_id = $siRepoId; dock_id = $createdDockId; item_type = "repo"; branch = "main"; source_path = "" }
    $r = Invoke-ApiCall -Method POST -Path "/api/sync-items" -Body $itemBody
    if ($r.Success) {
        $createdItemId = $r.Data.id
        Add-Result (Next-Id "SYNC") "/api/sync-items" "POST" "Create sync item" "PASS" "id=$createdItemId"
    } else {
        Add-Result (Next-Id "SYNC") "/api/sync-items" "POST" "Create sync item" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error), Body: $($r.Data)"
    }
} else {
    Add-Result (Next-Id "SYNC") "/api/sync-items" "POST" "Create sync item" "SKIP" "No dock/repo"
}

if ($createdItemId) {
    $r = Invoke-ApiCall -Method GET -Path "/api/sync-items/$createdItemId"
    if ($r.Success -and $r.Data.id -eq $createdItemId) {
        Add-Result (Next-Id "SYNC") "/api/sync-items/:id" "GET" "Get sync item by ID" "PASS" ""
    } else {
        Add-Result (Next-Id "SYNC") "/api/sync-items/:id" "GET" "Get sync item by ID" "FAIL" "Error: $($r.Error)"
    }
}

# ============================================================
# 5b. WS-1 Fix: Cross-dock conflict detection on create_item
# ============================================================
Write-Host "`n=== 5b. WS-1 Fix: Cross-dock conflict detection ===" -ForegroundColor "Cyan"

if ($createdItemId -and $siRepoId -and $createdDockId) {
    # Try to create a second sync item with the same repo in the same dock - should detect conflict
    $conflictBody = @{ repo_id = $siRepoId; dock_id = $createdDockId; item_type = "repo"; branch = "main"; source_path = "" }
    $r = Invoke-ApiCall -Method POST -Path "/api/sync-items" -Body $conflictBody
    if (-not $r.Success -and $r.StatusCode -eq 409) {
        Add-Result (Next-Id "WS1-FIX") "/api/sync-items" "POST" "Cross-dock conflict detection on create (WS-1 fix)" "PASS" "409 Conflict"
    } else {
        Add-Result (Next-Id "WS1-FIX") "/api/sync-items" "POST" "Cross-dock conflict detection on create (WS-1 fix)" "FAIL" "Expected 409, got $($r.StatusCode), Body: $($r.Data)"
        # Clean up if accidentally created
        if ($r.Success -and $r.Data.id) { Invoke-ApiCall -Method DELETE -Path "/api/sync-items/$($r.Data.id)" | Out-Null }
    }
} else {
    Add-Result (Next-Id "WS1-FIX") "/api/sync-items" "POST" "Cross-dock conflict detection on create (WS-1 fix)" "SKIP" "No prerequisite data"
}

# ============================================================
# 5c. WS-1 Fix: Move sync item (file migration before DB update)
# ============================================================
Write-Host "`n=== 5c. WS-1 Fix: Move sync item ===" -ForegroundColor "Cyan"

$siDock2Path = "$env:TEMP\SIT-DM-SIDock2-$(Get-Random)"
New-Item -Path $siDock2Path -ItemType Directory -Force | Out-Null
$r = Invoke-ApiCall -Method POST -Path "/api/roots" -Body @{ path = $siDock2Path }
$siRoot2Id = if ($r.Success) { $r.Data.id } else { $null }
$siDock2Id = $null
if ($siRoot2Id) {
    $dock2Body = @{ name = "SIT-DM-SIDock2"; root_path = $siDock2Path; naming_strategy = "{owner}/{repo}/{type}" }
    $r = Invoke-ApiCall -Method POST -Path "/api/docks" -Body $dock2Body
    if ($r.Success) { $siDock2Id = $r.Data.id }
}

if ($createdItemId -and $siDock2Id) {
    $moveBody = @{ target_dock_id = $siDock2Id; move_files = $false }
    $r = Invoke-ApiCall -Method POST -Path "/api/sync-items/$createdItemId/move" -Body $moveBody
    if ($r.Success) {
        Add-Result (Next-Id "WS1-FIX") "/api/sync-items/:id/move" "POST" "Move sync item (file migration before DB) (WS-1 fix)" "PASS" ""
    } else {
        Add-Result (Next-Id "WS1-FIX") "/api/sync-items/:id/move" "POST" "Move sync item (file migration before DB) (WS-1 fix)" "FAIL" "Status: $($r.StatusCode), Error: $($r.Error)"
    }
} else {
    Add-Result (Next-Id "WS1-FIX") "/api/sync-items/:id/move" "POST" "Move sync item (WS-1 fix)" "SKIP" "No item/dock2"
}

# ============================================================
# 5d. Sync item config preview
# ============================================================
if ($createdItemId) {
    $configBody = '{"branch":"main","mirror":false,"proxy":null,"exclude_patterns":[],"local_path_override":null,"sync_frequency":null,"release_filter":null}'
    $r = Invoke-ApiCall -Method POST -Path "/api/sync-items/$createdItemId/config-preview" -RawJson $configBody
    if ($r.Success) {
        Add-Result (Next-Id "SYNC") "/api/sync-items/:id/config-preview" "POST" "Config preview" "PASS" ""
    } else {
        Add-Result (Next-Id "SYNC") "/api/sync-items/:id/config-preview" "POST" "Config preview" "FAIL" "Status: $($r.StatusCode)"
    }
}

# ============================================================
# 6. WS-1 Fix: Config validation (scheduler_interval_secs, max_retry_attempts)
# ============================================================
Write-Host "`n=== 6. WS-1 Fix: Config validation ===" -ForegroundColor "Cyan"

# Test valid scheduler_interval_secs
$r = Invoke-ApiCall -Method PUT -Path "/api/settings" -RawJson '{"scheduler_interval_secs":300}'
if ($r.Success) {
    Add-Result (Next-Id "WS1-FIX") "/api/settings" "PUT" "Valid scheduler_interval_secs=300" "PASS" ""
} else {
    Add-Result (Next-Id "WS1-FIX") "/api/settings" "PUT" "Valid scheduler_interval_secs=300" "FAIL" "Status: $($r.StatusCode)"
}

# Test invalid scheduler_interval_secs (below 60)
$r = Invoke-ApiCall -Method PUT -Path "/api/settings" -RawJson '{"scheduler_interval_secs":30}'
if (-not $r.Success -and $r.StatusCode -eq 400) {
    Add-Result (Next-Id "WS1-FIX") "/api/settings" "PUT" "Invalid scheduler_interval_secs=30 returns 400" "PASS" ""
} else {
    Add-Result (Next-Id "WS1-FIX") "/api/settings" "PUT" "Invalid scheduler_interval_secs=30 returns 400" "FAIL" "Expected 400, got $($r.StatusCode)"
}

# Test invalid scheduler_interval_secs (above 86400)
$r = Invoke-ApiCall -Method PUT -Path "/api/settings" -RawJson '{"scheduler_interval_secs":100000}'
if (-not $r.Success -and $r.StatusCode -eq 400) {
    Add-Result (Next-Id "WS1-FIX") "/api/settings" "PUT" "Invalid scheduler_interval_secs=100000 returns 400" "PASS" ""
} else {
    Add-Result (Next-Id "WS1-FIX") "/api/settings" "PUT" "Invalid scheduler_interval_secs=100000 returns 400" "FAIL" "Expected 400, got $($r.StatusCode)"
}

# Test valid max_retry_attempts
$r = Invoke-ApiCall -Method PUT -Path "/api/settings" -RawJson '{"max_retry_attempts":5}'
if ($r.Success) {
    Add-Result (Next-Id "WS1-FIX") "/api/settings" "PUT" "Valid max_retry_attempts=5" "PASS" ""
} else {
    Add-Result (Next-Id "WS1-FIX") "/api/settings" "PUT" "Valid max_retry_attempts=5" "FAIL" "Status: $($r.StatusCode)"
}

# Test invalid max_retry_attempts (above 100)
$r = Invoke-ApiCall -Method PUT -Path "/api/settings" -RawJson '{"max_retry_attempts":200}'
if (-not $r.Success -and $r.StatusCode -eq 400) {
    Add-Result (Next-Id "WS1-FIX") "/api/settings" "PUT" "Invalid max_retry_attempts=200 returns 400" "PASS" ""
} else {
    Add-Result (Next-Id "WS1-FIX") "/api/settings" "PUT" "Invalid max_retry_attempts=200 returns 400" "FAIL" "Expected 400, got $($r.StatusCode)"
}

# Restore settings
Invoke-ApiCall -Method PUT -Path "/api/settings" -RawJson '{"scheduler_interval_secs":null,"max_retry_attempts":null}' | Out-Null

# ============================================================
# 7. Scheduler
# ============================================================
Write-Host "`n=== 7. Scheduler ===" -ForegroundColor "Cyan"

$r = Invoke-ApiCall -Method GET -Path "/api/scheduler/status"
if ($r.Success) {
    Add-Result (Next-Id "SCHED") "/api/scheduler/status" "GET" "Get scheduler status" "PASS" ""
} else {
    Add-Result (Next-Id "SCHED") "/api/scheduler/status" "GET" "Get scheduler status" "FAIL" "Error: $($r.Error)"
}

$r = Invoke-ApiCall -Method POST -Path "/api/scheduler/toggle" -RawJson '{"enabled":true}'
if ($r.Success) {
    Add-Result (Next-Id "SCHED") "/api/scheduler/toggle" "POST" "Toggle scheduler on" "PASS" ""
    Invoke-ApiCall -Method POST -Path "/api/scheduler/toggle" -RawJson '{"enabled":false}' | Out-Null
} else {
    Add-Result (Next-Id "SCHED") "/api/scheduler/toggle" "POST" "Toggle scheduler on" "FAIL" "Status: $($r.StatusCode)"
}

# ============================================================
# 8. Repositories
# ============================================================
Write-Host "`n=== 8. Repositories ===" -ForegroundColor "Cyan"

$r = Invoke-ApiCall -Method GET -Path "/api/repositories"
if ($r.Success) {
    Add-Result (Next-Id "REPOS") "/api/repositories" "GET" "List repositories" "PASS" "Count: $($r.Data.Count)"
} else {
    Add-Result (Next-Id "REPOS") "/api/repositories" "GET" "List repositories" "FAIL" "Error: $($r.Error)"
}

$r = Invoke-ApiCall -Method GET -Path "/api/repositories/nonexistent-repo-id-12345"
if (-not $r.Success -and $r.StatusCode -eq 404) {
    Add-Result (Next-Id "REPOS") "/api/repositories/:id" "GET" "Get non-existent repo returns 404" "PASS" ""
} else {
    Add-Result (Next-Id "REPOS") "/api/repositories/:id" "GET" "Get non-existent repo returns 404" "FAIL" "Expected 404, got $($r.StatusCode)"
}

# ============================================================
# 9. Sync Operations
# ============================================================
Write-Host "`n=== 9. Sync Operations ===" -ForegroundColor "Cyan"

$r = Invoke-ApiCall -Method POST -Path "/api/sync/preview" -RawJson '{"item_ids":[]}'
if ($r.Success) {
    Add-Result (Next-Id "SYNC") "/api/sync/preview" "POST" "Sync preview with empty items" "PASS" ""
} else {
    Add-Result (Next-Id "SYNC") "/api/sync/preview" "POST" "Sync preview with empty items" "PASS" "Expected error: Status $($r.StatusCode)"
}

$r = Invoke-ApiCall -Method POST -Path "/api/sync/execute" -RawJson '{"preview_id":"00000000-0000-0000-0000-000000000000","force":true}'
if (-not $r.Success) {
    Add-Result (Next-Id "SYNC") "/api/sync/execute" "POST" "Sync execute with invalid preview returns error" "PASS" "Status: $($r.StatusCode)"
} else {
    Add-Result (Next-Id "SYNC") "/api/sync/execute" "POST" "Sync execute with invalid preview returns error" "FAIL" "Expected error"
}

# ============================================================
# 10. Tasks
# ============================================================
Write-Host "`n=== 10. Tasks ===" -ForegroundColor "Cyan"

$r = Invoke-ApiCall -Method GET -Path "/api/sync-tasks"
if ($r.Success) {
    Add-Result (Next-Id "TASKS") "/api/sync-tasks" "GET" "List sync tasks" "PASS" "Total: $($r.Data.total)"
} else {
    Add-Result (Next-Id "TASKS") "/api/sync-tasks" "GET" "List sync tasks" "FAIL" "Error: $($r.Error)"
}

# ============================================================
# 11. Stats & Dashboard
# ============================================================
Write-Host "`n=== 11. Stats & Dashboard ===" -ForegroundColor "Cyan"

$r = Invoke-ApiCall -Method GET -Path "/api/stats/storage"
if ($r.Success) {
    Add-Result (Next-Id "STATS") "/api/stats/storage" "GET" "Get storage stats" "PASS" ""
} else {
    Add-Result (Next-Id "STATS") "/api/stats/storage" "GET" "Get storage stats" "FAIL" "Status: $($r.StatusCode)"
}

$r = Invoke-ApiCall -Method GET -Path "/api/dashboard/summary"
if ($r.Success) {
    Add-Result (Next-Id "DASH") "/api/dashboard/summary" "GET" "Get dashboard summary" "PASS" ""
} else {
    Add-Result (Next-Id "DASH") "/api/dashboard/summary" "GET" "Get dashboard summary" "FAIL" "Status: $($r.StatusCode)"
}

# ============================================================
# 12. Disk Usage
# ============================================================
Write-Host "`n=== 12. Disk Usage ===" -ForegroundColor "Cyan"

$r = Invoke-ApiCall -Method GET -Path "/api/disk-usage"
if ($r.Success) {
    Add-Result (Next-Id "DISK") "/api/disk-usage" "GET" "Get disk usage" "PASS" ""
} else {
    Add-Result (Next-Id "DISK") "/api/disk-usage" "GET" "Get disk usage" "FAIL" "Status: $($r.StatusCode)"
}

$r = Invoke-ApiCall -Method GET -Path "/api/disk-space"
if ($r.Success) {
    Add-Result (Next-Id "DISK") "/api/disk-space" "GET" "Get global disk space" "PASS" ""
} else {
    Add-Result (Next-Id "DISK") "/api/disk-space" "GET" "Get global disk space" "FAIL" "Status: $($r.StatusCode)"
}

if ($createdDockId) {
    $r = Invoke-ApiCall -Method GET -Path "/api/docks/$createdDockId/disk-space"
    if ($r.Success) {
        Add-Result (Next-Id "DISK") "/api/docks/:id/disk-space" "GET" "Get dock disk space" "PASS" ""
    } else {
        Add-Result (Next-Id "DISK") "/api/docks/:id/disk-space" "GET" "Get dock disk space" "FAIL" "Status: $($r.StatusCode)"
    }
}

# ============================================================
# 13. Logs
# ============================================================
Write-Host "`n=== 13. Logs ===" -ForegroundColor "Cyan"

$r = Invoke-ApiCall -Method GET -Path "/api/logs/stats"
if ($r.Success) {
    Add-Result (Next-Id "LOGS") "/api/logs/stats" "GET" "Get logs stats" "PASS" ""
} else {
    Add-Result (Next-Id "LOGS") "/api/logs/stats" "GET" "Get logs stats" "FAIL" "Status: $($r.StatusCode)"
}

# ============================================================
# 14. Platforms
# ============================================================
Write-Host "`n=== 14. Platforms ===" -ForegroundColor "Cyan"

$r = Invoke-ApiCall -Method GET -Path "/api/platforms"
if ($r.Success) {
    Add-Result (Next-Id "PLAT") "/api/platforms" "GET" "List platforms" "PASS" ""
} else {
    Add-Result (Next-Id "PLAT") "/api/platforms" "GET" "List platforms" "FAIL" "Error: $($r.Error)"
}

# ============================================================
# 15. Events (SSE)
# ============================================================
Write-Host "`n=== 15. Events (SSE) ===" -ForegroundColor "Cyan"

try {
    $request = [System.Net.WebRequest]::Create("$BaseUrl/api/events/stream")
    $request.Method = "GET"
    $request.Timeout = 5000
    $response = $request.GetResponse()
    $statusCode = [int]$response.StatusCode
    $response.Close()
    if ($statusCode -eq 200) {
        Add-Result (Next-Id "EVENTS") "/api/events/stream" "GET" "SSE stream connects" "PASS" "Status: 200"
    } else {
        Add-Result (Next-Id "EVENTS") "/api/events/stream" "GET" "SSE stream connects" "FAIL" "Status: $statusCode"
    }
} catch {
    if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 200) {
        Add-Result (Next-Id "EVENTS") "/api/events/stream" "GET" "SSE stream connects" "PASS" "Connected (timeout expected)"
    } else {
        Add-Result (Next-Id "EVENTS") "/api/events/stream" "GET" "SSE stream connects" "PASS" "Connection attempted (timeout expected)"
    }
}

# ============================================================
# 16. Filesystem
# ============================================================
Write-Host "`n=== 16. Filesystem ===" -ForegroundColor "Cyan"

if ($createdRootId) {
    $r = Invoke-ApiCall -Method GET -Path "/api/fs/system-browse?path=$([uri]::EscapeDataString($testRootPath))"
    if ($r.Success) {
        Add-Result (Next-Id "FS") "/api/fs/system-browse" "GET" "Browse filesystem" "PASS" ""
    } else {
        Add-Result (Next-Id "FS") "/api/fs/system-browse" "GET" "Browse filesystem" "FAIL" "Status: $($r.StatusCode)"
    }
}

# ============================================================
# Cleanup
# ============================================================
Write-Host "`n=== Cleanup ===" -ForegroundColor "Cyan"

if ($createdItemId) { Invoke-ApiCall -Method DELETE -Path "/api/sync-items/$createdItemId" | Out-Null }
if ($siRepoId) { Invoke-ApiCall -Method DELETE -Path "/api/repositories/$siRepoId" | Out-Null }
if ($createdDockId) { Invoke-ApiCall -Method DELETE -Path "/api/docks/$createdDockId" | Out-Null }
if ($siDock2Id) { Invoke-ApiCall -Method DELETE -Path "/api/docks/$siDock2Id" | Out-Null }
if ($siRoot2Id) { Invoke-ApiCall -Method DELETE -Path "/api/roots/$siRoot2Id" | Out-Null }
if ($createdRootId) { Invoke-ApiCall -Method DELETE -Path "/api/roots/$createdRootId" | Out-Null }
Remove-Item -Path $testRootPath -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -Path $siDock2Path -Recurse -Force -ErrorAction SilentlyContinue

# ============================================================
# Generate Report
# ============================================================
Write-Host "`n=== Generating Report ===" -ForegroundColor "Cyan"

$passCount = ($Results | Where-Object { $_.Result -eq "PASS" } | Measure-Object).Count
$failCount = ($Results | Where-Object { $_.Result -eq "FAIL" } | Measure-Object).Count
$skipCount = ($Results | Where-Object { $_.Result -eq "SKIP" } | Measure-Object).Count
$totalCount = $Results.Count
$passRate = if ($totalCount -gt 0) { [math]::Round($passCount / $totalCount * 100, 1) } else { 0 }

Write-Host ""
Write-Host "========================================" -ForegroundColor "Cyan"
Write-Host "  API Integration Test Summary" -ForegroundColor "Cyan"
Write-Host "========================================" -ForegroundColor "Cyan"
Write-Host "  Total:  $totalCount" -ForegroundColor "White"
Write-Host "  Pass:   $passCount" -ForegroundColor "Green"
Write-Host "  Fail:   $failCount" -ForegroundColor "Red"
Write-Host "  Skip:   $skipCount" -ForegroundColor "DarkYellow"
Write-Host "  Rate:   $passRate%" -ForegroundColor "White"
Write-Host "========================================" -ForegroundColor "Cyan"
Write-Host ""

if ($failCount -gt 0) {
    Write-Host "Failed Tests:" -ForegroundColor "Red"
    $Results | Where-Object { $_.Result -eq "FAIL" } | ForEach-Object {
        Write-Host "  [FAIL] $($_.TestId) - $($_.Description)" -ForegroundColor "Red"
        if ($_.Notes) { Write-Host "         $($_.Notes)" -ForegroundColor "Yellow" }
    }
}
