import { GRAPHICS_MODES, graphicsMode, onGraphicsChange, setGraphics } from '../graphics';
import { createRadioMenu } from './radiomenu';

export function createGraphicsMenu(): HTMLElement {
  return createRadioMenu('graphics-menu', 'Graphics', 'Graphics: glass or solid (no transparency)',
    GRAPHICS_MODES, graphicsMode, setGraphics, onGraphicsChange);
}
