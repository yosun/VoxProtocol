import {expect, test} from "@playwright/test";

for (const width of [390, 1280]) {
  test(`customer information remains reachable at ${width}px`, async ({page}) => {
    await page.setViewportSize({width, height: 800});
    await page.goto("/");
    const links = page.getByRole("navigation", {name: "Customer information"});
    await expect(links.getByRole("link", {name: "Privacy"})).toBeVisible();
    await expect(links.getByRole("link", {name: "Payments and rights"})).toHaveAttribute("href", "/docs/using-vox");
    await expect(links.getByRole("link", {name: "Help"})).toHaveAttribute("href", "/docs/support");
  });
}
