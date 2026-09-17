#Requires -Version 5.1
<#
.SYNOPSIS
    Automated repo hygiene scanner for RepoHarbor.
.DESCRIPTION
    Scans all 8 audit domains and reports PASS/FAIL for each check.
    Outputs a structured report suitable for audit reporting.
.PARAMETER RepoRoot
    Root directory of the repository. Defaults to script parent's parent.
.EXAMPLE
    .\scripts\scan-repo.ps1
    .\scripts\scan-repo.ps1 -RepoRoot "C:\path\to\repo"
#>
param(
    [string]$RepoRoot = (Resolve-Path "$PSScriptRoot/..").Path
)

$ErrorActionPreference = "Continue"
Set-Location $RepoRoot

$results = [System.Collections.ArrayList]::new()
$warnings = [System.Collections.ArrayList]::new()

function Add-Result {
    param([string]$Section, [string]$Check, [string]$Status, [string]$Notes = "")
    $results.Add([PSCustomObject]@{
        Section = $Section
        Check   = $Check
        Status  = $Status
        Notes   = $Notes
    }) | Out-Null
}

function Add-Warning {
    param([string]$Message)
    $warnings.Add($Message) | Out-Null
}

# ── S1: Gitignore & Temporary Files ──────────────────────────────────

Write-Host "`n=== S1: Gitignore & Temporary Files ===" -ForegroundColor Cyan

# Check .comet/ tracked
$cometTracked = git ls-files ".comet/" 2>$null
if ($cometTracked) {
    Add-Result "S1" ".comet/ not tracked" "FAIL" "$($cometTracked.Count) files tracked"
} else {
    Add-Result "S1" ".comet/ not tracked" "PASS"
}

# Check .superpowers/ tracked
$spTracked = git ls-files ".superpowers/" 2>$null
if ($spTracked) {
    Add-Result "S1" ".superpowers/ not tracked" "FAIL" "$($spTracked.Count) files tracked"
} else {
    Add-Result "S1" ".superpowers/ not tracked" "PASS"
}

# Check .test-data/ tracked
$tdTracked = git ls-files ".test-data/" 2>$null
if ($tdTracked) {
    Add-Result "S1" ".test-data/ not tracked" "FAIL" "$($tdTracked.Count) files tracked"
} else {
    Add-Result "S1" ".test-data/ not tracked" "PASS"
}

# Check *.log tracked
$logTracked = git ls-files "*.log" "*.log.err" 2>$null
if ($logTracked) {
    Add-Result "S1" "No *.log tracked" "FAIL" "$($logTracked.Count) files tracked"
} else {
    Add-Result "S1" "No *.log tracked" "PASS"
}

# Check *.db tracked
$dbTracked = git ls-files "*.db" "*.db-journal" 2>$null
if ($dbTracked) {
    Add-Result "S1" "No *.db tracked" "FAIL" "$($dbTracked.Count) files tracked"
} else {
    Add-Result "S1" "No *.db tracked" "PASS"
}

# Check .env tracked (except .env.example)
$envTracked = git ls-files ".env" 2>$null | Where-Object { $_ -notmatch '\.env\.example$' }
if ($envTracked) {
    Add-Result "S1" ".env not tracked" "FAIL"
} else {
    Add-Result "S1" ".env not tracked" "PASS"
}

# Check nested .comet/ in openspec
$nestedComet = git ls-files "openspec/changes/*/.comet/" 2>$null
if ($nestedComet) {
    Add-Result "S1" "Nested .comet/ not tracked" "FAIL" "$($nestedComet.Count) files tracked"
} else {
    Add-Result "S1" "Nested .comet/ not tracked" "PASS"
}

# ── S2: Lock Files & Registries ──────────────────────────────────────

Write-Host "`n=== S2: Lock Files & Registries ===" -ForegroundColor Cyan

# Check Cargo.lock tracked
$cargoLock = git ls-files "Cargo.lock" 2>$null
if ($cargoLock) {
    Add-Result "S2" "Cargo.lock tracked" "PASS"
} else {
    Add-Result "S2" "Cargo.lock tracked" "FAIL" "Cargo.lock not tracked"
}

# Check package-lock.json for internal registry URLs
$pkgLockPath = "$RepoRoot/frontend/package-lock.json"
if (Test-Path $pkgLockPath) {
    $pkgLockContent = Get-Content $pkgLockPath -Raw
    $internalUrls = ([regex]::Matches($pkgLockContent, 'cmc\.centralrepo')) | Measure-Object | Select-Object -ExpandProperty Count
    if ($internalUrls -gt 0) {
        Add-Result "S2" "package-lock.json clean registry" "FAIL" "$internalUrls internal registry URLs found"
    } else {
        Add-Result "S2" "package-lock.json clean registry" "PASS"
    }
} else {
    Add-Result "S2" "package-lock.json clean registry" "N/A" "package-lock.json not found"
}

# Check .npmrc has registry line
$npmrcPath = "$RepoRoot/frontend/.npmrc"
if (Test-Path $npmrcPath) {
    $npmrcContent = Get-Content $npmrcPath -Raw
    if ($npmrcContent -match 'registry=') {
        Add-Result "S2" ".npmrc has registry line" "PASS"
    } else {
        Add-Result "S2" ".npmrc has registry line" "FAIL" "No registry= line in .npmrc"
    }
} else {
    Add-Result "S2" ".npmrc has registry line" "FAIL" ".npmrc not found"
}

# Check Dockerfile copies .npmrc
$dockerfilePath = "$RepoRoot/Dockerfile"
if (Test-Path $dockerfilePath) {
    $dockerfileContent = Get-Content $dockerfilePath -Raw
    if ($dockerfileContent -match '\.npmrc') {
        Add-Result "S2" "Dockerfile copies .npmrc" "PASS"
    } else {
        Add-Result "S2" "Dockerfile copies .npmrc" "FAIL" "Dockerfile does not copy .npmrc"
    }
} else {
    Add-Result "S2" "Dockerfile copies .npmrc" "N/A" "Dockerfile not found"
}

# ── S3: Root Layout & Unmanaged Files ─────────────────────────────────

Write-Host "`n=== S3: Root Layout & Unmanaged Files ===" -ForegroundColor Cyan

# Check for stray scripts at root (non-standard files)
$rootFiles = Get-ChildItem $RepoRoot -File | Select-Object -ExpandProperty Name
$strayScripts = $rootFiles | Where-Object { $_ -match '\.(py|sh|ps1)$' -and $_ -notmatch '^(setup|install)' }
if ($strayScripts) {
    Add-Result "S3" "No stray scripts at root" "FAIL" "Found: $($strayScripts -join ', ')"
} else {
    Add-Result "S3" "No stray scripts at root" "PASS"
}

# Check for hardcoded paths
$hardcodedPaths = git grep -l 'C:\\Users\\' 2>$null
if ($hardcodedPaths) {
    Add-Result "S3" "No hardcoded paths" "FAIL" "Found in: $($hardcodedPaths -join ', ')"
} else {
    Add-Result "S3" "No hardcoded paths" "PASS"
}

# Check for username leakage
$usernameLeak = git grep -l 'l00511986' 2>$null
if ($usernameLeak) {
    Add-Result "S3" "No username leakage" "FAIL" "Found in: $($usernameLeak -join ', ')"
} else {
    Add-Result "S3" "No username leakage" "PASS"
}

# ── S4: Port & Healthcheck ───────────────────────────────────────────

Write-Host "`n=== S4: Port & Healthcheck ===" -ForegroundColor Cyan

# Check for hardcoded port 8080
$port8080 = git grep -n '8080' 2>$null
if ($port8080) {
    Add-Result "S4" "No hardcoded 8080" "FAIL" "$($port8080.Count) references to 8080"
} else {
    Add-Result "S4" "No hardcoded 8080" "PASS"
}

# Check for health endpoint
$healthEndpoint = git grep -l '/api/health' 2>$null
if ($healthEndpoint) {
    Add-Result "S4" "Health endpoint exists" "PASS"
} else {
    Add-Result "S4" "Health endpoint exists" "FAIL" "No /api/health endpoint found"
}

# Check for DEFAULT_PORT constant
$portConst = git grep -l 'DEFAULT_PORT' 2>$null
if ($portConst) {
    Add-Result "S4" "Port centralized as constant" "PASS"
} else {
    Add-Result "S4" "Port centralized as constant" "FAIL" "No DEFAULT_PORT constant found"
}

# ── S5: Commit Conventions ───────────────────────────────────────────

Write-Host "`n=== S5: Commit Conventions ===" -ForegroundColor Cyan

# Check for commit-msg hook
$commitMsgHook = git ls-files ".githooks/commit-msg" 2>$null
if ($commitMsgHook) {
    Add-Result "S5" "commit-msg hook exists" "PASS"
} else {
    $hookSample = Test-Path "$RepoRoot/.git/hooks/commit-msg.sample"
    $realHook = Test-Path "$RepoRoot/.git/hooks/commit-msg"
    if ($realHook -and -not $hookSample) {
        Add-Result "S5" "commit-msg hook exists" "PASS"
    } else {
        Add-Result "S5" "commit-msg hook exists" "FAIL"
    }
}

# Check for pre-commit hook
$preCommitHook = git ls-files ".githooks/pre-commit" 2>$null
if ($preCommitHook) {
    Add-Result "S5" "pre-commit hook exists" "PASS"
} else {
    $realHook = Test-Path "$RepoRoot/.git/hooks/pre-commit"
    if ($realHook) {
        Add-Result "S5" "pre-commit hook exists" "PASS"
    } else {
        Add-Result "S5" "pre-commit hook exists" "FAIL"
    }
}

# Check for AGENTS.md
if (Test-Path "$RepoRoot/AGENTS.md") {
    Add-Result "S5" "AGENTS.md exists" "PASS"
} else {
    Add-Result "S5" "AGENTS.md exists" "FAIL"
}

# Check recent commits for CJK characters
$recentCommits = git log --oneline -20 --format='%s' 2>$null
$cjkCommits = $recentCommits | Where-Object { $_ -match '[\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff]' }
if ($cjkCommits) {
    Add-Result "S5" "English-only commits" "FAIL" "$($cjkCommits.Count) of last 20 commits contain CJK"
} else {
    Add-Result "S5" "English-only commits" "PASS"
}

# ── S6: Build Management ──────────────────────────────────────────────

Write-Host "`n=== S6: Build Management ===" -ForegroundColor Cyan

# Check build script for hardcoded Inno Setup version
$buildScript = Get-Content "$RepoRoot/scripts/build-release.ps1" -Raw -ErrorAction SilentlyContinue
if ($buildScript) {
    if ($buildScript -match 'Inno Setup 6') {
        Add-Result "S6" "Dynamic tool version detection" "FAIL" "Hardcoded 'Inno Setup 6' found"
    } elseif ($buildScript -match 'Inno Setup \*') {
        Add-Result "S6" "Dynamic tool version detection" "PASS" "Uses wildcard pattern"
    } elseif ($buildScript -match 'HKLM.*Inno') {
        Add-Result "S6" "Dynamic tool version detection" "PASS" "Uses registry query"
    } else {
        Add-Result "S6" "Dynamic tool version detection" "WARN" "Could not determine detection method"
    }
} else {
    Add-Result "S6" "Dynamic tool version detection" "N/A" "Build script not found"
}

# Check CI for continue-on-error on test job
$ciFiles = Get-ChildItem "$RepoRoot/.github/workflows" -Filter "*.yml" -ErrorAction SilentlyContinue
foreach ($ciFile in $ciFiles) {
    $ciContent = Get-Content $ciFile.FullName -Raw
    if ($ciContent -match 'continue-on-error:\s*true') {
        Add-Result "S6" "Test job not continue-on-error" "FAIL" "Found in $($ciFile.Name)"
    }
}
if ($results | Where-Object { $_.Check -eq "Test job not continue-on-error" -and $_.Status -eq "FAIL" }) {
    # Already added
} else {
    Add-Result "S6" "Test job not continue-on-error" "PASS"
}

# Check build jobs depend on test
$buildReleaseContent = Get-Content "$RepoRoot/.github/workflows/build-release.yml" -Raw -ErrorAction SilentlyContinue
if ($buildReleaseContent) {
    if ($buildReleaseContent -match 'needs:\s*test') {
        Add-Result "S6" "Build jobs need test" "PASS"
    } else {
        Add-Result "S6" "Build jobs need test" "FAIL" "Build jobs don't depend on test"
    }
} else {
    Add-Result "S6" "Build jobs need test" "N/A" "build-release.yml not found"
}

# Check for SHA256 checksums generation
if ($buildScript -match 'SHA256|sha256sum|Get-FileHash.*SHA256') {
    Add-Result "S6" "SHA256 checksums generated" "PASS"
} else {
    Add-Result "S6" "SHA256 checksums generated" "FAIL"
}

# Check for hidden console windows in launcher scripts
$startBat = Get-Content "$RepoRoot/scripts/installer/start.bat" -Raw -ErrorAction SilentlyContinue
if ($startBat) {
    if ($startBat -match 'start\s+/b' -or $startBat -match 'wscript' -or $startBat -match 'powershell.*-WindowStyle\s+Hidden') {
        Add-Result "S6" "No hidden console windows" "PASS"
    } else {
        Add-Result "S6" "No hidden console windows" "WARN" "Review launcher for console window behavior"
    }
} else {
    Add-Result "S6" "No hidden console windows" "N/A" "start.bat not found"
}

# Check for code signing
if ($buildScript -match 'signtool|SignTool|code.signing') {
    Add-Result "S6" "Code signing configured" "PASS"
} else {
    $issContent = Get-Content "$RepoRoot/scripts/installer/repoharbor.iss" -Raw -ErrorAction SilentlyContinue
    if ($issContent -match 'SignTool') {
        Add-Result "S6" "Code signing configured" "PASS" "SignTool referenced in .iss"
    } elseif ($issContent -match 'reserved for future|deferred') {
        Add-Result "S6" "Code signing configured" "WARN" "Documented as deferred"
    } else {
        Add-Result "S6" "Code signing configured" "FAIL" "No code signing found"
    }
}

# ── S7: Version Management ────────────────────────────────────────────

Write-Host "`n=== S7: Version Management ===" -ForegroundColor Cyan

# Check for workspace.package version
$cargoTomlContent = Get-Content "$RepoRoot/Cargo.toml" -Raw
if ($cargoTomlContent -match '\[workspace\.package\].*?version\s*=\s*"([^"]*)"') {
    $cargoVersion = $matches[1]
    Add-Result "S7" "Workspace package version exists" "PASS" "Version: $cargoVersion"
} else {
    $cargoVersion = $null
    Add-Result "S7" "Workspace package version exists" "FAIL" "No [workspace.package] version found"
}

# Check all crates use version.workspace = true
$cargoFiles = Get-ChildItem "$RepoRoot/crates" -Recurse -Filter "Cargo.toml"
$nonWorkspaceVersions = @()
foreach ($file in $cargoFiles) {
    $content = Get-Content $file.FullName -Raw
    if ($content -match 'version\s*=\s*"[^"]*"' -and $content -notmatch 'version\.workspace') {
        $nonWorkspaceVersions += $file.FullName
    }
}
if ($nonWorkspaceVersions.Count -eq 0) {
    Add-Result "S7" "All crates version.workspace = true" "PASS"
} else {
    Add-Result "S7" "All crates version.workspace = true" "FAIL" "Non-workspace: $($nonWorkspaceVersions -join ', ')"
}

# Check frontend package.json version matches Cargo
$pkgJsonContent = Get-Content "$RepoRoot/frontend/package.json" -Raw | ConvertFrom-Json
$frontendVersion = $pkgJsonContent.version
if ($cargoVersion -and $frontendVersion -eq $cargoVersion) {
    Add-Result "S7" "Frontend version matches Cargo" "PASS" "Both: $cargoVersion"
} else {
    Add-Result "S7" "Frontend version matches Cargo" "FAIL" "Cargo: $cargoVersion, Frontend: $frontendVersion"
}

# Check CI reads version from cargo metadata
if ($buildReleaseContent -match 'cargo metadata') {
    Add-Result "S7" "CI reads from cargo metadata" "PASS"
} else {
    Add-Result "S7" "CI reads from cargo metadata" "FAIL" "CI doesn't use cargo metadata"
}

# Check build script reads version from cargo metadata
if ($buildScript -match 'cargo metadata') {
    Add-Result "S7" "Build script reads from cargo metadata" "PASS"
} else {
    Add-Result "S7" "Build script reads from cargo metadata" "FAIL"
}

# Check installer version matches
$issContent = Get-Content "$RepoRoot/scripts/installer/repoharbor.iss" -Raw -ErrorAction SilentlyContinue
if ($issContent -match 'Version.*"([^"]*)"') {
    $issVersion = $matches[1]
    if ($issVersion -eq $cargoVersion) {
        Add-Result "S7" "Installer version matches Cargo" "PASS" "Both: $cargoVersion"
    } else {
        Add-Result "S7" "Installer version matches Cargo" "FAIL" "ISS: $issVersion, Cargo: $cargoVersion"
    }
} else {
    Add-Result "S7" "Installer version matches Cargo" "N/A" "Could not extract version from .iss"
}

# Count version occurrences across files
$versionPattern = if ($cargoVersion) { [regex]::Escape($cargoVersion) } else { '0\.3\.0' }
$versionFiles = git grep -l $versionPattern 2>$null
$versionFileCount = ($versionFiles | Measure-Object).Count
if ($versionFileCount -gt 3) {
    Add-Result "S7" "No version in >3 files without SSOT" "WARN" "Version found in $versionFileCount files"
} else {
    Add-Result "S7" "No version in >3 files without SSOT" "PASS" "Version in $versionFileCount files"
}

# Check for Conventional Commits
$commitTypes = git log --oneline -20 --format='%s' 2>$null | Where-Object { $_ -match '^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)\(' }
$totalCommits = ($recentCommits | Measure-Object).Count
if ($commitTypes -and $commitTypes.Count -ge $totalCommits * 0.5) {
    Add-Result "S7" "Conventional Commits used" "PASS" "$($commitTypes.Count)/$totalCommits commits use conventional format"
} else {
    Add-Result "S7" "Conventional Commits used" "FAIL" "Less than 50% of commits use conventional format"
}

# ── S8: Release Process ──────────────────────────────────────────────

Write-Host "`n=== S8: Release Process ===" -ForegroundColor Cyan

# Check for git tags
$gitTags = git tag --list 2>$null
if ($gitTags) {
    Add-Result "S8" "Git tags exist" "PASS" "$($gitTags.Count) tags found"
    # Check tag format
    $validTags = $gitTags | Where-Object { $_ -match '^v\d+\.\d+\.\d+' }
    if ($validTags.Count -eq $gitTags.Count) {
        Add-Result "S8" "Tags follow vX.Y.Z format" "PASS"
    } else {
        Add-Result "S8" "Tags follow vX.Y.Z format" "FAIL" "Some tags don't match vX.Y.Z"
    }
    # Check latest tag matches Cargo version
    $latestTag = $gitTags | Select-Object -Last 1
    $tagVersion = $latestTag -replace '^v', ''
    if ($cargoVersion -and $tagVersion -eq $cargoVersion) {
        Add-Result "S8" "Latest tag matches Cargo version" "PASS" "Both: $cargoVersion"
    } elseif ($cargoVersion) {
        Add-Warning "Latest tag ($latestTag) does not match Cargo.toml version ($cargoVersion)"
        Add-Result "S8" "Latest tag matches Cargo version" "WARN" "Tag: $latestTag, Cargo: $cargoVersion"
    }
} else {
    Add-Result "S8" "Git tags exist" "FAIL" "No git tags found"
    Add-Result "S8" "Tags follow vX.Y.Z format" "N/A"
    Add-Warning "No git tags found - release pipeline is untested"
}

# Check for CHANGELOG.md
if (Test-Path "$RepoRoot/CHANGELOG.md") {
    $changelogContent = Get-Content "$RepoRoot/CHANGELOG.md" -Raw
    if ($changelogContent -match 'Keep a Changelog') {
        Add-Result "S8" "CHANGELOG.md exists" "PASS"
        Add-Result "S8" "CHANGELOG follows Keep a Changelog" "PASS"
    } else {
        Add-Result "S8" "CHANGELOG.md exists" "PASS"
        Add-Result "S8" "CHANGELOG follows Keep a Changelog" "WARN" "Format reference not found"
    }
} else {
    Add-Result "S8" "CHANGELOG.md exists" "FAIL"
    Add-Result "S8" "CHANGELOG follows Keep a Changelog" "N/A"
}

# Check for RELEASING.md
if (Test-Path "$RepoRoot/RELEASING.md") {
    Add-Result "S8" "RELEASING.md exists" "PASS"
} else {
    Add-Result "S8" "RELEASING.md exists" "FAIL"
}

# Check CI triggers on tags
if ($buildReleaseContent -match 'tags:.*v\*') {
    Add-Result "S8" "CI triggers on push: tags: v*" "PASS"
} else {
    Add-Result "S8" "CI triggers on push: tags: v*" "FAIL"
}

# Check CI enforces fmt and clippy
$ciContent = Get-Content "$RepoRoot/.github/workflows/ci.yml" -Raw -ErrorAction SilentlyContinue
if ($ciContent) {
    if ($ciContent -match 'cargo fmt --check' -and $ciContent -match 'cargo clippy.*-D warnings') {
        Add-Result "S8" "CI enforces fmt + clippy" "PASS"
    } else {
        Add-Result "S8" "CI enforces fmt + clippy" "FAIL" "Missing fmt or clippy in ci.yml"
    }
} else {
    # Check build-release.yml
    if ($buildReleaseContent -match 'cargo fmt --check' -and $buildReleaseContent -match 'cargo clippy.*-D warnings') {
        Add-Result "S8" "CI enforces fmt + clippy" "PASS" "Found in build-release.yml"
    } else {
        Add-Result "S8" "CI enforces fmt + clippy" "FAIL"
    }
}

# Check for PR-level CI workflow
if (Test-Path "$RepoRoot/.github/workflows/ci.yml") {
    $ciContent = Get-Content "$RepoRoot/.github/workflows/ci.yml" -Raw
    if ($ciContent -match 'pull_request' -and $ciContent -match 'push:.*main') {
        Add-Result "S8" "PR-level CI workflow exists" "PASS"
    } else {
        Add-Result "S8" "PR-level CI workflow exists" "WARN" "ci.yml exists but may not trigger on PRs"
    }
} else {
    Add-Result "S8" "PR-level CI workflow exists" "FAIL" "No ci.yml found"
}

# Check for SHA256SUMS.txt in build scripts
if ($buildScript -match 'SHA256SUMS' -or $buildScript -match 'Get-FileHash.*SHA256') {
    Add-Result "S8" "SHA256SUMS.txt in artifacts" "PASS"
} else {
    $buildShContent = Get-Content "$RepoRoot/scripts/build-release.sh" -Raw -ErrorAction SilentlyContinue
    if ($buildShContent -match 'SHA256SUMS|sha256sum') {
        Add-Result "S8" "SHA256SUMS.txt in artifacts" "PASS"
    } else {
        Add-Result "S8" "SHA256SUMS.txt in artifacts" "FAIL"
    }
}

# Check health endpoint reports version
$healthCode = git grep -l 'CARGO_PKG_VERSION' 2>$null
if ($healthCode) {
    Add-Result "S8" "Health reports correct version" "PASS" "CARGO_PKG_VERSION used in code"
} else {
    Add-Result "S8" "Health reports correct version" "FAIL" "CARGO_PKG_VERSION not found in code"
}

# ── Summary ──────────────────────────────────────────────────────────

Write-Host "`n========================================" -ForegroundColor Cyan
Write-Host "  AUDIT SCAN SUMMARY" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

$passCount = ($results | Where-Object { $_.Status -eq "PASS" }).Count
$failCount = ($results | Where-Object { $_.Status -eq "FAIL" }).Count
$warnCount = ($results | Where-Object { $_.Status -eq "WARN" }).Count
$naCount = ($results | Where-Object { $_.Status -eq "N/A" }).Count

Write-Host "  PASS: $passCount  |  FAIL: $failCount  |  WARN: $warnCount  |  N/A: $naCount" -ForegroundColor White
Write-Host ""

if ($failCount -gt 0) {
    Write-Host "FAILED CHECKS:" -ForegroundColor Red
    $results | Where-Object { $_.Status -eq "FAIL" } | ForEach-Object {
        Write-Host "  [$($_.Section)] $($_.Check): $($_.Notes)" -ForegroundColor Red
    }
    Write-Host ""
}

if ($warnCount -gt 0) {
    Write-Host "WARNINGS:" -ForegroundColor Yellow
    $results | Where-Object { $_.Status -eq "WARN" } | ForEach-Object {
        Write-Host "  [$($_.Section)] $($_.Check): $($_.Notes)" -ForegroundColor Yellow
    }
    Write-Host ""
}

if ($warnings.Count -gt 0) {
    Write-Host "ADDITIONAL WARNINGS:" -ForegroundColor Yellow
    foreach ($w in $warnings) {
        Write-Host "  $w" -ForegroundColor Yellow
    }
    Write-Host ""
}

Write-Host "Full results table:" -ForegroundColor Cyan
$results | Format-Table -AutoSize

Write-Host ""
Write-Host "Scan complete. Use audit-checklist.md for manual review of items marked N/A or WARN." -ForegroundColor Green
