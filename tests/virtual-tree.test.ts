import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../src/settings";
import {
  buildVirtualFolderTree,
  parseVirtualPaths,
  UNCATEGORIZED_FOLDER_NAME,
  type VirtualFolderFileInput
} from "../src/virtual-tree";

function note(
  path: string,
  frontmatter: Record<string, unknown> | undefined,
  modifiedTime = 1
): VirtualFolderFileInput {
  const basename = path.split("/").pop()?.replace(/\.md$/, "") ?? path;

  return {
    path,
    basename,
    extension: "md",
    modifiedTime,
    frontmatter
  };
}

describe("parseVirtualPaths", () => {
  it("parses a single string path", () => {
    expect(parseVirtualPaths("技术/数据库/MySQL", "/")).toEqual([
      ["技术", "数据库", "MySQL"]
    ]);
  });

  it("parses multiple string paths", () => {
    expect(parseVirtualPaths(["技术/数据库/MySQL", "项目/后端/数据库"], "/")).toEqual([
      ["技术", "数据库", "MySQL"],
      ["项目", "后端", "数据库"]
    ]);
  });

  it("ignores empty, non-string, and empty-segment paths", () => {
    expect(parseVirtualPaths(["", "A//B", 42, " A / B "], "/")).toEqual([
      ["A", "B"]
    ]);
  });

  it("supports a custom separator", () => {
    expect(parseVirtualPaths("A::B::C", "::")).toEqual([
      ["A", "B", "C"]
    ]);
  });
});

describe("buildVirtualFolderTree", () => {
  it("builds a nested tree from a frontmatter field", () => {
    const root = buildVirtualFolderTree([
      note("current.md", { vfolder: "A/B/C" })
    ], DEFAULT_SETTINGS);

    const folderA = root.children.get("A");
    const folderB = folderA?.children.get("B");
    const folderC = folderB?.children.get("C");

    expect(folderC?.files.map((file) => file.name)).toEqual(["current.md"]);
  });

  it("adds the same source file to multiple virtual paths", () => {
    const root = buildVirtualFolderTree([
      note("current.md", { vfolder: ["A/B", "C/D"] })
    ], DEFAULT_SETTINGS);

    expect(root.children.get("A")?.children.get("B")?.files[0]?.path).toBe("current.md");
    expect(root.children.get("C")?.children.get("D")?.files[0]?.path).toBe("current.md");
  });

  it("sorts folders by name and files by latest modification time", () => {
    const root = buildVirtualFolderTree([
      note("older.md", { vfolder: "B" }, 1),
      note("newer.md", { vfolder: "B" }, 3),
      note("middle.md", { vfolder: "B" }, 2),
      note("alpha.md", { vfolder: "A" }, 1)
    ], DEFAULT_SETTINGS);

    expect([...root.children.keys()]).toEqual(["A", "B"]);
    expect(root.children.get("B")?.files.map((file) => file.name)).toEqual([
      "newer.md",
      "middle.md",
      "older.md"
    ]);
  });

  it("hides uncategorized files by default", () => {
    const root = buildVirtualFolderTree([
      note("uncategorized.md", undefined)
    ], DEFAULT_SETTINGS);

    expect(root.children.has(UNCATEGORIZED_FOLDER_NAME)).toBe(false);
  });

  it("shows uncategorized files when enabled", () => {
    const root = buildVirtualFolderTree([
      note("uncategorized.md", undefined)
    ], {
      ...DEFAULT_SETTINGS,
      showUncategorized: true
    });

    expect(root.children.get(UNCATEGORIZED_FOLDER_NAME)?.files[0]?.name).toBe("uncategorized.md");
  });

  it("uses custom field names and separators", () => {
    const root = buildVirtualFolderTree([
      note("custom.md", { area: "A::B" })
    ], {
      ...DEFAULT_SETTINGS,
      fieldName: "area",
      pathSeparator: "::"
    });

    expect(root.children.get("A")?.children.get("B")?.files[0]?.name).toBe("custom.md");
  });
});
