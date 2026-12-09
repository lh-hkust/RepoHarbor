/**
 * jsdom's getComputedStyle only applies stylesheet rules when the element is
 * attached to the document that carries the <style> tags, so re-resolve the
 * style after the render has flushed emotion styles into document.head.
 */
export function getComputedStyle(el: HTMLElement): CSSStyleDeclaration {
  // Reading from the element's owner document picks up emotion's injected
  // <style> elements (jsdom implements the class-rule cascade for them).
  return el.ownerDocument.defaultView?.getComputedStyle(el) ?? window.getComputedStyle(el);
}
