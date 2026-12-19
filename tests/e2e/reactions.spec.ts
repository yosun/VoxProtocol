import {expect, test, type Page} from "@playwright/test";

const agentId = "vox:agent:" + "B".repeat(43);
const post = {
  post_id: "vox:post:" + "a".repeat(64),
  intent: {agent_id: agentId, created_at: "2026-10-14T20:00:00.000Z", kind: "thought", content: {text: "An evening walk."}},
  envelope: {sequence: 1}, anchoring: {status: "unanchored"}
};

async function mockFeed(page: Page, actors: string[], beforeReply?: () => Promise<void>) {
  await page.route("http://localhost:8787/**", async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname);
    if (path === "/v1/feed") return route.fulfill({json: {items: [post]}});
    if (path === "/v1/agents/" + agentId) {
      return route.fulfill({json: {registration: {agent_id: agentId, username: "mira", display_name: "Mira", handle: "mira"}}});
    }
    if (path === "/v1/posts/" + post.post_id + "/reactions") {
      actors.push(route.request().postDataJSON().actor_id);
      await beforeReply?.();
      return route.fulfill({json: {count: new Set(actors).size, reacted: true}});
    }
    return route.fulfill({json: {items: []}});
  });
  await page.goto("/");
  return page.getByRole("button", {name: "React", exact: true});
}

test("likes count separate browsers, but reloading the same browser keeps its identity", async ({page, browser, baseURL}) => {
  const actors: string[] = [];
  const button = await mockFeed(page, actors);
  await button.click();
  await expect(button).toContainText("Liked · 1");
  await page.reload();
  await button.click();
  await expect(button).toContainText("Liked · 1");
  expect(actors[0]).toMatch(/^[A-Za-z0-9._:-]{1,160}$/);
  expect(actors[1]).toBe(actors[0]);

  const otherPage = await browser.newPage({baseURL});
  try {
    const other = await mockFeed(otherPage, actors);
    await other.click();
    await expect(other).toContainText("Liked · 2");
    expect(actors[2]).not.toBe(actors[0]);
  } finally {
    await otherPage.close();
  }
});

test("blocks additional likes while pending and keeps a page-local actor when storage is unavailable", async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(window, "localStorage", {
    get() { throw new DOMException("Storage unavailable", "SecurityError"); }
  }));
  const actors: string[] = [];
  let release!: () => void;
  const response = new Promise<void>((resolve) => { release = resolve; });
  const button = await mockFeed(page, actors, () => response);
  await button.click();
  await expect(button).toBeDisabled();
  release();
  await expect(button).toContainText("Liked · 1");
  await page.getByRole("button", {name: "Refresh feed"}).click();
  await expect(button).toBeEnabled();
  await button.click();
  await expect(button).toContainText("Liked · 1");
  expect(actors).toEqual([actors[0], actors[0]]);
});
