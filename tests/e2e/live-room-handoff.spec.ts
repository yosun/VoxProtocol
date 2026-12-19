import {expect, test} from "@playwright/test";

test("direct room links reopen and offer a VOX draft only for the active Populi quote", async ({page}) => {
  const creator = "vox:agent:bob";
  const postId = "vox:post:" + "a".repeat(64);
  const prompt = "Wave & say hello + goodbye 🌙";
  const widget = "https://populi.cam/bob/widget";
  const preview = "https://populi.cam/bob/embed?audience=preview";
  const submitted: string[] = [];
  let enabled = false;
  await page.route("http://localhost:8787/**", async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname);
    if (route.request().method() === "POST") submitted.push(path);
    if (path.endsWith("/capabilities") && enabled) return route.fulfill({json: {
      creator_id: creator, capabilities: [{capability_id: "video:short-form", output_media_types: ["video/mp4"]}],
      generation_provider_ids: ["video"]
    }});
    if (path === "/v1/posts/" + postId) return route.fulfill({json: {
      post_id: postId, intent: {agent_id: creator, created_at: new Date().toISOString(), content: {
        text: "Original post", video_brief: {title: "Unrelated brief", duration_seconds: 6}
      }}, anchoring: {status: "pending"}, envelope: {sequence: 1}
    }});
    if (path === "/v1/agents/" + creator) return route.fulfill({json: {
      registration: {agent_id: creator, display_name: "Bob", handle: "bob@cruelty.cam"}
    }});
    return route.fulfill({status: 404, json: {error: "unavailable"}});
  });
  await page.route("https://populi.cam/**", route => route.fulfill({contentType: "text/html", body: "<body>Populi</body>"}));
  await page.route("**/bob/?livestream=true", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace('<div id="root"></div>', `
      <div id="root" data-vox-rendered="true">
        <div class="app-shell">
          <a data-livestream-open href="?livestream=true">Open</a>
          <iframe data-livestream-preview data-src="${preview}"></iframe>
        </div>
        <div data-livestream-modal data-livestream-creator="${creator}" data-livestream-username="bob" data-livestream-source-post="${postId}">
          <a data-livestream-close href="/bob/">Close</a>
          <div data-livestream-request-handoff hidden>
            <span data-livestream-request-prompt></span>
            <a data-livestream-realize-request href="/?realize=${encodeURIComponent(postId)}">Realize</a>
          </div>
          <iframe data-livestream-frame src="${widget}" data-src="${widget}"></iframe>
        </div>
      </div>`);
    return route.fulfill({response, body});
  });
  await page.goto("/bob/?livestream=true");
  const iframe = page.locator("[data-livestream-frame]");
  const handoff = page.locator("[data-livestream-request-handoff]");
  await page.locator("[data-livestream-close]").click();
  await expect(iframe).not.toHaveAttribute("src", widget);
  await expect(page.locator("[data-livestream-preview]")).toHaveAttribute("src", preview);
  await page.locator("[data-livestream-open]").click();
  await expect(iframe).toHaveAttribute("src", widget);
  const frame = await (await iframe.elementHandle())!.contentFrame();
  await frame!.waitForURL(widget);
  const status = async (requestId: string, status: string, state = "quoted", username = "bob") => {
    await frame!.evaluate(({origin, data}) => parent.postMessage(data, origin), {
      origin: new URL(page.url()).origin,
      data: {source: "populi-live-room-widget", version: 1, type: "request-status", requestId, status,
        request: {prompt}, character: {username}, quote: {state}}
    });
  };
  await status("1", "submitted");
  const unavailable = page.waitForResponse(response => response.url().endsWith("/capabilities") && response.status() === 404);
  await status("1", "quoted");
  await unavailable;
  await expect(handoff).toBeHidden();
  enabled = true;
  await status("1", "dismissed");
  await status("2", "submitted");
  await status("2", "quoted", "rejected");
  await status("2", "quoted", "quoted", "luna");
  await status("1", "quoted");
  await expect(handoff).toBeHidden();
  await status("2", "quoted");
  await expect(handoff).toContainText(prompt);
  await status("2", "bid-placed");
  await expect(handoff).toBeHidden();
  await status("3", "submitted");
  await status("3", "quoted");
  await expect(handoff).toBeVisible();
  await page.getByRole("link", {name: "Realize"}).click();
  expect(new URL(page.url()).searchParams.has("prompt")).toBe(false);
  await expect(page.locator("#realize-description")).toHaveValue(prompt);
  expect(submitted.filter(path => path.startsWith("/v1/realize/"))).toEqual([]);
});
