#!/usr/bin/env node
// RepoHarbor version bump and consistency verification tool.
//
// Usage:
//   node scripts/release-bump.mjs <newVersion> <previousVersion> <releaseDate> [--dry-run]
//   node scripts/release-bump.mjs --verify
//
// Bump mode rewrites the 15 explicit version-bearing positions across 8 files
// with fail-fast once semantics: every replacement target must occur exactly
// once, otherwise the tool exits 1. --dry-run runs the same detection and
// validation but writes nothing.
//
// Verify mode needs no arguments: it reads the workspace version from the root
// Cargo.toml [workspace.package] and checks all 15 explicit positions against
// it. Exit 0 with "PASS" when everything agrees; exit 1 with "FAIL" lines
// naming file, expected and actual on any mismatch. It doubles as the jq-free
// equivalent of `cargo metadata ... | jq '.packages[].version'` (jq is a CI
// prerequisite, not a local one) and as an any-time self-check of main.
//
// Hidden fallback positions (the installer #define and the build-script
// fallbacks, which only take effect on non-CI paths — the CI path overrides
// the version via build-release.ps1 /DVersion — and have not tracked any
// release since the v0.6/v0.7 era) are reported as WARN lines without
// affecting the exit code: failing on them would keep "current main is
// consistent" permanently red and drown out real explicit-position errors.
// Fixing them is a separate cleanup task, not a release gate.
//
// Exit codes: 0 success (dry-run preview, apply, or verify PASS);
//             1 consistency failure (once semantics broken, verify mismatch);
//             2 usage error.
//
// Node >= 20 (repository standard). Standard library only (node:fs, node:path,
// node:url); zero npm dependencies, no interactive input. Runs from any
// working directory. See docs/contributing/versioning.md.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPT_DIR, '..');
const COMPARE_URL = 'https://github.com/lh-hkust/RepoHarbor/compare';
const LOCK_CRATES = ['generate-mock-trend', 'repoharbor-core', 'repoharbor-server'];

const usage = () => {
  console.error('usage: node scripts/release-bump.mjs <newVersion> <previousVersion> <releaseDate> [--dry-run]');
  console.error('       node scripts/release-bump.mjs --verify');
  console.error('exit codes: 0 success, 1 consistency failure, 2 usage error');
  process.exit(2);
};

const fail = (message) => {
  console.error(`FAIL: ${message}`);
  process.exit(1);
};

const read = (relPath) => readFileSync(join(ROOT, relPath), 'utf8');

const occurrences = (text, needle) => text.split(needle).length - 1;

// Replace exactly one occurrence of `from` with `to`; exit 1 otherwise.
const once = (text, from, to, file, what) => {
  const count = occurrences(text, from);
  if (count !== 1) {
    fail(`${file} (${what}): expected exactly one occurrence of ${JSON.stringify(from)}, found ${count}`);
  }
  return text.replace(from, to);
};

// Read the workspace version from the root Cargo.toml [workspace.package].
const workspaceVersion = (text) => {
  const lines = text.split('\n');
  let inSection = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '[workspace.package]') {
      inSection = true;
      continue;
    }
    if (inSection && trimmed.startsWith('[')) return null;
    if (inSection) {
      const match = trimmed.match(/^version = "([^"]+)"$/);
      if (match) return match[1];
    }
  }
  return null;
};

// Drop every "[Unreleased]:" link line that does not point at
// compare/v<previous>...HEAD, then require exactly one current
// [Unreleased] link line to remain. Applies to both CHANGELOG files' link
// regions (the zh file has the historical precedent of stale duplicate
// lines; the en file currently has none).
const dropStaleUnreleasedLinks = (text, previous, file) => {
  const currentNeedle = `compare/v${previous}...HEAD`;
  const kept = [];
  let current = 0;
  let dropped = 0;
  for (const line of text.split('\n')) {
    if (/^\[Unreleased\]:/.test(line)) {
      if (line.includes(currentNeedle)) {
        current += 1;
        kept.push(line);
      } else {
        dropped += 1;
      }
    } else {
      kept.push(line);
    }
  }
  if (current === 0) {
    fail(`${file}: no [Unreleased] link pointing at v${previous}...HEAD — inspect manually`);
  }
  return { text: kept.join('\n'), dropped };
};

// --- bump mode -----------------------------------------------------------------

const bump = (next, previous, date, dryRun) => {
  const results = [];

  const rewrite = (relPath, positions, transform) => {
    const before = read(relPath);
    const after = transform(before);
    if (after === before) {
      fail(`${relPath}: no version position matched — nothing to change`);
    }
    if (!dryRun) writeFileSync(join(ROOT, relPath), after);
    results.push({ file: relPath, positions });
  };

  // Position 1: Cargo.toml [workspace.package] version (members inherit
  // via version.workspace = true and carry no literal version).
  rewrite('Cargo.toml', 'workspace version', (text) => once(
    text, `version = "${previous}"`, `version = "${next}"`, 'Cargo.toml', 'workspace version',
  ));

  // Positions 2-4: Cargo.lock — three workspace entries, no fewer.
  rewrite('Cargo.lock', '3 workspace entries: generate-mock-trend, repoharbor-core, repoharbor-server', (text) => {
    for (const crate of LOCK_CRATES) {
      text = once(
        text,
        `name = "${crate}"\nversion = "${previous}"`,
        `name = "${crate}"\nversion = "${next}"`,
        `Cargo.lock (${crate})`, 'workspace entry',
      );
    }
    return text;
  });

  // Position 5: frontend/package.json version field.
  rewrite('frontend/package.json', 'version field', (text) => once(
    text, `"version": "${previous}"`, `"version": "${next}"`, 'frontend/package.json', 'version field',
  ));

  // Positions 6-7: frontend/package-lock.json — the two root project version
  // lines only (the ~35 other old-version hits are third-party coincidences).
  rewrite('frontend/package-lock.json', '2 root project version lines', (text) => {
    const lines = text.split('\n');
    let changed = 0;
    for (let i = 0; i < 40 && changed < 2; i += 1) {
      if (lines[i].trim() === `"version": "${previous}",`) {
        lines[i] = lines[i].replace(previous, next);
        changed += 1;
      }
    }
    if (changed !== 2) {
      fail(`frontend/package-lock.json (root project version): expected 2 root version lines at ${previous}, found ${changed}`);
    }
    return lines.join('\n');
  });

  // Positions 8-11: README badges + version lines, both languages.
  for (const file of ['README.md', 'README.zh-CN.md']) {
    rewrite(file, 'badge + version line', (text) => once(
      once(text, `version-${previous}-green`, `version-${next}-green`, file, 'badge'),
      `**v${previous}**`, `**v${next}**`, file, 'version line',
    ));
  }

  // Positions 12-15: CHANGELOGs — new [X.Y.Z] heading, fresh empty
  // [Unreleased] shell (the category subsections move under the new
  // heading), link region moved forward, stale duplicate [Unreleased]
  // link lines dropped.
  let staleDropped = 0;
  for (const file of ['CHANGELOG.md', 'CHANGELOG.zh-CN.md']) {
    rewrite(file, `[${next}] heading + link region`, (text) => {
      const cleaned = dropStaleUnreleasedLinks(text, previous, file);
      staleDropped += cleaned.dropped;
      const withHeading = once(
        cleaned.text,
        '## [Unreleased]\n',
        `## [Unreleased]\n\n## [${next}] - ${date}\n`,
        file, 'heading',
      );
      return once(
        withHeading,
        `[Unreleased]: ${COMPARE_URL}/v${previous}...HEAD`,
        `[Unreleased]: ${COMPARE_URL}/v${next}...HEAD\n[${next}]: ${COMPARE_URL}/v${previous}...v${next}`,
        file, 'link region',
      );
    });
  }

  const verb = dryRun ? 'Dry-run OK (no files written)' : 'Bumped';
  console.log(`${verb}: ${previous} -> ${next} (${date}), 15 explicit positions in 8 files`);
  for (const { file, positions } of results) {
    console.log(`  ${file}  —  ${positions}`);
  }
  if (staleDropped > 0) {
    console.log(`  (${staleDropped} stale duplicate [Unreleased] link line(s) ${dryRun ? 'would be ' : ''}dropped)`);
  }
  if (!dryRun) {
    console.log('Verify with: node scripts/release-bump.mjs --verify');
  }
};

// --- verify mode -----------------------------------------------------------------

const verify = () => {
  const cargoToml = read('Cargo.toml');
  const current = workspaceVersion(cargoToml);
  if (current === null) {
    fail('Cargo.toml: cannot read the [workspace.package] version');
  }

  const TOTAL = 15;
  const failures = [];
  const warnings = [];
  let passed = 0;

  const check = (label, condition, actual) => {
    if (condition) passed += 1;
    else failures.push(`${label}: expected ${current}, actual ${actual}`);
  };

  // Position 1: the workspace version itself — the reference every check
  // below is compared against.
  passed += 1;

  // Positions 2-4: Cargo.lock workspace entries.
  const lock = read('Cargo.lock');
  for (const crate of LOCK_CRATES) {
    const entry = lock.match(new RegExp(`name = "${crate}"\\nversion = "([^"]+)"`));
    check(`Cargo.lock (${crate} entry)`, entry !== null && entry[1] === current, entry === null ? 'entry not found' : entry[1]);
  }

  // Position 5: frontend/package.json.
  const pkg = read('frontend/package.json');
  const pkgVersion = pkg.match(/"version": "([^"]+)"/);
  check('frontend/package.json (version field)', pkgVersion !== null && pkgVersion[1] === current, pkgVersion === null ? 'not found' : pkgVersion[1]);

  // Positions 6-7: frontend/package-lock.json root project version lines.
  const lockHead = read('frontend/package-lock.json').split('\n').slice(0, 40);
  const rootVersionLines = lockHead.filter((line) => /^\s*"version": "([^"]+)",?$/.test(line));
  const rootActual = (index) => {
    const line = rootVersionLines[index];
    if (line === undefined) return 'not found';
    return line.trim().match(/^"version": "([^"]+)"/)[1];
  };
  check('frontend/package-lock.json (root version, top level)', rootVersionLines[0] !== undefined && rootActual(0) === current, rootActual(0));
  check('frontend/package-lock.json (root version, packages."")', rootVersionLines[1] !== undefined && rootActual(1) === current, rootActual(1));

  // Positions 8-11: README badges + version lines, both languages.
  for (const file of ['README.md', 'README.zh-CN.md']) {
    const text = read(file);
    const badge = text.match(/version-([0-9.]+)-green/);
    const versionLine = text.match(/\*\*v([0-9.]+)\*\*/);
    check(`${file} (badge)`, badge !== null && badge[1] === current, badge === null ? 'not found' : badge[1]);
    check(`${file} (version line)`, versionLine !== null && versionLine[1] === current, versionLine === null ? 'not found' : versionLine[1]);
  }

  // Positions 12-15: CHANGELOG headings + link regions.
  for (const file of ['CHANGELOG.md', 'CHANGELOG.zh-CN.md']) {
    const lines = read(file).split('\n');
    const heading = lines.some((line) => line.startsWith(`## [${current}] - `));
    const unreleasedLines = lines.filter((line) => /^\[Unreleased\]:/.test(line));
    const unreleasedTarget = unreleasedLines.length === 1 ? (unreleasedLines[0].match(/compare\/(v[0-9.]+)\.\.\.HEAD/) || [null, 'unknown target'])[1] : null;
    const versionLink = lines.some((line) => new RegExp(`^\\[${current}\\]:`).test(line));
    check(`${file} ([${current}] heading)`, heading, heading ? current : 'not found');
    const linkRegionOk = unreleasedLines.length === 1 && unreleasedTarget === `v${current}` && versionLink;
    const linkRegionActual = unreleasedLines.length !== 1
      ? `${unreleasedLines.length} [Unreleased] link line(s)`
      : `${unreleasedTarget}${versionLink ? '' : `, no [${current}] link line`}`;
    check(`${file} (link region)`, linkRegionOk, linkRegionActual);
  }

  // Hidden fallback positions: WARN only, never failures (see the header
  // comment for the rationale). Known registry: installer #define +
  // Usage comment, and the two build-script fallbacks.
  const iss = read('scripts/installer/repoharbor.iss');
  const issDefine = iss.match(/#define Version "([^"]+)"/);
  const issUsage = iss.match(/iscc \/DVersion="([^"]+)"/);
  const ps1 = read('scripts/build-release.ps1').match(/\$defaultVersion = "([0-9.]+)"/);
  const sh = read('scripts/build-release.sh').match(/DEFAULT_VERSION:-([0-9.]+)/);
  const hidden = [
    { label: `scripts/installer/repoharbor.iss (#define fallback ${issDefine ? issDefine[1] : 'not found'}; Usage comment ${issUsage ? issUsage[1] : 'not found'})`, stale: (issDefine && issDefine[1] !== current) || (issUsage && issUsage[1] !== current) },
    { label: `scripts/build-release.ps1 (fallback ${ps1 ? ps1[1] : 'not found'})`, stale: ps1 !== null && ps1[1] !== current },
    { label: `scripts/build-release.sh (fallback ${sh ? sh[1] : 'not found'})`, stale: sh !== null && sh[1] !== current },
  ];
  for (const { label, stale } of hidden) {
    if (stale) {
      warnings.push(`${label}: hidden fallback differs from workspace version ${current} — non-CI path only, not a release gate`);
    }
  }

  console.log(`Reference: Cargo.toml [workspace.package] version = ${current}`);
  for (const warning of warnings) {
    console.warn(`WARN: ${warning}`);
  }
  if (failures.length === 0) {
    console.log(`PASS: ${passed}/${TOTAL} explicit positions consistent (${current})`);
    if (warnings.length > 0) {
      console.log(`(${warnings.length} hidden-position warning(s) above — warnings do not affect the exit code)`);
    }
  } else {
    for (const failure of failures) {
      console.error(`FAIL: ${failure}`);
    }
    console.error(`FAIL: ${passed}/${TOTAL} explicit positions consistent (${current})`);
    process.exit(1);
  }
};

// --- argument parsing ---------------------------------------------------------------

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--verify') {
  verify();
} else {
  const dryRun = args.includes('--dry-run');
  const rest = args.filter((arg) => arg !== '--dry-run');
  if (rest.length !== 3) usage();
  const [next, previous, date] = rest;
  if (!/^\d+\.\d+\.\d+$/.test(next) || !/^\d+\.\d+\.\d+$/.test(previous) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    usage();
  }
  bump(next, previous, date, dryRun);
}
