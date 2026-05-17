import {
  App,
  ButtonComponent,
  ItemView,
  Menu,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  TextComponent,
  WorkspaceLeaf,
  normalizePath,
  setIcon
} from "obsidian";
import {
  buildVirtualFolderTree,
  hasVisibleNodes,
  parseVirtualPaths,
  type VirtualFolderFileInput,
  type VirtualFolderFileNode,
  type VirtualFolderNode
} from "./src/virtual-tree";
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  type VirtualFoldersSettings
} from "./src/settings";
import {
  addFileVirtualPath,
  applyVirtualPathsToFrontmatter,
  canMoveFolder,
  getMovedFolderTargetPrefix,
  getRenamedFolderPrefix,
  joinVirtualPath,
  makePlaceholderFileName,
  moveFileVirtualPath,
  removeVirtualPathPrefix,
  replaceVirtualPathPrefixes,
  virtualPathKey
} from "./src/vfolder-operations";

const VIEW_TYPE_VIRTUAL_FOLDERS = "virtual-folders-view";
const REFRESH_DELAY_MS = 200;

interface ObsidianVirtualFile extends VirtualFolderFileInput {
  sourceFile: TFile;
}

interface DragPayload {
  type: "file" | "folder";
  filePath?: string;
  virtualPath: string[];
}

export default class VirtualFoldersPlugin extends Plugin {
  settings: VirtualFoldersSettings = DEFAULT_SETTINGS;
  private refreshTimer: number | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(
      VIEW_TYPE_VIRTUAL_FOLDERS,
      (leaf) => new VirtualFoldersView(leaf, this)
    );

    this.addRibbonIcon("folder-tree", "Open virtual folders", () => {
      void this.activateView();
    });

    this.addCommand({
      id: "open-virtual-folders",
      name: "Open virtual folders",
      callback: () => {
        void this.activateView();
      }
    });

    this.addSettingTab(new VirtualFoldersSettingTab(this.app, this));

    this.registerEvent(this.app.metadataCache.on("changed", () => this.scheduleRefresh()));
    this.registerEvent(this.app.vault.on("create", () => this.scheduleRefresh()));
    this.registerEvent(this.app.vault.on("delete", () => this.scheduleRefresh()));
    this.registerEvent(this.app.vault.on("rename", () => this.scheduleRefresh()));
    this.registerEvent(this.app.vault.on("modify", () => this.scheduleRefresh()));
  }

  onunload(): void {
    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  async activateView(): Promise<void> {
    const existingLeaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_VIRTUAL_FOLDERS)[0];
    const leaf = existingLeaf ?? this.app.workspace.getRightLeaf(false);

    if (!leaf) {
      return;
    }

    await leaf.setViewState({
      type: VIEW_TYPE_VIRTUAL_FOLDERS,
      active: true
    });

    this.app.workspace.revealLeaf(leaf);
  }

  async loadSettings(): Promise<void> {
    this.settings = normalizeSettings({
      ...DEFAULT_SETTINGS,
      ...(await this.loadData())
    });
  }

  async saveSettings(): Promise<void> {
    this.settings = normalizeSettings(this.settings);
    await this.saveData(this.settings);
    this.scheduleRefresh();
  }

  buildTree(): VirtualFolderNode<ObsidianVirtualFile> {
    const files = this.app.vault.getMarkdownFiles().map((file) => this.toVirtualFileInput(file));
    return buildVirtualFolderTree(files, this.settings);
  }

  scheduleRefresh(): void {
    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer);
    }

    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_VIRTUAL_FOLDERS)) {
        const view = leaf.view;
        if (view instanceof VirtualFoldersView) {
          view.render();
        }
      }
    }, REFRESH_DELAY_MS);
  }

  private toVirtualFileInput(file: TFile): ObsidianVirtualFile {
    const cache = this.app.metadataCache.getFileCache(file);
    return {
      path: file.path,
      basename: file.basename,
      extension: file.extension,
      modifiedTime: file.stat.mtime,
      frontmatter: cache?.frontmatter,
      sourceFile: file
    };
  }
}

class VirtualFoldersView extends ItemView {
  private toggledFolderKeys = new Set<string>();
  private lastDefaultExpandState: VirtualFoldersSettings["defaultExpandState"] | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: VirtualFoldersPlugin
  ) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_VIRTUAL_FOLDERS;
  }

  getDisplayText(): string {
    return "Virtual folders";
  }

  getIcon(): string {
    return "folder-tree";
  }

  async onOpen(): Promise<void> {
    this.render();
  }

  render(): void {
    if (this.lastDefaultExpandState !== this.plugin.settings.defaultExpandState) {
      this.toggledFolderKeys.clear();
      this.lastDefaultExpandState = this.plugin.settings.defaultExpandState;
    }

    const container = this.containerEl.children[1] as HTMLElement;
    container.empty();
    container.addClass("virtual-folders-view");

    const root = this.plugin.buildTree();

    if (!hasVisibleNodes(root)) {
      container.createEl("div", {
        cls: "virtual-folders-empty",
        text: "没有可显示的虚拟文件夹"
      });
      return;
    }

    const treeEl = container.createDiv({ cls: "virtual-folders-tree" });
    this.registerRootDropTarget(treeEl);
    this.renderFolderContents(root, treeEl, []);
  }

  private renderFolderContents(
    folder: VirtualFolderNode<ObsidianVirtualFile>,
    parentEl: HTMLElement,
    parentPath: string[]
  ): void {
    for (const childFolder of folder.children.values()) {
      const folderPath = [...parentPath, childFolder.name];
      this.renderFolderNode(childFolder, parentEl, folderPath);
    }

    for (const file of folder.files) {
      this.renderFileNode(file, parentEl);
    }
  }

  private renderFolderNode(
    folder: VirtualFolderNode<ObsidianVirtualFile>,
    parentEl: HTMLElement,
    folderPath: string[]
  ): void {
    const key = virtualPathKey(folderPath);
    const collapsed = this.isCollapsed(key);
    const folderEl = parentEl.createDiv({
      cls: "virtual-folders-node virtual-folders-folder-node"
    });

    const rowEl = folderEl.createDiv({
      cls: `virtual-folders-row virtual-folders-folder-row${collapsed ? " is-collapsed" : ""}`,
      attr: {
        draggable: "true",
        "data-path": joinVirtualPath(folderPath, this.plugin.settings.pathSeparator)
      }
    });

    const collapseIconEl = rowEl.createSpan({ cls: "virtual-folders-collapse-icon" });
    setIcon(collapseIconEl, collapsed ? "chevron-right" : "chevron-down");

    const folderIconEl = rowEl.createSpan({ cls: "virtual-folders-file-icon" });
    setIcon(folderIconEl, collapsed ? "folder-closed" : "folder-open");

    rowEl.createSpan({ cls: "virtual-folders-label", text: folder.name });

    const childrenEl = folderEl.createDiv({
      cls: `virtual-folders-children${collapsed ? " is-hidden" : ""}`
    });

    this.registerDomEvent(rowEl, "click", () => {
      this.toggleFolder(key);
    });
    this.registerDomEvent(rowEl, "contextmenu", (event) => {
      this.showFolderMenu(event, folderPath, key);
    });
    this.registerDragSource(rowEl, {
      type: "folder",
      virtualPath: folderPath
    });
    this.registerDropTarget(rowEl, folderPath);

    if (!collapsed) {
      this.renderFolderContents(folder, childrenEl, folderPath);
    }
  }

  private renderFileNode(
    file: VirtualFolderFileNode<ObsidianVirtualFile>,
    parentEl: HTMLElement
  ): void {
    const rowEl = parentEl.createDiv({
      cls: "virtual-folders-row virtual-folders-file-row",
      attr: {
        role: "button",
        tabindex: "0",
        draggable: "true",
        "aria-label": `Open ${file.name}`
      }
    });

    const spacerEl = rowEl.createSpan({ cls: "virtual-folders-collapse-icon" });
    setIcon(spacerEl, "dot");

    const fileIconEl = rowEl.createSpan({ cls: "virtual-folders-file-icon" });
    setIcon(fileIconEl, "file-text");

    rowEl.createSpan({ cls: "virtual-folders-label", text: file.name });

    this.registerDomEvent(rowEl, "click", () => {
      void this.openFile(file.source.sourceFile, false);
    });
    this.registerDomEvent(rowEl, "keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        void this.openFile(file.source.sourceFile, false);
      }
    });
    this.registerDomEvent(rowEl, "contextmenu", (event) => {
      this.showFileMenu(event, file);
    });
    this.registerDragSource(rowEl, {
      type: "file",
      filePath: file.source.sourceFile.path,
      virtualPath: file.virtualPath
    });
  }

  private isCollapsed(folderKey: string): boolean {
    if (this.plugin.settings.defaultExpandState === "collapsed") {
      return !this.toggledFolderKeys.has(folderKey);
    }

    return this.toggledFolderKeys.has(folderKey);
  }

  private toggleFolder(folderKey: string): void {
    if (this.toggledFolderKeys.has(folderKey)) {
      this.toggledFolderKeys.delete(folderKey);
    } else {
      this.toggledFolderKeys.add(folderKey);
    }

    this.render();
  }

  private showFolderMenu(event: MouseEvent, folderPath: string[], folderKey: string): void {
    event.preventDefault();
    event.stopPropagation();

    const menu = new Menu();
    menu.addItem((item) => item
      .setTitle("新建虚拟文件夹")
      .setIcon("folder-plus")
      .onClick(() => {
        void this.createVirtualFolder(folderPath);
      }));
    menu.addItem((item) => item
      .setTitle("重命名虚拟文件夹")
      .setIcon("pencil")
      .onClick(() => {
        void this.renameVirtualFolder(folderPath);
      }));
    menu.addItem((item) => item
      .setTitle("删除虚拟文件夹")
      .setIcon("trash")
      .onClick(() => {
        void this.deleteVirtualFolder(folderPath);
      }));
    menu.addSeparator();
    menu.addItem((item) => item
      .setTitle(this.isCollapsed(folderKey) ? "展开" : "折叠")
      .setIcon(this.isCollapsed(folderKey) ? "chevron-down" : "chevron-right")
      .onClick(() => {
        this.toggleFolder(folderKey);
      }));
    menu.showAtMouseEvent(event);
  }

  private showFileMenu(event: MouseEvent, file: VirtualFolderFileNode<ObsidianVirtualFile>): void {
    event.preventDefault();
    event.stopPropagation();

    const sourceFile = file.source.sourceFile;
    const menu = new Menu();
    menu.addItem((item) => item
      .setTitle("打开")
      .setIcon("file-text")
      .onClick(() => {
        void this.openFile(sourceFile, false);
      }));
    menu.addItem((item) => item
      .setTitle("在新标签页打开")
      .setIcon("panel-top-open")
      .onClick(() => {
        void this.openFile(sourceFile, true);
      }));
    menu.addSeparator();
    menu.addItem((item) => item
      .setTitle("复制路径")
      .setIcon("copy")
      .onClick(() => {
        void navigator.clipboard.writeText(sourceFile.path);
        new Notice("已复制真实路径");
      }));
    menu.addItem((item) => item
      .setTitle("在系统中显示")
      .setIcon("folder-search")
      .onClick(() => {
        this.showInSystem(sourceFile);
      }));
    menu.addSeparator();
    menu.addItem((item) => item
      .setTitle("添加到虚拟文件夹")
      .setIcon("folder-plus")
      .onClick(() => {
        void this.addFileToVirtualFolder(file);
      }));
    menu.addItem((item) => item
      .setTitle("重命名")
      .setIcon("pencil")
      .onClick(() => {
        void this.renameFile(sourceFile);
      }));
    menu.addItem((item) => item
      .setTitle("删除")
      .setIcon("trash")
      .setWarning(true)
      .onClick(() => {
        void this.deleteFile(sourceFile);
      }));
    menu.showAtMouseEvent(event);
  }

  private async openFile(file: TFile, newTab: boolean): Promise<void> {
    const leaf = newTab
      ? this.app.workspace.getLeaf("tab")
      : this.app.workspace.getMostRecentLeaf() ?? this.app.workspace.getLeaf("tab");
    await leaf.openFile(file);
    await this.app.workspace.revealLeaf(leaf);
  }

  private async createVirtualFolder(parentPath: string[]): Promise<void> {
    const folderName = await promptForText(this.app, {
      title: "新建虚拟文件夹",
      placeholder: "输入文件夹名称"
    });
    const normalizedName = folderName?.trim();
    if (!normalizedName) {
      return;
    }

    const folderPath = [...parentPath, normalizedName];
    const existingPaths = new Set(this.app.vault.getMarkdownFiles().map((file) => file.path));
    const fileName = makePlaceholderFileName(folderPath, existingPaths);
    const fieldName = this.plugin.settings.fieldName;
    const vfolder = joinVirtualPath(folderPath, this.plugin.settings.pathSeparator);
    const content = [
      "---",
      `${fieldName}: ${JSON.stringify(vfolder)}`,
      "---",
      "",
      `# ${normalizedName}`,
      "",
      "这个文件用于占位虚拟文件夹。"
    ].join("\n");

    await this.app.vault.create(normalizePath(fileName), content);
    new Notice(`已新建虚拟文件夹：${vfolder}`);
    this.plugin.scheduleRefresh();
  }

  private async renameVirtualFolder(sourcePath: string[]): Promise<void> {
    const currentName = sourcePath[sourcePath.length - 1];
    const newName = await promptForText(this.app, {
      title: "重命名虚拟文件夹",
      placeholder: currentName,
      initialValue: currentName
    });
    const normalizedName = newName?.trim();
    if (!normalizedName || normalizedName === currentName) {
      return;
    }

    const targetPrefix = getRenamedFolderPrefix(sourcePath, normalizedName);
    await this.replaceFolderPrefix(sourcePath, targetPrefix);
    new Notice(`已重命名为：${joinVirtualPath(targetPrefix, this.plugin.settings.pathSeparator)}`);
  }

  private async deleteVirtualFolder(sourcePath: string[]): Promise<void> {
    const confirmed = window.confirm(`从相关笔记中移除虚拟路径：${joinVirtualPath(sourcePath, this.plugin.settings.pathSeparator)}？真实文件不会被删除。`);
    if (!confirmed) {
      return;
    }

    const fieldName = this.plugin.settings.fieldName;
    const separator = this.plugin.settings.pathSeparator;
    await this.processMatchingFiles(sourcePath, (frontmatter) => {
      const paths = removeVirtualPathPrefix(frontmatter[fieldName], separator, sourcePath);
      applyVirtualPathsToFrontmatter(frontmatter, fieldName, separator, paths);
    });
    new Notice("已移除虚拟文件夹路径");
  }

  private async replaceFolderPrefix(sourcePath: string[], targetPrefix: string[]): Promise<void> {
    const fieldName = this.plugin.settings.fieldName;
    const separator = this.plugin.settings.pathSeparator;
    await this.processMatchingFiles(sourcePath, (frontmatter) => {
      const paths = replaceVirtualPathPrefixes(frontmatter[fieldName], separator, sourcePath, targetPrefix);
      applyVirtualPathsToFrontmatter(frontmatter, fieldName, separator, paths);
    });
    this.plugin.scheduleRefresh();
  }

  private async processMatchingFiles(
    sourcePath: string[],
    mutate: (frontmatter: Record<string, unknown>) => void
  ): Promise<void> {
    const fieldName = this.plugin.settings.fieldName;
    const separator = this.plugin.settings.pathSeparator;
    const files = this.app.vault.getMarkdownFiles().filter((file) => {
      const fieldValue = this.app.metadataCache.getFileCache(file)?.frontmatter?.[fieldName];
      return parseVirtualPaths(fieldValue, separator).some((pathSegments) => (
        pathSegments.length >= sourcePath.length
          && sourcePath.every((segment, index) => pathSegments[index] === segment)
      ));
    });

    for (const file of files) {
      await this.app.fileManager.processFrontMatter(file, mutate);
    }
  }

  private async renameFile(file: TFile): Promise<void> {
    const newName = await promptForText(this.app, {
      title: "重命名文件",
      placeholder: file.basename,
      initialValue: file.basename
    });
    const normalizedName = newName?.trim();
    if (!normalizedName || normalizedName === file.basename) {
      return;
    }

    const parentPath = file.parent?.path && file.parent.path !== "/" ? `${file.parent.path}/` : "";
    const nextName = normalizedName.endsWith(".md") ? normalizedName : `${normalizedName}.md`;
    await this.app.fileManager.renameFile(file, normalizePath(`${parentPath}${nextName}`));
  }

  private async addFileToVirtualFolder(file: VirtualFolderFileNode<ObsidianVirtualFile>): Promise<void> {
    const separator = this.plugin.settings.pathSeparator;
    const targetPath = await promptForText(this.app, {
      title: "添加到虚拟文件夹",
      placeholder: `例如：工作流${separator}复盘`,
      initialValue: joinVirtualPath(file.virtualPath, separator)
    });
    const normalizedPath = targetPath?.trim();
    if (!normalizedPath) {
      return;
    }

    const targetPaths = parseVirtualPaths(normalizedPath, separator);
    if (targetPaths.length !== 1) {
      new Notice(`请输入一个有效虚拟路径，使用 ${separator} 分隔文件夹`);
      return;
    }

    const fieldName = this.plugin.settings.fieldName;
    let wasAlreadyPresent = false;
    await this.app.fileManager.processFrontMatter(file.source.sourceFile, (frontmatter) => {
      const existingPaths = parseVirtualPaths(frontmatter[fieldName], separator);
      const targetKey = virtualPathKey(targetPaths[0]);
      wasAlreadyPresent = existingPaths.some((pathSegments) => virtualPathKey(pathSegments) === targetKey);
      const paths = addFileVirtualPath(frontmatter[fieldName], separator, targetPaths[0]);
      applyVirtualPathsToFrontmatter(frontmatter, fieldName, separator, paths);
    });

    new Notice(wasAlreadyPresent ? "该文件已在这个虚拟文件夹中" : "已添加到虚拟文件夹");
    this.plugin.scheduleRefresh();
  }

  private async deleteFile(file: TFile): Promise<void> {
    const confirmed = await this.app.fileManager.promptForDeletion(file);
    if (confirmed) {
      await this.app.fileManager.trashFile(file);
    }
  }

  private showInSystem(file: TFile): void {
    const requireFromWindow = (window as unknown as {
      require?: (moduleName: string) => { shell?: { showItemInFolder?: (path: string) => void } };
    }).require;
    const shell = requireFromWindow?.("electron").shell;
    const adapter = this.app.vault.adapter as typeof this.app.vault.adapter & {
      getFullPath?: (normalizedPath: string) => string;
    };
    const fullPath = adapter.getFullPath?.(file.path);

    if (shell?.showItemInFolder && fullPath) {
      shell.showItemInFolder(fullPath);
    } else {
      new Notice("当前环境不支持在系统中显示");
    }
  }

  private registerDragSource(rowEl: HTMLElement, payload: DragPayload): void {
    this.registerDomEvent(rowEl, "dragstart", (event) => {
      event.dataTransfer?.setData("application/x-virtual-folder-node", JSON.stringify(payload));
      event.dataTransfer?.setData("text/plain", joinVirtualPath(payload.virtualPath, this.plugin.settings.pathSeparator));
      event.dataTransfer?.setDragImage(rowEl, 8, 8);
    });
  }

  private registerDropTarget(rowEl: HTMLElement, targetFolderPath: string[]): void {
    this.registerDomEvent(rowEl, "dragover", (event) => {
      if (this.hasDragPayload(event)) {
        event.preventDefault();
        rowEl.addClass("is-drop-target");
      }
    });
    this.registerDomEvent(rowEl, "dragleave", () => {
      rowEl.removeClass("is-drop-target");
    });
    this.registerDomEvent(rowEl, "drop", (event) => {
      rowEl.removeClass("is-drop-target");
      const payload = this.readDragPayload(event);
      if (!payload) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      void this.handleDrop(payload, targetFolderPath);
    });
  }

  private registerRootDropTarget(treeEl: HTMLElement): void {
    this.registerDomEvent(treeEl, "dragover", (event) => {
      if (!this.hasDragPayload(event)) {
        return;
      }

      if (this.isOverTreeRow(event)) {
        treeEl.removeClass("is-root-drop-target");
        return;
      }

      event.preventDefault();
      treeEl.addClass("is-root-drop-target");
    });
    this.registerDomEvent(treeEl, "dragleave", (event) => {
      if (!treeEl.contains(event.relatedTarget as Node | null)) {
        treeEl.removeClass("is-root-drop-target");
      }
    });
    this.registerDomEvent(treeEl, "drop", (event) => {
      if (this.isOverTreeRow(event)) {
        return;
      }

      treeEl.removeClass("is-root-drop-target");
      const payload = this.readDragPayload(event);
      if (!payload) {
        return;
      }

      if (payload.type !== "folder") {
        new Notice("文件需要移动到具体虚拟文件夹");
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      void this.handleDrop(payload, []);
    });
  }

  private isOverTreeRow(event: DragEvent): boolean {
    return event.target instanceof Element && event.target.closest(".virtual-folders-row") !== null;
  }

  private readDragPayload(event: DragEvent): DragPayload | null {
    const raw = event.dataTransfer?.getData("application/x-virtual-folder-node");
    if (!raw) {
      return null;
    }

    try {
      const payload = JSON.parse(raw) as DragPayload;
      if ((payload.type === "file" || payload.type === "folder") && Array.isArray(payload.virtualPath)) {
        return payload;
      }
    } catch {
      return null;
    }

    return null;
  }

  private hasDragPayload(event: DragEvent): boolean {
    return Array.from(event.dataTransfer?.types ?? []).includes("application/x-virtual-folder-node");
  }

  private async handleDrop(payload: DragPayload, targetFolderPath: string[]): Promise<void> {
    if (payload.type === "folder") {
      if (!canMoveFolder(payload.virtualPath, targetFolderPath)) {
        new Notice("不能把虚拟文件夹移动到自身或子文件夹下");
        return;
      }

      await this.replaceFolderPrefix(
        payload.virtualPath,
        getMovedFolderTargetPrefix(payload.virtualPath, targetFolderPath)
      );
      new Notice("已移动虚拟文件夹");
      return;
    }

    const file = payload.filePath ? this.app.vault.getFileByPath(payload.filePath) : null;
    if (!file) {
      new Notice("未找到要移动的文件");
      return;
    }

    const fieldName = this.plugin.settings.fieldName;
    const separator = this.plugin.settings.pathSeparator;
    await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
      const paths = moveFileVirtualPath(frontmatter[fieldName], separator, payload.virtualPath, targetFolderPath);
      applyVirtualPathsToFrontmatter(frontmatter, fieldName, separator, paths);
    });
    new Notice("已移动文件的虚拟路径");
    this.plugin.scheduleRefresh();
  }
}

class TextPromptModal extends Modal {
  private value: string;
  private readonly title: string;
  private readonly placeholder: string;
  private readonly resolve: (value: string | null) => void;

  constructor(
    app: App,
    options: { title: string; placeholder: string; initialValue?: string },
    resolve: (value: string | null) => void
  ) {
    super(app);
    this.title = options.title;
    this.placeholder = options.placeholder;
    this.value = options.initialValue ?? "";
    this.resolve = resolve;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: this.title });

    const input = new TextComponent(contentEl)
      .setPlaceholder(this.placeholder)
      .setValue(this.value)
      .onChange((value) => {
        this.value = value;
      });

    const buttonContainer = contentEl.createDiv({ cls: "virtual-folders-modal-buttons" });
    new ButtonComponent(buttonContainer)
      .setButtonText("取消")
      .onClick(() => {
        this.resolve(null);
        this.close();
      });
    new ButtonComponent(buttonContainer)
      .setButtonText("确定")
      .setCta()
      .onClick(() => {
        this.resolve(this.value);
        this.close();
      });

    input.inputEl.focus();
    input.inputEl.select();
    this.scope.register([], "Enter", () => {
      this.resolve(this.value);
      this.close();
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

function promptForText(
  app: App,
  options: { title: string; placeholder: string; initialValue?: string }
): Promise<string | null> {
  return new Promise((resolve) => {
    new TextPromptModal(app, options, resolve).open();
  });
}

class VirtualFoldersSettingTab extends PluginSettingTab {
  constructor(
    app: VirtualFoldersPlugin["app"],
    private readonly plugin: VirtualFoldersPlugin
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Frontmatter field")
      .setDesc("Markdown frontmatter field used as the virtual folder path.")
      .addText((text) => {
        text
          .setPlaceholder(DEFAULT_SETTINGS.fieldName)
          .setValue(this.plugin.settings.fieldName)
          .onChange(async (value) => {
            this.plugin.settings.fieldName = value;
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Path separator")
      .setDesc("Separator used to split a field value into virtual folder levels.")
      .addText((text) => {
        text
          .setPlaceholder(DEFAULT_SETTINGS.pathSeparator)
          .setValue(this.plugin.settings.pathSeparator)
          .onChange(async (value) => {
            this.plugin.settings.pathSeparator = value;
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Show uncategorized files")
      .setDesc("Show Markdown files without a valid virtual folder path under 未分类.")
      .addToggle((toggle) => {
        toggle
          .setValue(this.plugin.settings.showUncategorized)
          .onChange(async (value) => {
            this.plugin.settings.showUncategorized = value;
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Default expand state")
      .setDesc("Choose whether virtual folders open expanded or collapsed by default.")
      .addDropdown((dropdown) => {
        dropdown
          .addOption("expanded", "Expanded")
          .addOption("collapsed", "Collapsed")
          .setValue(this.plugin.settings.defaultExpandState)
          .onChange(async (value) => {
            this.plugin.settings.defaultExpandState = value === "collapsed" ? "collapsed" : "expanded";
            await this.plugin.saveSettings();
          });
      });
  }
}
