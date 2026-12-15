#!/usr/bin/env bash
#
# RepoHarbor dependency report — an analyzer, not a gate.
#
# Usage: bash scripts/deps-report.sh [--offline] [--json] [--help]
#
# Offline core (always runs):
#   1. Rust dependency declarations — the workspace table of the root
#      Cargo.toml plus the crate-specific declarations of the member
#      crates (dependencies, dev-dependencies, target sections)
#   2. Dead workspace declarations — declared in the workspace table but
#      never referenced by any member crate
#   3. Cargo.lock analysis — multi-version coexistence statistics and a
#      declaration-vs-lock table (OK / VIOLATION / MISSING; report-level
#      heuristic, no strict semver solving). Workspace members join the
#      same table, with the [workspace.package] version as constraint.
#   4. npm direct-dependency lock table with exact-pin detection
#
# Online probes (default; skipped with --offline; degrade on failure):
#   5. crates.io latest-version drift (read-only API, 10s per request)
#   6. npm audit severity counts (light endpoint, 60s cap)
#   7. npm outdated is NEVER invoked — heavy per-package packument
#      endpoint; run `npm view <pkg> version` interactively instead
#
# Exit codes (the analyzer is not a gate — dependency health never
# enters ./scripts/check.sh or any task acceptance):
#   0  report generated; stale dependencies, vulnerabilities or dead
#      declarations are findings, not failures
#   1  script error (missing repository file, internal failure)
#   2  usage error
#
# Read-only by design: no cargo, no builds, no repository writes; the
# online section only queries public registry endpoints. JSON parsing
# uses node only (no jq). Windows Git Bash compatible: bash, coreutils,
# curl, node. Git records this file as mode 100644, like the other
# non-check scripts in scripts/.

set -euo pipefail

# Resolve the repository root from this script's location.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR/.."

usage() {
    cat <<'EOF'
Usage: bash scripts/deps-report.sh [--offline] [--json] [--help]

Generate the RepoHarbor dependency report (analyzer, not a gate).

  (no args)   offline core + online probes (crates.io, npm audit)
  --offline   skip the online probes; offline core only
  --json      print a single machine-readable JSON object (top-level
              keys: generated_at, mode, git, rust, npm, online,
              warnings) instead of the human report
  --help      print this help and exit

Exit codes: 0 = report generated (findings are not failures);
1 = script error (missing file, internal failure); 2 = usage error.
Dependency health never gates a task.
EOF
}

# ------------------------------------------------------------- arguments --

OFFLINE=0
JSON_MODE=0
for arg in "$@"; do
    case "$arg" in
        --offline)  OFFLINE=1 ;;
        --json)     JSON_MODE=1 ;;
        --help|-h)  usage; exit 0 ;;
        *)
            echo "Error: unknown argument: $arg" >&2
            usage >&2
            exit 2
            ;;
    esac
done

# --------------------------------------------------------- sanity checks --

for f in Cargo.toml Cargo.lock \
         crates/core/Cargo.toml crates/server/Cargo.toml scripts/Cargo.toml \
         frontend/package.json frontend/package-lock.json; do
    if [ ! -f "$f" ]; then
        echo "Error: required repository file missing: $f" >&2
        exit 1
    fi
done

NODE_AVAIL=1
command -v node >/dev/null 2>&1 || NODE_AVAIL=0
CURL_AVAIL=1
command -v curl >/dev/null 2>&1 || CURL_AVAIL=0

if [ "$JSON_MODE" = 1 ] && [ "$NODE_AVAIL" = 0 ]; then
    echo "Error: --json requires node on PATH" >&2
    exit 1
fi

# ---------------------------------------------------------- scratch dir --

T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
# Native node cannot read MSYS paths; hand it a native path when needed.
T_NODE="$T"
if command -v cygpath >/dev/null 2>&1; then
    T_NODE="$(cygpath -w "$T")"
fi

warn() { printf '%s\n' "$1" >> "$T/warnings.txt"; }
: > "$T/warnings.txt"

# ---------------------------------------------------- offline: parsing --

# Root Cargo.toml [workspace.dependencies]: key <TAB> constraint.
# Handles both `key = "x"` and `key = { version = "x", ... }` forms.
awk '
BEGIN { sect = "" }
/^\[/ { sect = $0; next }
sect == "[workspace.dependencies]" && /^[A-Za-z0-9_-]+[[:space:]]*=/ {
    key = $1
    line = $0
    sub(/^[A-Za-z0-9_-]+[[:space:]]*=[[:space:]]*/, "", line)
    ver = "?"
    if (line ~ /^"/) { ver = line; gsub(/^"|"$/, "", ver) }
    else if (line ~ /^\{/) {
        if (match(line, /version[[:space:]]*=[[:space:]]*"[^"]*"/)) {
            ver = substr(line, RSTART, RLENGTH)
            gsub(/version[[:space:]]*=[[:space:]]*"/, "", ver)
            gsub(/"$/, "", ver)
        }
    }
    print key "\t" ver
}
' Cargo.toml > "$T/ws.tsv"

# Member crates: crate-specific declarations
# (key <TAB> constraint <TAB> source). Skips `workspace = true`
# references (counted for dead detection) and path-only / git-only
# dependencies (nothing to compare against a lock).
member_awk='
BEGIN { sect = "" }
/^\[/ { sect = $0; next }
(sect == "[dependencies]" || sect == "[dev-dependencies]" || sect ~ /^\[target\.[^]]*\.dependencies\]$/) && /^[A-Za-z0-9_-]+[[:space:]]*=/ {
    if ($0 ~ /^[A-Za-z0-9_-]+\.workspace/) next
    key = $1
    line = $0
    sub(/^[A-Za-z0-9_-]+[[:space:]]*=[[:space:]]*/, "", line)
    if (line ~ /^\{[[:space:]]*workspace/) next
    ver = ""
    if (line ~ /^"/) { ver = line; gsub(/^"|"$/, "", ver) }
    else if (line ~ /^\{/) {
        if (match(line, /version[[:space:]]*=[[:space:]]*"[^"]*"/)) {
            ver = substr(line, RSTART, RLENGTH)
            gsub(/version[[:space:]]*=[[:space:]]*"/, "", ver)
            gsub(/"$/, "", ver)
        } else next
    } else next
    s = src
    if (sect == "[dev-dependencies]") s = s "-dev"
    else if (sect ~ /^\[target\./) s = s "-target"
    print key "\t" ver "\t" s
}
'
awk -v src=core    "$member_awk" crates/core/Cargo.toml   > "$T/core.tsv"
awk -v src=server  "$member_awk" crates/server/Cargo.toml > "$T/server.tsv"
awk -v src=scripts "$member_awk" scripts/Cargo.toml       > "$T/scripts.tsv"
cat "$T/core.tsv" "$T/server.tsv" "$T/scripts.tsv" > "$T/member.tsv"

# Every declaration (report section 1 and the online probe list).
awk -F'\t' '{ print $1 "\t" $2 "\tworkspace" }' "$T/ws.tsv" > "$T/alldecl.tsv"
cat "$T/member.tsv" >> "$T/alldecl.tsv"

# Dead workspace declarations: no `key = { workspace = true }` and no
# `key.workspace = true` in any member Cargo.toml. grep exits 1 on no
# match, so both greps run inside an if (set -e safe).
: > "$T/dead.tsv"
while IFS=$'\t' read -r key constraint; do
    [ -n "$key" ] || continue
    if ! grep -qE "^[[:space:]]*${key}[[:space:]]*=[[:space:]]*\{[[:space:]]*workspace[[:space:]]*=[[:space:]]*true" \
            crates/core/Cargo.toml crates/server/Cargo.toml scripts/Cargo.toml \
       && ! grep -qE "^[[:space:]]*${key}\.workspace[[:space:]]*=[[:space:]]*true" \
            crates/core/Cargo.toml crates/server/Cargo.toml scripts/Cargo.toml; then
        printf '%s\n' "$key" >> "$T/dead.tsv"
    fi
done < "$T/ws.tsv"

# Cargo.lock: name <TAB> version, one row per [[package]] block.
lock_awk='
function flush() { if (inpkg && name != "") print name "\t" ver }
BEGIN { inpkg = 0; name = ""; ver = "" }
/^\[\[package\]\]/ { flush(); name = ""; ver = ""; inpkg = 1; next }
inpkg && /^name = / && name == "" { sub(/^name = "/, ""); sub(/"$/, ""); name = $0; next }
inpkg && /^version = / && name != "" && ver == "" { sub(/^version = "/, ""); sub(/"$/, ""); ver = $0; next }
END { flush() }
'
awk "$lock_awk" Cargo.lock > "$T/lock.tsv"

# Multi-version coexistence (same shape as the documented external
# cross-check: grep "^name = " Cargo.lock | sort | uniq -d).
multi_names="$(cut -f1 "$T/lock.tsv" | sort | uniq -d)"
if [ -n "$multi_names" ]; then
    multi_count="$(printf '%s\n' "$multi_names" | wc -l)"
else
    multi_count=0
fi
: > "$T/multi.tsv"
if [ "$multi_count" -gt 0 ]; then
    while read -r mn; do
        [ -n "$mn" ] || continue
        vers="$(awk -F'\t' -v n="$mn" '$1 == n { print $2 }' "$T/lock.tsv" | sort -V | paste -sd, -)"
        printf '%s\t%s\n' "$mn" "$vers" >> "$T/multi.tsv"
    done <<< "$multi_names"
fi

# Report-level heuristic: the constraint's leading numeric segments
# (capped at major.minor) must equal the version's leading segments.
ver_prefix_match() {
    local c="$1" v="$2"
    c="${c#^}"; c="${c#\~}"; c="${c#=}"; c="${c#>=}"; c="${c#>}"
    [ -n "$c" ] || return 0
    local IFS=.
    read -ra cp <<< "$c"
    read -ra vp <<< "$v"
    local n=${#cp[@]}
    if [ "$n" -gt 2 ]; then n=2; fi
    local i
    for ((i = 0; i < n; i++)); do
        [ "${cp[i]:-<unset-c>}" = "${vp[i]:-<unset-v>}" ] || return 1
    done
    return 0
}

# Declaration-vs-lock table: name <TAB> constraint <TAB> source <TAB>
# locked <TAB> status. Dead declarations are excluded (nothing
# references them, so there is no lock row to compare).
declare_row() {
    local name="$1" constraint="$2" source="$3"
    local vers v locked status
    vers="$(awk -F'\t' -v n="$name" '$1 == n { print $2 }' "$T/lock.tsv" | sort -V)"
    if [ -z "$vers" ]; then
        status="MISSING"; locked="?"
    else
        status="VIOLATION"; locked=""
        while read -r v; do
            [ -n "$v" ] || continue
            if ver_prefix_match "$constraint" "$v"; then
                status="OK"; locked="$v"
            fi
        done <<< "$vers"
        if [ "$status" != "OK" ]; then
            locked="$(printf '%s\n' "$vers" | paste -sd" " -)"
        fi
    fi
    printf "%s\t%s\t%s\t%s\t%s\n" "$name" "$constraint" "$source" "$locked" "$status" >> "$T/declared.tsv"
}
: > "$T/declared.tsv"
while IFS=$'\t' read -r key constraint; do
    [ -n "$key" ] || continue
    if grep -qxF "$key" "$T/dead.tsv"; then continue; fi
    declare_row "$key" "$constraint" "workspace"
done < "$T/ws.tsv"
while IFS=$'\t' read -r key constraint source; do
    [ -n "$key" ] || continue
    declare_row "$key" "$constraint" "$source"
done < "$T/member.tsv"

# Workspace members join the same table, with the [workspace.package]
# version as their constraint.
ws_version="$(awk '
BEGIN { sect = "" }
/^\[/ { sect = $0; next }
sect == "[workspace.package]" && /^version[[:space:]]*=/ {
    sub(/^version[[:space:]]*=[[:space:]]*"/, ""); sub(/"$/, ""); print; exit
}
' Cargo.toml)"
member_list="$(awk '
BEGIN { sect = "" }
/^\[/ { sect = $0; next }
sect == "[workspace]" && /^members[[:space:]]*=/ {
    line = $0
    sub(/^members[[:space:]]*=[[:space:]]*\[/, "", line)
    sub(/\].*$/, "", line)
    gsub(/"/, "", line)
    gsub(/[[:space:]]/, "", line)
    print line
}
' Cargo.toml)"
IFS=',' read -ra MEMBER_DIRS <<< "$member_list"
for md in "${MEMBER_DIRS[@]}"; do
    [ -n "$md" ] || continue
    mname="$(awk -v d="$md" 'BEGIN { sect = "" }
/^\[/ { sect = $0; next }
sect == "[package]" && /^name[[:space:]]*=/ { sub(/^name[[:space:]]*=[[:space:]]*"/, ""); sub(/"$/, ""); print; exit }
' "$md/Cargo.toml")"
    declare_row "$mname" "$ws_version" "member"
done

# Gaps: every declaration whose locked state is not OK.
awk -F'\t' '$5 != "OK"' "$T/declared.tsv" > "$T/gap.tsv" || true

# ------------------------------------------------- offline: npm table --

: > "$T/npm_deps.tsv"
if [ "$NODE_AVAIL" = 1 ]; then
    if ! node -e '
        const pkg = require("./frontend/package.json");
        const lock = require("./frontend/package-lock.json");
        const deps = { ...pkg.dependencies, ...pkg.devDependencies };
        for (const [name, range] of Object.entries(deps)) {
            const locked = (lock.packages["node_modules/" + name] || {}).version || "?";
            const pin = /^[0-9]/.test(range) ? "exact-pin" : "";
            console.log([name, range, locked, pin].join("\t"));
        }
    ' > "$T/npm_deps.tsv"; then
        : > "$T/npm_deps.tsv"
        warn "npm lock table unavailable: node failed to read frontend/package.json / package-lock.json"
    fi
else
    warn "node not found on PATH; npm sections skipped (exit code unchanged)"
fi
pins_list="$(awk -F'\t' '$4 == "exact-pin" { print $1 }' "$T/npm_deps.tsv" | paste -sd" " -)"

# ---------------------------------------------------- online probes ----

mode="offline"
ONLINE_AVAILABLE="false"
: > "$T/crates_io.tsv"
rm -f "$T/npm_audit_counts.tsv"

if [ "$OFFLINE" = 0 ]; then
    mode="online"
    if [ "$NODE_AVAIL" = 0 ] || [ "$CURL_AVAIL" = 0 ]; then
        warn "online probes skipped: node or curl not found on PATH"
    else
        UA="RepoHarbor-deps-report (https://github.com/lh-hkust/RepoHarbor)"
        online_start="$SECONDS"
        consec_fail=0
        probe_names="$( { cut -f1 "$T/ws.tsv"; cut -f1 "$T/member.tsv"; } | sort -u | grep -vxF -f "$T/dead.tsv" || true)"
        while read -r cname; do
            [ -n "$cname" ] || continue
            if [ "$((SECONDS - online_start))" -gt 120 ]; then
                warn "online budget of 120s exceeded; skipping remaining online probes"
                break
            fi
            # pipefail stays off for this pipeline so a curl failure does
            # not kill the script; PIPESTATUS[0] carries the curl exit code.
            set +o pipefail
            curl -sS --max-time 10 -A "$UA" \
                "https://crates.io/api/v1/crates/${cname}" 2>/dev/null \
              | node -e '
                    let d = "";
                    process.stdin.on("data", c => d += c);
                    process.stdin.on("end", () => {
                        let v = "?";
                        try { const j = JSON.parse(d); v = j.max_stable_version || "?"; } catch (e) {}
                        process.stdout.write(String(v) + "\n");
                    });
                ' > "$T/latest.txt"
            rc="${PIPESTATUS[0]}"
            set -o pipefail
            if [ "$rc" -ne 0 ]; then
                consec_fail=$((consec_fail + 1))
                if [ "$consec_fail" -ge 3 ]; then
                    warn "network unavailable, skipping remaining online probes (crates.io: 3 consecutive failures)"
                    break
                fi
                continue
            fi
            consec_fail=0
            latest="$(cat "$T/latest.txt")"
            # Drift compares the declared (constraint-matching) locked
            # version, not a transitive max, against the latest stable.
            locked_one="$(awk -F'\t' -v n="$cname" '$1 == n { print $4; exit }' "$T/declared.tsv")"
            if [ -z "$locked_one" ]; then locked_one="?"; fi
            if [ "$latest" = "?" ] || [ "$locked_one" = "?" ]; then
                drift="?"
            else
                lmaj="${locked_one%%.*}"; rmaj="${latest%%.*}"
                lrest="${locked_one#*.}"; rrest="${latest#*.}"
                lmin="${lrest%%.*}"; rmin="${rrest%%.*}"
                if [ "$lmaj" != "$rmaj" ]; then drift="major"
                elif [ "$lmin" != "$rmin" ]; then drift="minor"
                else drift="none"; fi
            fi
            printf "%s\t%s\t%s\t%s\n" "$cname" "$locked_one" "$latest" "$drift" >> "$T/crates_io.tsv"
            ONLINE_AVAILABLE="true"
        done <<< "$probe_names"

        # npm audit: light endpoint only. npm audit exits non-zero when it
        # FINDS vulnerabilities — that is a finding, not a failure: wrap
        # with `|| true` and judge the JSON payload, never the exit code.
        if [ "$((SECONDS - online_start))" -le 120 ]; then
            ( cd frontend && timeout 60 npm audit --json ) > "$T/npm_audit.json" 2>/dev/null || true
            audit_line="$(node -e '
                const fs = require("fs");
                try {
                    const j = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
                    const v = j && j.metadata && j.metadata.vulnerabilities;
                    if (!v) { console.log("invalid"); process.exit(0); }
                    const counts = ["critical", "high", "moderate", "low", "info"].map(k => Number(v[k] || 0));
                    counts.push(counts.reduce((a, b) => a + b, 0));
                    console.log(counts.join("\t"));
                } catch (e) { console.log("invalid"); }
            ' "$T_NODE/npm_audit.json")"
            if [ -z "$audit_line" ] || [ "$audit_line" = "invalid" ]; then
                warn "npm audit unavailable (failed or timed out); degraded"
            else
                printf "%s\n" "$audit_line" > "$T/npm_audit_counts.tsv"
                ONLINE_AVAILABLE="true"
            fi
        else
            warn "npm audit skipped: online budget already exceeded"
        fi
    fi
else
    warn "online probes skipped (--offline mode requested)"
fi
warn "npm outdated is never invoked (heavy per-package packument endpoint; use 'npm view <pkg> version' interactively on a connected machine)"

# ------------------------------------------------------------- output ----

gen_ts="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
git_head="$(git rev-parse --short HEAD 2>/dev/null || echo "?")"
git_tag="$(git describe --tags --abbrev=0 2>/dev/null || true)"

if [ "$JSON_MODE" = 1 ]; then
    DEPS_REPORT_DIR="$T_NODE" \
    DEPS_REPORT_GENERATED_AT="$gen_ts" \
    DEPS_REPORT_MODE="$mode" \
    DEPS_REPORT_ONLINE="$ONLINE_AVAILABLE" \
    DEPS_REPORT_GIT_HEAD="$git_head" \
    DEPS_REPORT_GIT_TAG="$git_tag" \
    node <<'NODE'
const fs = require("fs");
const dir = process.env.DEPS_REPORT_DIR;
function tsv(file) {
    const p = dir + "/" + file;
    if (!fs.existsSync(p)) return [];
    return fs.readFileSync(p, "utf8").split("\n")
        .filter(l => l.length > 0).map(l => l.split("\t"));
}
const declared = tsv("declared.tsv").map(r => ({
    name: r[0], constraint: r[1], source: r[2], locked: r[3], status: r[4],
}));
const dead = tsv("dead.tsv").map(r => r[0]);
const multi = {};
for (const r of tsv("multi.tsv")) multi[r[0]] = r[1].split(",");
const lockGap = tsv("gap.tsv").map(r => ({
    name: r[0], constraint: r[1], source: r[2], locked: r[3], status: r[4],
}));
const directDeps = tsv("npm_deps.tsv").map(r => ({
    name: r[0], range: r[1], locked: r[2], pin: r[3] || null,
}));
const pins = directDeps.filter(d => d.pin === "exact-pin").map(d => d.name);
const cratesIo = tsv("crates_io.tsv").map(r => ({
    name: r[0], locked: r[1], latest: r[2], drift: r[3],
}));
let npmAudit = null;
const audit = tsv("npm_audit_counts.tsv")[0];
if (audit) {
    npmAudit = { critical: +audit[0], high: +audit[1], moderate: +audit[2],
                 low: +audit[3], info: +audit[4], total: +audit[5] };
}
const warnings = fs.existsSync(dir + "/warnings.txt")
    ? fs.readFileSync(dir + "/warnings.txt", "utf8").split("\n").filter(l => l.length > 0)
    : [];
const report = {
    generated_at: process.env.DEPS_REPORT_GENERATED_AT,
    mode: process.env.DEPS_REPORT_MODE,
    git: { head: process.env.DEPS_REPORT_GIT_HEAD,
           tag: process.env.DEPS_REPORT_GIT_TAG || null },
    rust: { declared: declared, dead: dead, multi_versions: multi, lock_gap: lockGap },
    npm: { direct_deps: directDeps, pins: pins },
    online: { available: process.env.DEPS_REPORT_ONLINE === "true",
              crates_io: cratesIo, npm_audit: npmAudit },
    warnings: warnings,
};
console.log(JSON.stringify(report, null, 2));
NODE
    exit 0
fi

echo "# RepoHarbor dependency report"
printf "generated: %s   mode: %s   git: %s" "$gen_ts" "$mode" "$git_head"
if [ -n "$git_tag" ]; then printf "   (tag: %s)" "$git_tag"; fi
echo
echo

n_all="$(wc -l < "$T/alldecl.tsv")"
echo "## 1. Rust dependency declarations ($n_all)"
echo "name                    constraint  source"
while IFS=$'\t' read -r n c s; do
    printf "%-23s %-11s %s\n" "$n" "$c" "$s"
done < "$T/alldecl.tsv"
echo

n_dead="$(wc -l < "$T/dead.tsv")"
echo "## 2. Dead workspace declarations ($n_dead)"
if [ "$n_dead" -eq 0 ]; then
    echo "none - every workspace declaration is referenced by a member crate"
else
    cat "$T/dead.tsv"
fi
echo

n_lock="$(wc -l < "$T/lock.tsv")"
echo "## 3. Cargo.lock analysis ($n_lock packages)"
echo "### 3a. Multi-version coexistence ($multi_count crates)"
echo "cross-check: grep '^name = ' Cargo.lock | sort | uniq -d | wc -l"
if [ "$multi_count" -gt 0 ]; then
    while IFS=$'\t' read -r mn mv; do
        printf "%s: %s\n" "$mn" "$mv"
    done < "$T/multi.tsv"
fi
echo "### 3b. Declarations vs lock (gaps: $(wc -l < "$T/gap.tsv"))"
echo "name                    constraint  source          locked                      status"
while IFS=$'\t' read -r n c s l st; do
    printf "%-23s %-11s %-15s %-27s %s\n" "$n" "$c" "$s" "$l" "$st"
done < "$T/declared.tsv"
echo

echo "## 4. npm direct dependencies ($(wc -l < "$T/npm_deps.tsv"))"
echo "name                                    range          locked        pin"
while IFS=$'\t' read -r n r l p; do
    printf "%-39s %-14s %-13s %s\n" "$n" "$r" "$l" "$p"
done < "$T/npm_deps.tsv"
n_pins="$(awk -F'\t' '$4 == "exact-pin"' "$T/npm_deps.tsv" | wc -l)"
echo "exact pins ($n_pins): ${pins_list:-none}"
echo

echo "## 5. Online probes (mode: $mode)"
if [ "$OFFLINE" = 1 ]; then
    echo "crates.io: skipped (--offline)"
    echo "npm audit: skipped (--offline)"
else
    n_crates="$(wc -l < "$T/crates_io.tsv")"
    if [ "$n_crates" -gt 0 ]; then
        echo "crates.io latest-version drift ($n_crates):"
        echo "name                    locked                  latest                  drift"
        while IFS=$'\t' read -r n l la d; do
            printf "%-23s %-23s %-23s %s\n" "$n" "$l" "$la" "$d"
        done < "$T/crates_io.tsv"
    else
        echo "crates.io: unavailable (see warnings)"
    fi
    if [ -f "$T/npm_audit_counts.tsv" ]; then
        read -r ac ah am al ai at < "$T/npm_audit_counts.tsv"
        echo "npm audit: $at vulnerabilities (critical $ac, high $ah, moderate $am, low $al, info $ai)"
    else
        echo "npm audit: unavailable (see warnings)"
    fi
fi
echo "npm outdated: never invoked - heavy per-package packument endpoint; run 'npm view <pkg> version' interactively on a connected machine"
echo

n_warn="$(wc -l < "$T/warnings.txt")"
echo "## Warnings ($n_warn)"
if [ "$n_warn" -gt 0 ]; then
    cat "$T/warnings.txt"
else
    echo "none"
fi
exit 0
