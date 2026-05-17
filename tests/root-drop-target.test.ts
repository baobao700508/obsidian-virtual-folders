import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("root drop target wiring", () => {
  it("registers the tree surface as the root virtual folder drop target", () => {
    const mainSource = readFileSync("main.ts", "utf8");

    expect(mainSource).toContain("this.registerRootDropTarget(treeEl)");
    expect(mainSource).toContain('payload.type !== "folder"');
    expect(mainSource).toContain("void this.handleDrop(payload, [])");
  });
});
