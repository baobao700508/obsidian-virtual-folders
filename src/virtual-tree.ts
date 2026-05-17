import { normalizeSettings, type VirtualFoldersSettings } from "./settings";

export interface VirtualFolderFileInput {
  path: string;
  basename: string;
  extension: string;
  modifiedTime: number;
  frontmatter?: Record<string, unknown>;
}

export interface VirtualFolderFileNode<TFile = VirtualFolderFileInput> {
  type: "file";
  name: string;
  path: string;
  virtualPath: string[];
  modifiedTime: number;
  source: TFile;
}

export interface VirtualFolderNode<TFile = VirtualFolderFileInput> {
  type: "folder";
  name: string;
  children: Map<string, VirtualFolderNode<TFile>>;
  files: VirtualFolderFileNode<TFile>[];
}

export const UNCATEGORIZED_FOLDER_NAME = "未分类";

export function createVirtualFolderNode<TFile>(name: string): VirtualFolderNode<TFile> {
  return {
    type: "folder",
    name,
    children: new Map(),
    files: []
  };
}

export function parseVirtualPaths(value: unknown, separator: string): string[][] {
  const rawPaths = typeof value === "string"
    ? [value]
    : Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];

  const normalizedPaths: string[][] = [];
  const seen = new Set<string>();

  for (const rawPath of rawPaths) {
    const segments = rawPath.split(separator).map((segment) => segment.trim());

    if (segments.length === 0 || segments.some((segment) => segment.length === 0)) {
      continue;
    }

    const key = segments.join("\u0000");
    if (!seen.has(key)) {
      normalizedPaths.push(segments);
      seen.add(key);
    }
  }

  return normalizedPaths;
}

export function buildVirtualFolderTree<TFile extends VirtualFolderFileInput>(
  files: TFile[],
  settings: VirtualFoldersSettings
): VirtualFolderNode<TFile> {
  const normalizedSettings = normalizeSettings(settings);
  const root = createVirtualFolderNode<TFile>("");
  const uncategorized = createVirtualFolderNode<TFile>(UNCATEGORIZED_FOLDER_NAME);

  for (const file of files) {
    if (file.extension !== "md") {
      continue;
    }

    const fieldValue = file.frontmatter?.[normalizedSettings.fieldName];
    const paths = parseVirtualPaths(fieldValue, normalizedSettings.pathSeparator);

    if (paths.length === 0) {
      if (normalizedSettings.showUncategorized) {
        addFileToFolder(uncategorized, file);
      }
      continue;
    }

    for (const pathSegments of paths) {
      addFileAtPath(root, pathSegments, file);
    }
  }

  if (normalizedSettings.showUncategorized && uncategorized.files.length > 0) {
    root.children.set(UNCATEGORIZED_FOLDER_NAME, uncategorized);
  }

  sortVirtualFolderTree(root);
  return root;
}

function addFileAtPath<TFile extends VirtualFolderFileInput>(
  root: VirtualFolderNode<TFile>,
  pathSegments: string[],
  file: TFile
): void {
  let current = root;

  for (const segment of pathSegments) {
    let child = current.children.get(segment);
    if (!child) {
      child = createVirtualFolderNode<TFile>(segment);
      current.children.set(segment, child);
    }
    current = child;
  }

  addFileToFolder(current, file, pathSegments);
}

function addFileToFolder<TFile extends VirtualFolderFileInput>(
  folder: VirtualFolderNode<TFile>,
  file: TFile,
  virtualPath: string[] = []
): void {
  const key = virtualPath.join("\u0000");
  if (folder.files.some((existingFile) => (
    existingFile.path === file.path && existingFile.virtualPath.join("\u0000") === key
  ))) {
    return;
  }

  folder.files.push({
    type: "file",
    name: `${file.basename}.md`,
    path: file.path,
    virtualPath,
    modifiedTime: file.modifiedTime,
    source: file
  });
}

export function sortVirtualFolderTree<TFile>(folder: VirtualFolderNode<TFile>): void {
  const sortedChildren = [...folder.children.entries()].sort(([leftName], [rightName]) => (
    leftName.localeCompare(rightName)
  ));

  folder.children = new Map(sortedChildren);
  folder.files.sort((left, right) => {
    if (right.modifiedTime !== left.modifiedTime) {
      return right.modifiedTime - left.modifiedTime;
    }
    return left.name.localeCompare(right.name);
  });

  for (const child of folder.children.values()) {
    sortVirtualFolderTree(child);
  }
}

export function hasVisibleNodes<TFile>(root: VirtualFolderNode<TFile>): boolean {
  return root.children.size > 0 || root.files.length > 0;
}
