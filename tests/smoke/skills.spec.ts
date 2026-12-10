/** Clicks through the app the way a person does. Run with `make smoke`. */
import { expect, test } from "@playwright/test";

test("opening a second skill after running the first shows the second skill, at rest", async ({ page }) => {
  await page.goto("/skills");
  const cards = page.locator('a[href^="/skills/"]');
  await expect(cards.nth(1)).toBeVisible();
  const [first, second] = await Promise.all([0, 1].map((i) => cards.nth(i).locator("h3").innerText()));

  await cards.nth(0).click();
  await expect(page.getByRole("heading", { level: 1, name: first })).toBeVisible();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByTestId("status-line")).toBeVisible(); // a run is on screen

  await page.getByRole("link", { name: "Back to Skills" }).click();
  await page.locator('a[href^="/skills/"]').nth(1).click();
  await expect(page).toHaveURL(/\/skills\/\d+$/);
  await expect(page.getByRole("heading", { level: 1, name: second })).toBeVisible();
  await expect(page.getByTestId("status-line")).toBeHidden(); // and the first skill's run is not
  await expect(page.getByRole("button", { name: "Run", exact: true })).toBeVisible();
});

test("a link from before skills and sessions had their own addresses still opens the page", async ({ page }) => {
  await page.goto("/skills");
  const href = await page.locator('a[href^="/skills/"]').first().getAttribute("href");
  const id = href!.split("/").pop();
  await page.goto(`/review?skill=${id}`);
  await expect(page).toHaveURL(new RegExp(`/skills/${id}$`));
  await expect(page.getByTestId("panel").getByRole("heading", { level: 1 })).toBeVisible();
});

test("the layout picker stays hidden until an address with ?looks, then redraws the site in the layout chosen", async ({ page }) => {
  await page.goto("/skills");
  await expect(page.getByTestId("look-picker")).toBeHidden();
  await page.goto("/skills?looks");
  await page.getByTestId("look-picker").getByRole("button", { name: "Current" }).click();
  await page.getByRole("button", { name: /^2\. Whose turn/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-look", "turns");
  await expect(page.getByTestId("side-list").locator('a[href^="/skills/"]').first()).toBeAttached(); // the skills down the side
  await page.goto("/"); // remembered on the next page
  await expect(page.getByTestId("side-list")).toBeVisible();
  await page.getByTestId("look-picker").getByRole("button", { name: "2. Whose turn", exact: true }).click();
  await page.getByRole("button", { name: "Hide this picker" }).click();
  await expect(page.getByTestId("look-picker")).toBeHidden();
  await expect(page.getByTestId("side-list")).toBeHidden(); // back to today's sidebar
});
