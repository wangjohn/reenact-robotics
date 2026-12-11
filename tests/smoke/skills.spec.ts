/** Clicks through the app the way a person does. Run with `make smoke`. */
import { expect, test } from "@playwright/test";

// Next.js keeps the page left behind, hidden, with a sidebar of its own: these are the ones on screen.
const SIDE = '[data-testid="side-list"]:visible';

test("opening a second skill after running the first shows the second skill, at rest", async ({ page }) => {
  await page.goto("/skills");
  const links = page.locator(SIDE).locator('a[href^="/skills/"]');
  await expect(links.nth(1)).toBeVisible();
  const title = page.locator('[data-testid="panel"]:visible').getByRole("heading", { level: 1 });

  await links.nth(0).click();
  await expect(page).toHaveURL(/\/skills\/\d+$/);
  const first = await title.innerText();
  const address = page.url();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByTestId("status-line")).toBeVisible(); // a run is on screen

  await links.nth(1).click();
  await expect(page).not.toHaveURL(address);
  await expect(page).toHaveURL(/\/skills\/\d+$/);
  await expect(title).not.toHaveText(first);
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

test("the skills are down the side of every page, until an address with ?preview=off", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-look", "list");
  const side = page.locator(SIDE);
  await expect(page.getByRole("heading", { level: 1, name: "Welcome to Reenact" })).toBeVisible(); // before your first skill, Home says how teaching works
  await expect(side.getByRole("link", { name: "Skills", exact: true })).toHaveCount(0); // the list is the skills page now
  await side.locator('a[href^="/skills/"]').first().click();
  await expect(page.getByTestId("panel")).toBeVisible(); // the skill opens beside the list
  await expect(side.locator('a[aria-current="page"]')).toHaveCount(1);
  await page.getByTestId("result-line").getByRole("button", { name: "See the start" }).click(); // a skill opens on what its last passing run left
  await expect(page.getByTestId("result-line")).toBeHidden();
  await side.getByRole("button", { name: "Account" }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);

  await page.goto("/skills?preview=off");
  await expect(side).toHaveCount(0); // the older sidebar, which lists the pages
  await page.goto("/skills");
  await expect(side).toHaveCount(0); // and this browser remembers
  await page.goto("/skills?preview=sidebar");
  await expect(side).toHaveCount(1);
});

test("with ?preview=off, the account menu at the foot of the older sidebar leads to Settings, open or closed", async ({ page }) => {
  await page.goto("/skills?preview=off");
  await expect(page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Settings" })).toHaveCount(0); // it lives in the account menu now
  await page.getByRole("button", { name: "Close the sidebar" }).click();
  await page.getByRole("button", { name: "Account" }).click();
  await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeInViewport(); // the narrow sidebar does not clip the menu
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("menu", { name: "Account" })).toBeHidden();
});

test("the Review checklist opens one line at a time, and a long list takes the panel until you go back", async ({ page }) => {
  await page.route("**/api/scenes/**", (route) => route.abort()); // this is about the panel: drawing the 3D scene makes every click here take seconds
  await page.goto("/skills");
  await page.locator('a[href^="/skills/"]').first().click();
  const panel = page.getByTestId("panel");
  await panel.locator("summary", { hasText: "Understood the task" }).click();
  const steps = panel.getByRole("button", { name: /See the \d+ steps/ });
  await expect(steps).toBeVisible();
  await panel.locator("summary", { hasText: "Passes in the simulator" }).click();
  await expect(steps).toBeHidden(); // opening one line closed the other

  await panel.getByRole("button", { name: /See the \d+ goals/ }).click();
  await expect(panel.getByTestId("goals")).toBeVisible();
  await expect(panel.getByTestId("checklist")).toBeHidden();
  await panel.getByRole("button", { name: "Back to the checklist" }).click();
  await expect(panel.getByTestId("checklist")).toBeVisible();

  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Stress test" }).click();
  await expect(panel.getByRole("button", { name: "Run 10 times each way" })).toBeVisible();
});
