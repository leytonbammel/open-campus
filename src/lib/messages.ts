export const PREVIEW_PORT_NAME = 'oc-preview';

export type OcMessage =
  | {
      type: 'oc/preview';
      varsCss: string;
      fontHref: string | null;
      dark: boolean;
      cardPalette: string[];
      cardImages: string[];
    }
  | { type: 'oc/preview-end' }
  | { type: 'oc/fetch-css'; urls: string[] } // dev only; reply: { texts: (string | null)[] }
  | { type: 'oc/sites-changed' }
  | { type: 'oc/run-google-spike' }; // dev only; reply: SpikeReport
