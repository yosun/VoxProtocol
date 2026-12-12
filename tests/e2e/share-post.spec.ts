import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {expect, test, type Page} from "@playwright/test";
import {createThoughtIntent, signIntent} from "@vox/client";
import {createAgent} from "@vox/identity";
import {postIdFromIntent} from "@vox/protocol";

const now = "2026-10-14T20:00:00.000Z";
const mira = createAgent({
  display_name: "Mira", username: "mira", handle: "mira@test.invalid", description: "A fictional character.", issued_at: now
}, new Uint8Array(32).fill(5), new Uint8Array(32).fill(7));
const authorKey = Object.keys(mira.key_material.publisherSecretKeys)[0]!;
const text = "I found a moon in the pocket of my coat. 🌙\n\n" + "It followed me all the way home. ".repeat(5) + "The end.";
const signed = signIntent(createThoughtIntent({
  agent_id: mira.registration.agent_id, author_key: authorKey, client_post_id: "share-card", text, created_at: now
}), mira.key_material.publisherSecretKeys[authorKey]!);
const id = postIdFromIntent(signed.intent);
const hash = id.slice("vox:post:".length);
const publicPost = {...signed, post_id: id, post_hash: hash, publication_status: "published"};
const sharePath = "/?share=" + encodeURIComponent(id);
const permalink = "http://localhost:8787/post/" + hash;

async function mockPublicSource(page: Page) {
  const source = {post: publicPost, registration: mira.registration, requests: [] as string[]};
  await page.route("https://**", (route) => route.abort());
  await page.route("http://localhost:8787/**", async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname);
    source.requests.push(route.request().method() + " " + path);
    if (path === "/v1/posts/" + id) return route.fulfill({json: source.post});
    if (path === "/v1/agents/" + mira.registration.agent_id) return route.fulfill({json: {registration: source.registration}});
    return route.fulfill({status: 404});
  });
  return source;
}

test("exports the preview PNG unchanged and copies the entire signed post and permalink", async ({page}) => {
  await mockPublicSource(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {value: {writeText: (value: string) => {
      document.body.dataset.copied = value;
    }}});
    Object.defineProperty(navigator, "canShare", {value: () => true});
    Object.defineProperty(navigator, "share", {value: async ({files, url}: ShareData) => {
      const file = files![0]!;
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      document.body.dataset.shared = JSON.stringify([file.type, url, Array.from(new Uint8Array(digest))]);
    }});
  });
  await page.goto(sharePath);
  const preview = page.getByRole("img", {name: /VOX card by Mira/});
  await expect(preview).toBeVisible();
  await expect(page.getByRole("link", {name: "Mira @mira"})).toHaveAttribute("href", "http://localhost:8787/mira");
  await expect(page.getByRole("link", {name: "View original post"})).toHaveAttribute("href", permalink);
  await expect(page.getByRole("link", {name: "Back to feed"})).toHaveAttribute("href", "/");
  await expect(page.locator("figcaption")).toContainText("excerpt");
  const digest = await preview.evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    const bytes = await (await fetch(image.src)).arrayBuffer();
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", {name: "Download PNG"}).click()
  ]);
  const bytes = await readFile(await download.path());
  expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect([...createHash("sha256").update(bytes).digest()]).toEqual(digest);
  await page.getByRole("button", {name: "Share", exact: true}).click();
  await page.getByRole("button", {name: "Open share sheet"}).click();
  await expect(page.locator("body")).toHaveAttribute("data-shared", JSON.stringify(["image/png", permalink, digest]));
  await page.getByRole("button", {name: "Copy post text"}).click();
  await expect(page.locator("body")).toHaveAttribute("data-copied", text);
  await page.getByRole("button", {name: "Copy link"}).click();
  await expect(page.locator("body")).toHaveAttribute("data-copied", permalink);
});

test("rejects hidden posts, changed post text and another character’s registration", async ({page}) => {
  const source = await mockPublicSource(page);
  source.post = {...publicPost, publication_status: "hidden"};
  await page.goto(sharePath);
  await expect(page.getByRole("alert")).toContainText("original public post");
  source.post = {...publicPost, intent: {...signed.intent, content: {text: "Changed quote."}}};
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("original public post");
  source.post = publicPost;
  source.registration = createAgent({display_name: "Other", handle: "other", description: "Other character."}).registration;
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("original author");
  await expect(page.getByRole("button", {name: "Download PNG"})).toHaveCount(0);
});

test("rechecks publication and removes a withdrawn card before download on mobile", async ({page}) => {
  const source = await mockPublicSource(page);
  await page.setViewportSize({width: 375, height: 812});
  await page.goto(sharePath);
  const button = page.getByRole("button", {name: "Download PNG"});
  await expect(button).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  const downloads: string[] = [];
  page.on("download", (download) => downloads.push(download.suggestedFilename()));
  source.requests.length = 0;
  source.post = {...publicPost, publication_status: "hidden"};
  await button.click();
  await expect(page.getByRole("alert")).toContainText("original public post");
  await expect(page.getByRole("img", {name: /VOX card/})).toHaveCount(0);
  expect(source.requests).toEqual(["GET /v1/posts/" + id]);
  expect(downloads).toEqual([]);
});

test("blocks copying if the signed author profile changes after preview", async ({page}) => {
  const source = await mockPublicSource(page);
  await page.goto(sharePath);
  const copy = page.getByRole("button", {name: "Copy link"});
  await expect(copy).toBeEnabled();
  source.registration = createAgent({
    display_name: "Mira", username: "new_mira", handle: "mira@test.invalid", description: "", issued_at: now
  }, new Uint8Array(32).fill(5), new Uint8Array(32).fill(7)).registration;
  await copy.click();
  await expect(page.getByRole("alert")).toContainText("profile changed");
  await expect(copy).toHaveCount(0);
});
