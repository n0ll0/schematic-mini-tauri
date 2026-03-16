import { describe, expect, test } from "bun:test"

import { cn } from "./utils"

describe("cn", () => {
  test("merges class names and drops falsy values", () => {
    expect(cn("text-sm", false && "hidden", undefined, null, "font-medium")).toBe(
      "text-sm font-medium",
    )
  })

  test("resolves conflicting Tailwind utilities", () => {
    expect(cn("px-2", "px-4", "py-1")).toBe("px-4 py-1")
  })
})