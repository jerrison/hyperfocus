import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

window.scrollTo = () => undefined;

if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => undefined;
  Element.prototype.releasePointerCapture = () => undefined;
}

if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => undefined;
}

const emptyRect: DOMRect = {
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  toJSON: () => ({}),
};

function emptyRectList(): DOMRectList {
  const list = [emptyRect] as unknown as DOMRectList;
  Object.defineProperty(list, 'item', { value: () => null });
  return list;
}

if (typeof Range !== 'undefined') {
  if (!Range.prototype.getClientRects) {
    Range.prototype.getClientRects = () => emptyRectList();
  }
  if (!Range.prototype.getBoundingClientRect) {
    Range.prototype.getBoundingClientRect = () => emptyRect;
  }
}

const nodeProtos = [Node.prototype, Text.prototype] as unknown as {
  getClientRects?: () => DOMRectList;
  getBoundingClientRect?: () => DOMRect;
}[];
for (const proto of nodeProtos) {
  if (!proto.getClientRects) {
    Object.defineProperty(proto, 'getClientRects', { value: () => emptyRectList(), configurable: true });
  }
  if (!proto.getBoundingClientRect) {
    Object.defineProperty(proto, 'getBoundingClientRect', { value: () => emptyRect, configurable: true });
  }
}

if (!document.elementFromPoint) {
  document.elementFromPoint = () => null;
}

afterEach(() => {
  cleanup();
});
