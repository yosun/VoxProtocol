import {spawnSync} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {expect, it} from "vitest";

it("verifies the scoped staging grant before removing only the legacy grant and converges on retry", () => {
  const dir = mkdtempSync(join(tmpdir(), "vox-staging-iam-"));
  try {
    const project = "crueltycam";
    const members = ["serviceAccount:vox-realize-stage@" + project + ".iam.gserviceaccount.com"];
    const role = "roles/datastore.user";
    const condition = {title: "vox_realize_staging_database", expression: 'resource.name=="projects/crueltycam/databases/vox-realize-staging"'};
    const file = join(dir, "policy.json");
    writeFileSync(file, JSON.stringify({bindings: [{members, role}]}));
    writeFileSync(join(dir, "gcloud"), `#!${process.execPath}\n` + `
      const fs = require("node:fs");
      const args = process.argv.slice(2);
      const file = process.env.POLICY_FILE;
      const policy = JSON.parse(fs.readFileSync(file));
      if (args[0] !== "projects" || args[2] !== "crueltycam") process.exit(5);
      if (args[1] !== "get-iam-policy") {
        if (!args.includes("--member=" + ${JSON.stringify(members[0])}) || !args.includes("--role=" + ${JSON.stringify(role)})) process.exit(6);
        fs.appendFileSync(file + ".mutations", args[1] + "\\n");
        if (args[1] === "add-iam-policy-binding" && args.includes(${JSON.stringify("--condition=title=" + condition.title + ",expression=" + condition.expression)})) {
          if (!process.env.DROP_GRANT) policy.bindings.push({...policy.bindings[0], condition: ${JSON.stringify(condition)}});
        } else if (args[1] === "remove-iam-policy-binding" && args.includes("--condition=None")) {
          policy.bindings = policy.bindings.filter(b => b.condition);
        } else process.exit(7);
        fs.writeFileSync(file, JSON.stringify(policy));
      }
      process.stdout.write(JSON.stringify(policy));
    `, {mode: 0o755});
    const run = (dropGrant = "") => spawnSync(process.execPath, ["scripts/restrict-realize-staging-database.mjs"], {
      env: {...process.env, PATH: dir + ":" + process.env.PATH, POLICY_FILE: file, DROP_GRANT: dropGrant}, encoding: "utf8"
    });
    expect(run("yes").status).not.toBe(0);
    expect(JSON.parse(readFileSync(file, "utf8")).bindings).toEqual([{members, role}]);
    expect(run().status).toBe(0);
    expect(JSON.parse(readFileSync(file, "utf8")).bindings).toEqual([{members, role, condition}]);
    expect(run().status).toBe(0);
    expect(readFileSync(file + ".mutations", "utf8").trim().split("\n")).toEqual(["add-iam-policy-binding", "add-iam-policy-binding", "remove-iam-policy-binding"]);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
