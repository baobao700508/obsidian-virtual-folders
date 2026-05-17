import { describe, expect, it } from "vitest";
import { normalizeSettings } from "../src/settings";
import {
  addFileVirtualPath,
  applyVirtualPathsToFrontmatter,
  canMoveFolder,
  getMovedFolderTargetPrefix,
  getRenamedFolderPrefix,
  makePlaceholderFileName,
  moveFileVirtualPath,
  removeVirtualPathPrefix,
  replaceVirtualPathPrefixes
} from "../src/vfolder-operations";

describe("normalizeSettings", () => {
  it("defaults the tree to expanded unless collapsed is explicit", () => {
    expect(normalizeSettings({
      fieldName: "vfolder",
      pathSeparator: "/",
      showUncategorized: false,
      defaultExpandState: "expanded"
    }).defaultExpandState).toBe("expanded");

    expect(normalizeSettings({
      fieldName: "vfolder",
      pathSeparator: "/",
      showUncategorized: false,
      defaultExpandState: "collapsed"
    }).defaultExpandState).toBe("collapsed");
  });
});

describe("virtual folder path operations", () => {
  it("renames a path prefix and keeps child segments", () => {
    expect(replaceVirtualPathPrefixes(
      ["技术/数据库/MySQL", "项目/后端"],
      "/",
      ["技术", "数据库"],
      ["技术", "Data"]
    )).toEqual([
      ["技术", "Data", "MySQL"],
      ["项目", "后端"]
    ]);
  });

  it("removes a virtual folder branch without deleting unrelated paths", () => {
    expect(removeVirtualPathPrefix(
      ["技术/数据库/MySQL", "技术/前端", "项目/后端"],
      "/",
      ["技术", "数据库"]
    )).toEqual([
      ["技术", "前端"],
      ["项目", "后端"]
    ]);
  });

  it("moves only the dragged file entry and preserves other paths", () => {
    expect(moveFileVirtualPath(
      ["技术/数据库/MySQL", "项目/后端"],
      "/",
      ["技术", "数据库", "MySQL"],
      ["工作流", "复盘"]
    )).toEqual([
      ["工作流", "复盘"],
      ["项目", "后端"]
    ]);
  });

  it("adds a virtual path and keeps existing entries", () => {
    expect(addFileVirtualPath(
      "技术/数据库/MySQL",
      "/",
      ["项目", "后端"]
    )).toEqual([
      ["技术", "数据库", "MySQL"],
      ["项目", "后端"]
    ]);

    expect(addFileVirtualPath(
      ["技术/数据库/MySQL", "项目/后端"],
      "/",
      ["项目", "后端"]
    )).toEqual([
      ["技术", "数据库", "MySQL"],
      ["项目", "后端"]
    ]);
  });

  it("computes folder drag target and prevents self or descendant drops", () => {
    expect(getMovedFolderTargetPrefix(["技术", "数据库"], ["项目"])).toEqual([
      "项目",
      "数据库"
    ]);
    expect(canMoveFolder(["技术", "数据库"], ["项目"])).toBe(true);
    expect(canMoveFolder(["技术", "数据库"], ["技术", "数据库", "MySQL"])).toBe(false);
    expect(canMoveFolder(["技术"], [])).toBe(false);
  });

  it("renames only the last folder segment", () => {
    expect(getRenamedFolderPrefix(["技术", "数据库"], "Data")).toEqual(["技术", "Data"]);
  });

  it("writes single, array, and empty frontmatter values", () => {
    const frontmatter: Record<string, unknown> = {};
    applyVirtualPathsToFrontmatter(frontmatter, "vfolder", "/", [["A", "B"]]);
    expect(frontmatter.vfolder).toBe("A/B");

    applyVirtualPathsToFrontmatter(frontmatter, "vfolder", "/", [["A", "B"], ["C"]]);
    expect(frontmatter.vfolder).toEqual(["A/B", "C"]);

    applyVirtualPathsToFrontmatter(frontmatter, "vfolder", "/", []);
    expect(frontmatter).not.toHaveProperty("vfolder");
  });

  it("creates root placeholder names with numeric suffixes", () => {
    expect(makePlaceholderFileName(
      ["技术", "数据库"],
      new Set(["数据库.md", "数据库 1.md"])
    )).toBe("数据库 2.md");
  });
});
