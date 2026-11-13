import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterEach } from 'bun:test';
import { cleanup } from '@testing-library/react';

declare global { var __UI_SDK_STRICT__: boolean | undefined; var IS_REACT_ACT_ENVIRONMENT: boolean | undefined }

function register() {
  if (GlobalRegistrator.isRegistered) return;
  GlobalRegistrator.register({ url: 'http://localhost/items' });
  globalThis.__UI_SDK_STRICT__ = true;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  HTMLElement.prototype.showPopover = function () {};
  HTMLElement.prototype.hidePopover = function () {};
  Element.prototype.getAnimations = () => [];
  Element.prototype.scrollIntoView = function () {};
  Element.prototype.checkVisibility = () => true;
  document.head.append(Object.assign(document.createElement('style'), { textContent: '[popover] { display: block !important }' }));
}

register();

/**
 * Call at the top of each component test file. The DOM stays registered for the rest of
 * the run: a second registration leaves the libraries holding the first document.
 * `screen` binds before registration, so query through render() instead.
 */
export function useDom() {
  afterEach(cleanup);
}
