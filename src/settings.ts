export interface VirtualFoldersSettings {
  fieldName: string;
  pathSeparator: string;
  showUncategorized: boolean;
  defaultExpandState: "expanded" | "collapsed";
}

export const DEFAULT_SETTINGS: VirtualFoldersSettings = {
  fieldName: "vfolder",
  pathSeparator: "/",
  showUncategorized: false,
  defaultExpandState: "expanded"
};

export function normalizeSettings(settings: VirtualFoldersSettings): VirtualFoldersSettings {
  return {
    fieldName: settings.fieldName.trim() || DEFAULT_SETTINGS.fieldName,
    pathSeparator: settings.pathSeparator || DEFAULT_SETTINGS.pathSeparator,
    showUncategorized: settings.showUncategorized,
    defaultExpandState: settings.defaultExpandState === "collapsed" ? "collapsed" : "expanded"
  };
}
