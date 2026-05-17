import { parseVirtualPaths } from "./virtual-tree";

export function joinVirtualPath(pathSegments: string[], separator: string): string {
  return pathSegments.join(separator);
}

export function normalizeVirtualPath(pathSegments: string[]): string[] {
  return pathSegments.map((segment) => segment.trim()).filter(Boolean);
}

export function virtualPathKey(pathSegments: string[]): string {
  return pathSegments.join("\u0000");
}

export function startsWithPath(pathSegments: string[], prefix: string[]): boolean {
  return prefix.length <= pathSegments.length
    && prefix.every((segment, index) => pathSegments[index] === segment);
}

export function replacePathPrefix(
  pathSegments: string[],
  sourcePrefix: string[],
  targetPrefix: string[]
): string[] {
  if (!startsWithPath(pathSegments, sourcePrefix)) {
    return pathSegments;
  }

  return [...targetPrefix, ...pathSegments.slice(sourcePrefix.length)];
}

export function replaceVirtualPathPrefixes(
  fieldValue: unknown,
  separator: string,
  sourcePrefix: string[],
  targetPrefix: string[]
): string[][] {
  return dedupePaths(parseVirtualPaths(fieldValue, separator).map((pathSegments) => (
    replacePathPrefix(pathSegments, sourcePrefix, targetPrefix)
  )));
}

export function removeVirtualPathPrefix(
  fieldValue: unknown,
  separator: string,
  sourcePrefix: string[]
): string[][] {
  return dedupePaths(parseVirtualPaths(fieldValue, separator).filter((pathSegments) => (
    !startsWithPath(pathSegments, sourcePrefix)
  )));
}

export function moveFileVirtualPath(
  fieldValue: unknown,
  separator: string,
  currentPath: string[],
  targetPath: string[]
): string[][] {
  return dedupePaths(parseVirtualPaths(fieldValue, separator).map((pathSegments) => (
    virtualPathKey(pathSegments) === virtualPathKey(currentPath) ? targetPath : pathSegments
  )));
}

export function addFileVirtualPath(
  fieldValue: unknown,
  separator: string,
  targetPath: string[]
): string[][] {
  return dedupePaths([
    ...parseVirtualPaths(fieldValue, separator),
    targetPath
  ]);
}

export function applyVirtualPathsToFrontmatter(
  frontmatter: Record<string, unknown>,
  fieldName: string,
  separator: string,
  paths: string[][]
): void {
  const values = dedupePaths(paths).map((pathSegments) => joinVirtualPath(pathSegments, separator));

  if (values.length === 0) {
    delete frontmatter[fieldName];
  } else if (values.length === 1) {
    frontmatter[fieldName] = values[0];
  } else {
    frontmatter[fieldName] = values;
  }
}

export function getMovedFolderTargetPrefix(sourcePath: string[], targetFolderPath: string[]): string[] {
  const folderName = sourcePath[sourcePath.length - 1];
  return [...targetFolderPath, folderName];
}

export function canMoveFolder(sourcePath: string[], targetFolderPath: string[]): boolean {
  if (sourcePath.length === 0) {
    return false;
  }

  const targetPrefix = getMovedFolderTargetPrefix(sourcePath, targetFolderPath);
  if (virtualPathKey(sourcePath) === virtualPathKey(targetPrefix)) {
    return false;
  }

  return !startsWithPath(targetFolderPath, sourcePath);
}

export function getRenamedFolderPrefix(sourcePath: string[], newName: string): string[] {
  const normalizedName = newName.trim();
  return [...sourcePath.slice(0, -1), normalizedName];
}

export function makePlaceholderFileName(folderPath: string[], existingPaths: Set<string>): string {
  const baseName = folderPath[folderPath.length - 1] || "虚拟文件夹";
  let candidate = `${baseName}.md`;
  let index = 1;

  while (existingPaths.has(candidate)) {
    candidate = `${baseName} ${index}.md`;
    index += 1;
  }

  return candidate;
}

function dedupePaths(paths: string[][]): string[][] {
  const seen = new Set<string>();
  const result: string[][] = [];

  for (const pathSegments of paths.map(normalizeVirtualPath)) {
    if (pathSegments.length === 0) {
      continue;
    }

    const key = virtualPathKey(pathSegments);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(pathSegments);
    }
  }

  return result;
}
