import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";

const settings = JSON.parse(readFileSync(new URL("../deployments/realize-staging.json", import.meta.url), "utf8"));
if (settings.environment !== "staging" || settings.projectId !== "crueltycam" || settings.firestoreDatabase !== "vox-realize-staging") {
  throw new Error("The Firestore grant is restricted to the reviewed Realize staging project and database");
}

const project = settings.projectId;
const member = `serviceAccount:vox-realize-stage@${project}.iam.gserviceaccount.com`;
const role = "roles/datastore.user";
const expression = `resource.name=="projects/${project}/databases/${settings.firestoreDatabase}"`;
const condition = `title=vox_realize_staging_database,expression=${expression}`;

function gcloud(args) {
  return execFileSync("gcloud", ["projects", ...args, "--project=" + project, "--quiet", "--format=json"], {encoding: "utf8"});
}

function readGrants() {
  const {bindings} = JSON.parse(gcloud(["get-iam-policy", project]));
  const grants = bindings.filter(binding => binding.role === role && binding.members.includes(member));
  if (grants.some(binding => binding.condition && binding.condition.expression !== expression)) {
    throw new Error("Unexpected conditional staging database grant requires review");
  }
  return {
    scoped: grants.some(binding => binding.condition?.expression === expression),
    unconditional: grants.some(binding => !binding.condition)
  };
}

const args = [project, "--member=" + member, "--role=" + role];
let grants = readGrants();
if (!grants.scoped) {
  gcloud(["add-iam-policy-binding", ...args, "--condition=" + condition]);
  grants = readGrants();
  if (!grants.scoped) throw new Error("Scoped staging database grant was not installed");
}
if (grants.unconditional) {
  gcloud(["remove-iam-policy-binding", ...args, "--condition=None"]);
  grants = readGrants();
  if (!grants.scoped || grants.unconditional) throw new Error("Staging database grant migration is incomplete");
}
console.log("Verified Realize staging database IAM binding.");
