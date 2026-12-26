declare module 'virtual:legalai-backup' {
  export const BACKUP_TAB_ID: string;
  export const BACKUP_NAV_TEXT: { readonly label: string; readonly shortLabel: string; readonly purpose: string; readonly steps: readonly string[] };
  export const BACKUP_SETTINGS_PURPOSE_SUFFIX: string;
  export const BACKUP_DASHBOARD_ROW_LABEL: string;
  export const RECOVERY_BANNER_TITLE: string;
  export const RECOVERY_BANNER_ADVICE: string;
  export function makeBackupPanelProps(input?: any): Record<string, any>;
  export function makeBackupScreenProps(input?: any): Record<string, any>;
}

declare module 'virtual:legalai-backup-ui' {
  import type React from 'react';
  export const BackupScreen: React.FC<any>;
  export const BackupBanner: React.FC<any>;
  export const FullBackupPanel: React.FC<any>;
  export const BackupSettingsSection: React.FC<any>;
  export const useBackupState: (api?: unknown) => { state: any };
  export type FullBackupAPI = any;
}

declare module 'virtual:legalai-backup-actions' {
  export function useBackupJsonActions(deps?: any): { handleExportBackup?: any; handleImportBackup?: any };
}
