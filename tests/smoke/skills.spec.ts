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

test("an address with ?preview=sidebar puts the skills down the side of every page, until ?preview=off", async ({ page }) => {
  await page.goto("/skills");
  await expect(page.getByTestId("look-picker")).toBeHidden();
  await page.goto("/skills?preview=sidebar");
  await expect(page.locator("html")).toHaveAttribute("data-look", "list");
  const side = page.locator('[data-testid="side-list"]:visible'); // Next.js keeps the page left behind, hidden, with a sidebar of its own
  await expect(side.getByRole("link", { name: "Skills", exact: true })).toHaveCount(0); // the list is the skills page now
  await side.locator('a[href^="/skills/"]').first().click();
  await expect(page.getByTestId("panel")).toBeVisible(); // the skill opens beside the list
  await expect(side.locator('a[aria-current="page"]')).toHaveCount(1);
  await page.goto("/skills?preview=off");
  await expect(page.getByTestId("look-picker")).toBeHidden();
  await expect(side).toHaveCount(0); // today's sidebar again
});

test("the account menu at the foot of the sidebar leads to Settings, with the sidebar open or closed", async ({ page }) => {
  await page.goto("/skills");
  await expect(page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Settings" })).toHaveCount(0); // it lives in the account menu now
  await page.getByRole("button", { name: "Close the sidebar" }).click();
  await page.getByRole("button", { name: "Account" }).click();
  await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeInViewport(); // the narrow sidebar does not clip the menu
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("menu", { name: "Account" })).toBeHidden();
});

test("Download offers the skill folder and URScript, says what each is, and saves the one picked", async ({ page }) => {
  await page.goto("/skills");
  await page.locator('a[href^="/skills/"]').first().click();
  await page.getByRole("button", { name: "Download" }).click();
  await expect(page.getByRole("menuitem", { name: /Skill folder/ })).toContainText("steps, goals and scene");
  await expect(page.getByRole("menuitem", { name: /URScript/ })).toContainText("does not look at the table");
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: /Skill folder/ }).click()]);
  expect(file.suggestedFilename()).toMatch(/-v\d+\.zip$/);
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
