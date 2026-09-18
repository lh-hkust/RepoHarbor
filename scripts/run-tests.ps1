param(
    [int]$Port = 8427
)

$BaseUrl = "http://localhost:$Port"
$TestRoot = Join-Path $env:TEMP "rh-test-dock"
$TestRootNew = "$TestRoot-new"
$TestRootNew2 = "$TestRoot-new2"
$TestRootNew3 = "$TestRoot-new3"
$results = @()

function Add-Result($name, $status, $expected, $actual, $error = "") {
    $script:results += [PSCustomObject]@{
        Test     = $name
        Status   = $status
        Expected = $expected
        Actual   = $actual
        Error    = $error
    }
    Write-Output "  Status: $status"
}

# ========== Test 1: Create a dock ==========
Write-Output "`n=== Test 1: Create a dock ==="
$raw = curl.exe -s -X POST "$BaseUrl/api/docks" -H "Content-Type: application/json" -d "{`"name`":`"Test Dock`",`"root_path`":`"$($TestRoot -replace '\\','/')`",`"naming_strategy`":`"{owner}/{repo}/{type}`"}"
Write-Output "  Response: $raw"
$resp = $raw | ConvertFrom-Json
$dockId = $resp.id
if ($dockId) {
    Write-Output "  PASS - Dock created with ID: $dockId"
    Add-Result "Test 1: Create a dock" "PASS" "200 OK with dock object containing id" "Dock ID: $dockId" ""
} else {
    Write-Output "  FAIL - No dock ID returned"
    Add-Result "Test 1: Create a dock" "FAIL" "200 OK with dock object containing id" $raw ""
}

# ========== Test 2: Add a repository ==========
Write-Output "`n=== Test 2: Add a repository ==="
$raw = curl.exe -s -X POST "$BaseUrl/api/repositories" -H "Content-Type: application/json" -d '{"url":"https://github.com/octocat/Hello-World"}'
Write-Output "  Create repo: $raw"
$repoId = ($raw | ConvertFrom-Json).id
$raw2 = curl.exe -s -X POST "$BaseUrl/api/docks/$dockId/repositories" -H "Content-Type: application/json" -d "{`"repo_id`":`"$repoId`",`"create_default_sync_items`":true}"
Write-Output "  Add to dock: $raw2"
if (($raw2 | ConvertFrom-Json).status -eq "ok") {
    Write-Output "  PASS - Repository associated with dock"
    Add-Result "Test 2: Add a repository" "PASS" "200 OK, repo associated with dock" "Repo ID: $repoId" ""
} else {
    Write-Output "  FAIL"
    Add-Result "Test 2: Add a repository" "FAIL" "200 OK, repo associated with dock" $raw2 ""
}

# ========== Test 3: Edit preview - change root_path ==========
Write-Output "`n=== Test 3: Edit preview - change root_path ==="
$raw = curl.exe -s -X POST "$BaseUrl/api/docks/$dockId/edit-preview" -H "Content-Type: application/json" -d "{`"root_path`":`"$($TestRootNew -replace '\\','/')`"}"
Write-Output "  Response: $raw"
$resp = $raw | ConvertFrom-Json
if ($resp.root_path_changed -eq $true -and $resp.old_root_path -and $resp.new_root_path -and $resp.affected_items) {
    Write-Output "  PASS - root_path_changed=true, affected_items count: $($resp.affected_items.Count)"
    Add-Result "Test 3: Edit preview - change root_path" "PASS" "root_path_changed: true, old/new paths, affected_items" "root_path_changed=true, items=$($resp.affected_items.Count)" ""
} else {
    Write-Output "  FAIL"
    Add-Result "Test 3: Edit preview - change root_path" "FAIL" "root_path_changed: true" $raw ""
}

# ========== Test 4: Edit preview - change naming_strategy ==========
Write-Output "`n=== Test 4: Edit preview - change naming_strategy ==="
$raw = curl.exe -s -X POST "$BaseUrl/api/docks/$dockId/edit-preview" -H "Content-Type: application/json" -d '{"naming_strategy":"{owner}/{repo}"}'
Write-Output "  Response: $raw"
$resp = $raw | ConvertFrom-Json
if ($resp.naming_strategy_changed -eq $true) {
    Write-Output "  PASS - naming_strategy_changed=true"
    Add-Result "Test 4: Edit preview - change naming_strategy" "PASS" "naming_strategy_changed: true" "naming_strategy_changed=true" ""
} else {
    Write-Output "  FAIL"
    Add-Result "Test 4: Edit preview - change naming_strategy" "FAIL" "naming_strategy_changed: true" $raw ""
}

# ========== Test 5: Edit preview - no dangerous changes ==========
Write-Output "`n=== Test 5: Edit preview - no dangerous changes ==="
$raw = curl.exe -s -X POST "$BaseUrl/api/docks/$dockId/edit-preview" -H "Content-Type: application/json" -d "{`"root_path`":`"$($TestRoot -replace '\\','/')`"}"
Write-Output "  Response: $raw"
$resp = $raw | ConvertFrom-Json
if ($resp.root_path_changed -eq $false) {
    Write-Output "  PASS - root_path_changed=false (same path)"
    Add-Result "Test 5: Edit preview - no dangerous changes" "PASS" "root_path_changed: false" "root_path_changed=false" ""
} else {
    Write-Output "  FAIL"
    Add-Result "Test 5: Edit preview - no dangerous changes" "FAIL" "root_path_changed: false" $raw ""
}

# ========== Test 6: Update dock with move_files=true ==========
Write-Output "`n=== Test 6: Update dock with move_files=true ==="
$oldItemPath = "$($TestRoot -replace '\\','/')/octocat/Hello-World/source"
New-Item -ItemType Directory -Force -Path $oldItemPath | Out-Null
Set-Content -Path "$oldItemPath/test-file.txt" -Value "test content!"
Remove-Item -Recurse -Force "$($TestRootNew -replace '\\','/')/octocat" -ErrorAction SilentlyContinue
$raw = curl.exe -s -X PATCH "$BaseUrl/api/docks/$dockId" -H "Content-Type: application/json" -d "{`"root_path`":`"$($TestRootNew -replace '\\','/')`",`"move_files`":true}"
Write-Output "  Response: $raw"
$resp = $raw | ConvertFrom-Json
$fileMoved = Test-Path "$($TestRootNew -replace '\\','/')/octocat/Hello-World/source/test-file.txt"
$fileOldGone = -not (Test-Path "$($TestRoot -replace '\\','/')/octocat/Hello-World/source/test-file.txt")
if ($resp.migration_summary -and $resp.dock -and $fileMoved -and $fileOldGone) {
    $ms = $resp.migration_summary
    Write-Output "  PASS - Files moved. items_moved=$($ms.items_moved), items_skipped=$($ms.items_skipped), items_failed=$($ms.items_failed)"
    Add-Result "Test 6: Update dock with move_files=true" "PASS" "DockUpdateResponse with migration_summary, files moved" "moved=$($ms.items_moved), skipped=$($ms.items_skipped), file_moved=$fileMoved" ""
} else {
    Write-Output "  FAIL - migration_summary=$($resp.migration_summary -ne $null), file_moved=$fileMoved, old_gone=$fileOldGone"
    Add-Result "Test 6: Update dock with move_files=true" "FAIL" "DockUpdateResponse with migration_summary" "file_moved=$fileMoved, old_gone=$fileOldGone" $raw
}

# ========== Test 7: Update dock with move_files=false ==========
Write-Output "`n=== Test 7: Update dock with move_files=false ==="
$currentPath = "$($TestRootNew -replace '\\','/')/octocat/Hello-World/source"
if (-not (Test-Path $currentPath)) {
    New-Item -ItemType Directory -Force -Path $currentPath | Out-Null
    Set-Content -Path "$currentPath/test-file.txt" -Value "test content for move_files=false"
}
Remove-Item -Recurse -Force "$($TestRoot -replace '\\','/')/octocat" -ErrorAction SilentlyContinue
$raw = curl.exe -s -X PATCH "$BaseUrl/api/docks/$dockId" -H "Content-Type: application/json" -d "{`"root_path`":`"$($TestRoot -replace '\\','/')`",`"move_files`":false}"
Write-Output "  Response: $raw"
$resp = $raw | ConvertFrom-Json
if ($resp.migration_summary -and $resp.migration_summary.items_moved -eq 0 -and $resp.migration_summary.items_skipped -gt 0) {
    Write-Output "  PASS - items_moved=0, items_skipped=$($resp.migration_summary.items_skipped)"
    Add-Result "Test 7: Update dock with move_files=false" "PASS" "items_moved=0, items_skipped>0" "moved=$($resp.migration_summary.items_moved), skipped=$($resp.migration_summary.items_skipped)" ""
} else {
    $ms = $resp.migration_summary
    if ($ms) { Write-Output "  migration_summary: moved=$($ms.items_moved), skipped=$($ms.items_skipped), failed=$($ms.items_failed)" }
    Write-Output "  FAIL"
    Add-Result "Test 7: Update dock with move_files=false" "FAIL" "items_moved=0, items_skipped>0" $raw ""
}

# ========== Test 8: Update dock without dangerous changes ==========
Write-Output "`n=== Test 8: Update dock without dangerous changes ==="
$raw = curl.exe -s -X PATCH "$BaseUrl/api/docks/$dockId" -H "Content-Type: application/json" -d '{"name":"Renamed Dock"}'
Write-Output "  Response: $raw"
$resp = $raw | ConvertFrom-Json
if ($resp.migration_summary -eq $null -and $resp.dock.name -eq "Renamed Dock") {
    Write-Output "  PASS - migration_summary is null, name updated"
    Add-Result "Test 8: Update dock without dangerous changes" "PASS" "migration_summary: null, name updated" "migration_summary=null, name=Renamed Dock" ""
} else {
    Write-Output "  FAIL"
    Add-Result "Test 8: Update dock without dangerous changes" "FAIL" "migration_summary: null" $raw ""
}

# ========== Test 9: Path overlap detection ==========
Write-Output "`n=== Test 9: Path overlap detection ==="
$raw = curl.exe -s -X PATCH "$BaseUrl/api/docks/$dockId" -H "Content-Type: application/json" -d "{`"root_path`":`"$($TestRoot -replace '\\','/')/octocat/Hello-World/source`",`"move_files`":true}"
Write-Output "  Response: $raw"
if ($raw -match "overlap") {
    Write-Output "  PASS - Got overlap error"
    Add-Result "Test 9: Path overlap detection" "PASS" "400 BadRequest for path overlap" $raw ""
} else {
    Write-Output "  FAIL - Expected overlap error"
    Add-Result "Test 9: Path overlap detection" "FAIL" "400 BadRequest for path overlap" $raw ""
}

# ========== Test 10: new_path already exists ==========
Write-Output "`n=== Test 10: new_path already exists ==="
$targetPath = "$($TestRootNew2 -replace '\\','/')/octocat/Hello-World/source"
New-Item -ItemType Directory -Force -Path $targetPath | Out-Null
Set-Content -Path "$targetPath/blocker.txt" -Value "blocking file"
$raw = curl.exe -s -X PATCH "$BaseUrl/api/docks/$dockId" -H "Content-Type: application/json" -d "{`"root_path`":`"$($TestRootNew2 -replace '\\','/')`",`"move_files`":true}"
Write-Output "  Response: $raw"
if ($raw -match "already exists") {
    Write-Output "  PASS - Got 'already exists' error"
    Add-Result "Test 10: new_path already exists" "PASS" "400 BadRequest for existing target path" $raw ""
} else {
    Write-Output "  FAIL - Expected 'already exists' error"
    Add-Result "Test 10: new_path already exists" "FAIL" "400 BadRequest for existing target path" $raw ""
}

# ========== Test 11: Migration lock (simulated) ==========
Write-Output "`n=== Test 11: Migration lock (simulated) ==="
$raw = curl.exe -s -X POST "$BaseUrl/api/docks/$dockId/edit-preview" -H "Content-Type: application/json" -d "{`"root_path`":`"$($TestRootNew3 -replace '\\','/')`"}"
Write-Output "  Response: $raw"
$resp = $raw | ConvertFrom-Json
if ($resp.PSObject.Properties.Name -contains "has_running_tasks" -and $resp.PSObject.Properties.Name -contains "running_item_ids") {
    Write-Output "  PASS - has_running_tasks=$($resp.has_running_tasks), running_item_ids count=$($resp.running_item_ids.Count)"
    Add-Result "Test 11: Migration lock (simulated)" "PASS" "Edit-preview includes has_running_tasks field" "has_running_tasks=$($resp.has_running_tasks)" ""
} else {
    Write-Output "  FAIL - has_running_tasks field missing"
    Add-Result "Test 11: Migration lock (simulated)" "FAIL" "has_running_tasks field in response" $raw ""
}

# ========== Cleanup ==========
Write-Output "`n=== Cleanup ==="
$raw = curl.exe -s -X DELETE "$BaseUrl/api/docks/$dockId`?delete_files=true"
Write-Output "  Dock deleted: $raw"
Remove-Item -Recurse -Force $TestRoot -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force $TestRootNew -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force $TestRootNew2 -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force $TestRootNew3 -ErrorAction SilentlyContinue
Write-Output "  Test directories cleaned"

# ========== Summary ==========
Write-Output "`n`n========== TEST SUMMARY =========="
$pass = ($results | Where-Object { $_.Status -eq "PASS" }).Count
$fail = ($results | Where-Object { $_.Status -eq "FAIL" }).Count
Write-Output "PASS: $pass  FAIL: $fail  Total: $($results.Count)"
Write-Output ""
$results | Format-Table -AutoSize
$results | Export-Csv -Path (Join-Path $PSScriptRoot "test-results.csv") -NoTypeInformation
