declare module 'virtual:legalai-judicial-ai' {
  import type React from 'react';
  export const AIAssistantTab: React.FC<any>;
  export const AiRuntimeBanner: React.FC<any>;
  export const FloatingLegalRobot: React.FC<any>;
  export const JUDICIAL_AI_TAB_ID: string;
  export const JUDICIAL_AI_BAR: { readonly label: string };
  export const JUDICIAL_AI_NAV_ITEM: any;
  export const JUDICIAL_AI_TOPBAR_BUTTON: React.FC<{ onOpen?: () => void }> | null;
  export const JUDICIAL_AI_NOTICES: readonly { name: string; license: string; url: string; copyright: string }[];
}
