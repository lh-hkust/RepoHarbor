import { testTheme } from './test-utils';

// Helpers for reading the CSS that MUI / emotion actually attached to an
// element. jsdom does not evaluate media queries or :hover in
// getComputedStyle, so breakpoint and hover assertions read the stylesheet
// rules that target the element's emotion classes instead.

interface MatchedRule {
  selector: string;
  /** min-width of the enclosing @media rule in px, or null outside a media rule. */
  minWidthPx: number | null;
  style: CSSStyleDeclaration;
}

function matchingRules(el: Element): MatchedRule[] {
  const emotionClasses = Array.from(el.classList).filter((cls) => cls.startsWith('css-'));
  const matched: MatchedRule[] = [];
  const visit = (rule: CSSRule, minWidthPx: number | null) => {
    if (rule.type === CSSRule.MEDIA_RULE) {
      const mediaRule = rule as CSSMediaRule;
      const minWidth = /min-width:\s*(\d+)px/.exec(mediaRule.media.mediaText);
      Array.from(mediaRule.cssRules).forEach((child) => visit(child, minWidth ? Number(minWidth[1]) : null));
      return;
    }
    if (rule.type !== CSSRule.STYLE_RULE) return;
    const styleRule = rule as CSSStyleRule;
    const selectorClasses = styleRule.selectorText.match(/\.[\w-]+/g) ?? [];
    if (!selectorClasses.some((cls) => emotionClasses.includes(cls.slice(1)))) return;
    matched.push({ selector: styleRule.selectorText, minWidthPx, style: styleRule.style });
  };
  for (const styleSheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = styleSheet.cssRules;
    } catch {
      continue; // inaccessible sheet
    }
    Array.from(rules).forEach((rule) => visit(rule, null));
  }
  return matched;
}

/** The theme every renderWithProviders / renderWithTheme call renders with. */
export const theme = testTheme;

/** Computed rgb() form of a colour, resolved through jsdom's own normalisation. */
export function computedColorOf(color: string): string {
  const probe = document.createElement('span');
  probe.style.color = color;
  document.body.appendChild(probe);
  const computed = window.getComputedStyle(probe).color;
  probe.remove();
  return computed;
}

/** [min-width px, grid-template-columns] for each breakpoint rule on the element. */
export function gridTracksByBreakpoint(el: Element): Array<[number, string]> {
  return matchingRules(el)
    .filter((rule) => rule.style.getPropertyValue('grid-template-columns'))
    .map((rule): [number, string] => [rule.minWidthPx ?? 0, rule.style.getPropertyValue('grid-template-columns')])
    .sort((a, b) => a[0] - b[0]);
}

/** Value declared outside any media query, or undefined when not declared. */
export function declaredValue(el: Element, property: string): string | undefined {
  return matchingRules(el)
    .filter((rule) => rule.minWidthPx === null)
    .map((rule) => rule.style.getPropertyValue(property))
    .find((value) => value !== '');
}

/**
 * font-size values declared for a descendant (e.g. '.MuiSvgIcon-root') by
 * rules scoped to the element's own emotion classes. Read as a declaration
 * on purpose: jsdom resolves conflicting rules by document order instead of
 * specificity, so an icon's computed font-size depends on whether the
 * card's descendant rule or the icon's own default was inserted first.
 */
export function descendantFontSizesFor(el: Element, descendantSelector: string): string[] {
  return matchingRules(el)
    .filter((rule) => rule.minWidthPx === null && rule.selector.endsWith(` ${descendantSelector}`))
    .map((rule) => rule.style.getPropertyValue('font-size'))
    .filter((value) => value !== '');
}

/**
 * Declaration blocks of the :hover rules whose classes all sit on the element
 * itself (rules for descendants are left out). Selectors are not returned:
 * two otherwise identical cards get different emotion class hashes as soon as
 * one of them carries an sx prop.
 */
export function hoverDeclarationsFor(el: Element): string[] {
  const elementClasses = Array.from(el.classList);
  const declarations = matchingRules(el)
    .filter((rule) => rule.selector.includes(':hover'))
    .filter((rule) => (rule.selector.match(/\.[\w-]+/g) ?? []).every((cls) => elementClasses.includes(cls.slice(1))))
    .map((rule) => rule.style.cssText);
  return Array.from(new Set(declarations)).sort();
}
