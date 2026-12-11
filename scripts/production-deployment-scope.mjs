#!/usr/bin/env node

import {execFileSync} from "node:child_process";

const [base, head, ...explicitFiles] = process.argv.slice(2);
if (!base || (base !== "--paths" && !head)) {
  console.error("Usage: node scripts/production-deployment-scope.mjs <base-sha> <head-sha> | --paths <changed-path>... | --release-profile <automatic-production|realize-paid-order-recovery|realize-refund-settlement|firestore-indexes>");
  process.exit(2);
}

if (base === "--release-profile") {
  const profiles = {
    // Every main push releases the full verified application. Failed, skipped,
    // or stale runs cannot omit a target that changed in an earlier commit.
    "automatic-production": {deploy_api: "true", deploy_hosting: "true", run_e2e: "true", deploy_settlement: "true", deploy_reconcile: "true", deploy_anchor: "true", deploy_indexes: "true", sensitive: "true", changed_files: "0"},
    "firestore-indexes": {deploy_api: "false", deploy_hosting: "false", run_e2e: "false", deploy_settlement: "false", deploy_reconcile: "false", deploy_anchor: "false", deploy_indexes: "true", sensitive: "true", changed_files: "0"},
    "realize-paid-order-recovery": {
      deploy_api: "true",
      deploy_hosting: "true",
      run_e2e: "true",
      deploy_settlement: "true",
      deploy_reconcile: "true",
      deploy_indexes: "false",
      deploy_anchor: "true",
      sensitive: "true",
      changed_files: "0"
    },
    "realize-refund-settlement": {
      deploy_api: "false",
      deploy_hosting: "false",
      run_e2e: "true",
      deploy_settlement: "true",
      deploy_reconcile: "true",
      deploy_indexes: "false",
      deploy_anchor: "false",
      sensitive: "true",
      changed_files: "0"
    }
  };
  if (explicitFiles.length > 0 || !Object.hasOwn(profiles, head)) {
    console.error("Unknown production release profile.");
    process.exit(2);
  }
  const outputs = profiles[head];
  const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}`).join("\n") + "\n";
  if (process.env.GITHUB_OUTPUT) {
    const {appendFileSync} = await import("node:fs");
    appendFileSync(process.env.GITHUB_OUTPUT, lines);
  } else {
    process.stdout.write(lines);
  }
  process.exit(0);
}

const zeroSha = /^0+$/;
const files = base === "--paths"
  ? [head, ...explicitFiles].filter(Boolean)
  : zeroSha.test(base)
  ? execFileSync("git", ["ls-files", "-z"], {encoding: "utf8"}).split("\0")
  // Include both sides of moves, including files moved out of a runtime directory.
  : execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", base, head, "--"], {encoding: "utf8"}).split("\0");
const changed = [...new Set(files.map((file) => file.trim().replaceAll("\\", "/")).filter(Boolean))].sort();

const fullRealizeRelease = changed.includes("deployments/realize-paid-order-recovery-release.json");
const deployApi = fullRealizeRelease || changed.some((file) =>
  file.startsWith("apps/api/") ||
  file.startsWith("apps/web/") ||
  file.startsWith("packages/") ||
  file.startsWith("docs/") ||
  ["Dockerfile", "infrastructure/gcp/Dockerfile", "package.json", "package-lock.json", "tsconfig.base.json"].includes(file)
);
const deployHosting = fullRealizeRelease || changed.some((file) =>
  file.startsWith("apps/web/") ||
  file.startsWith("packages/") ||
  ["firebase.json", "package.json", "package-lock.json", "tsconfig.base.json"].includes(file)
);
const runE2e = deployHosting || changed.some((file) => file.startsWith("tests/e2e/") || file === "playwright.config.ts");
const deploySettlement = fullRealizeRelease || changed.some((file) =>
  file.startsWith("apps/settlement/") ||
  ["packages/protocol/", "packages/solana/"].some((prefix) => file.startsWith(prefix)) ||
  ["Dockerfile", "infrastructure/gcp/Dockerfile", "package.json", "package-lock.json", "tsconfig.base.json"].includes(file)
);
const deployReconcile = fullRealizeRelease || changed.some((file) =>
  // The reconciliation job does not serve public pages; skip its image update
  // when only presentation code in the API container changes.
  (file.startsWith("apps/api/") && file !== "apps/api/src/public-presentation.ts") ||
  file.startsWith("packages/") ||
  ["Dockerfile", "infrastructure/gcp/Dockerfile", "package.json", "package-lock.json", "tsconfig.base.json"].includes(file)
);
const deployAnchor = fullRealizeRelease || changed.some((file) =>
  file.startsWith("workers/anchor/") ||
  ["packages/protocol/", "packages/merkle/", "packages/solana/"].some((prefix) => file.startsWith(prefix)) ||
  ["Dockerfile", "infrastructure/gcp/Dockerfile", "package.json", "package-lock.json", "tsconfig.base.json"].includes(file)
);

const deployIndexes = changed.some((file) => file === "infrastructure/gcp/firestore.indexes.json");

const sensitive = changed.some((file) =>
  file === "scripts/check-firestore-indexes.mjs" ||
  file.startsWith("infrastructure/") ||
  file.startsWith("deployments/") ||
  file.startsWith(".github/") ||
  // Classify new runtime modules for the sensitive release environment without
  // requiring a filename allowlist update for money/auth/privacy changes.
  /^apps\/[^/]+\/src\//.test(file) ||
  file.startsWith("packages/") ||
  file.startsWith("apps/settlement/") ||
  file.startsWith("workers/anchor/") ||
  /^apps\/api\/src\/(app|server|tasks|types|store|firestore-store|public|link-preview|avatar-processing|avatar-store|verifier|key-history|realize[^/]*)\.ts$/.test(file) ||
  /^apps\/web\/src\/(api\.ts|RealizeCheckout\.tsx|realize-|solana-)/.test(file) ||
  /(^|\/)(payment|payments|wallet|auth|security|settlement|treasury|refund|checkout|migration|migrations|destructive)([-./]|$)/i.test(file) ||
  /^packages\/(identity|protocol|solana|realize-solana|realize-contracts)\//.test(file) ||
  file.startsWith("integrations/bob/") ||
  /(^|\/)package(?:-lock)?\.json$/.test(file) ||
  /^docs\/realize/.test(file) ||
  /^scripts\/(deploy|production-)/.test(file) ||
  ["Dockerfile", "firebase.json", ".gcloudignore", ".dockerignore", ".npmrc", "tsconfig.base.json"].includes(file)
);

const outputs = {
  deploy_api: String(deployApi),
  deploy_hosting: String(deployHosting),
  run_e2e: String(runE2e),
  deploy_settlement: String(deploySettlement),
  deploy_reconcile: String(deployReconcile),
  deploy_anchor: String(deployAnchor),
  deploy_indexes: String(deployIndexes),
  sensitive: String(sensitive),
  changed_files: String(changed.length)
};

const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}`).join("\n") + "\n";
if (process.env.GITHUB_OUTPUT) {
  const {appendFileSync} = await import("node:fs");
  appendFileSync(process.env.GITHUB_OUTPUT, lines);
} else {
  process.stdout.write(lines);
}
