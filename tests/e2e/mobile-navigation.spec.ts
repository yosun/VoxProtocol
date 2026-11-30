import {expect, test} from "@playwright/test";

for (const width of [320, 390, 680]) {
  test(`mobile navigation shows and names every destination at ${width}px`, async ({page}) => {
    await page.setViewportSize({width, height: 800});
    await page.goto("/");
    const navigation = page.getByRole("navigation", {name: "Explore navigation"});
    for (const name of ["Explore", "Locals", "Conversations", "Create", "Messages", "My VOX"]) {
      const item = navigation.getByRole(name === "Create" ? "link" : "button", {name, exact: true});
      await expect(item).toHaveCount(1);
      await expect(item.locator("span:not(.nav-symbol)")).toBeVisible();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
