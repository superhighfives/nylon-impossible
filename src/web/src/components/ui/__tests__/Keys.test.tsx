import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { COMMANDS } from "@/components/wide/commands";
import { keysText } from "@/test/keys";
import { KEY_ICONS, Keys, splitKeys } from "../Keys";

describe("Keys", () => {
  it("splits symbols from the text around them", () => {
    expect(splitKeys("⌘K")).toEqual(["⌘", "K"]);
    expect(splitKeys("⇧F10")).toEqual(["⇧", "F10"]);
    expect(splitKeys("⇧4–9")).toEqual(["⇧", "4–9"]);
    expect(splitKeys("↑↓")).toEqual(["↑", "↓"]);
    expect(splitKeys("Esc")).toEqual(["Esc"]);
  });

  it("draws each symbol as a named Lucide icon, and leaves text as text", () => {
    const { container } = render(<Keys keys="⌘⇧K" />);
    expect(screen.getByRole("img", { name: "Command" })).toContainHTML(
      "lucide-command",
    );
    expect(screen.getByRole("img", { name: "Shift" })).toBeInTheDocument();
    // No symbol left in the text: the icons draw them.
    expect(container.textContent).toBe("K");
    expect(keysText(container)).toBe("⌘⇧K");
  });

  it("has an icon for every symbol the command registry uses", () => {
    const symbols = new Set(
      COMMANDS.flatMap((c) => c.keys.flat())
        .flatMap((k) => [...k])
        .filter((ch) => !/[\p{L}\p{N}.?–]/u.test(ch)),
    );
    for (const s of symbols) expect(KEY_ICONS).toHaveProperty(s);
  });
});
