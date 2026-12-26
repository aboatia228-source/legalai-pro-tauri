/** نسخة الأندرويد: مفيش نسخ احتياطي — مكوّنات فاضية وحالة فاضية. */
import type React from 'react';
export * from './constants.stub';
export const BackupScreen: React.FC<any> = () => null;
export const BackupBanner: React.FC<any> = () => null;
export const FullBackupPanel: React.FC<any> = () => null;
export const BackupSettingsSection: React.FC<any> = () => null;
import { useEmptyBackupState } from './empty-surface';
export const useBackupState = useEmptyBackupState;
export type FullBackupAPI = any;
