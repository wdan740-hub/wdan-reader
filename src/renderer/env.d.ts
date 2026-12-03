import type { ReaderAPI } from '../shared/types';
declare global {
  interface Window {
    reader: ReaderAPI;
  }
}
