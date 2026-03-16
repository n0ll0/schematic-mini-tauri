import { expect, test } from "@playwright/test"

type Point = { x: number; y: number }

async function clickFootprintById(page: import("@playwright/test").Page, id: string) {
  const point = await page.evaluate((targetId) => {
    const match = document.querySelector<HTMLElement>(`[data-footprint-id="${targetId}"]`)
    if (!match) return null

    const rect = match.getBoundingClientRect()
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    }
  }, id)

  expect(point, `Could not find footprint with id ${id}`).not.toBeNull()
  await page.mouse.click((point as Point).x, (point as Point).y)
}

test("pcb route editing supports undo and cancel hotkeys", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/")

  await page.getByTestId("pcb-tool-route").click()
  await expect(page.getByText(/Pending route:\s*0 points/i)).toBeVisible()

  await clickFootprintById(page, "U1")
  await clickFootprintById(page, "J1")
  await expect(page.getByText(/Pending route:\s*2 points/i)).toBeVisible()

  await page.keyboard.press("Backspace")
  await expect(page.getByText(/Pending route:\s*1 points/i)).toBeVisible()

  await page.keyboard.press("Escape")
  await expect(page.getByText(/Pending route:\s*0 points/i)).toBeVisible()

  const routeCount = await page.evaluate(() => document.querySelectorAll("polyline[data-route-id]").length)
  expect(routeCount).toBe(0)
})
