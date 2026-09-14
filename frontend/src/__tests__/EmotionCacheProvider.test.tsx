import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { EmotionCacheProvider } from '../context/EmotionCacheProvider';

describe('EmotionCacheProvider', () => {
  it('renders children', () => {
    const { getByTestId } = render(
      <EmotionCacheProvider>
        <div data-testid="child">Hello</div>
      </EmotionCacheProvider>
    );
    expect(getByTestId('child')).toBeDefined();
  });

  it('does not throw when rendering', () => {
    const { container } = render(
      <EmotionCacheProvider>
        <div>Content</div>
      </EmotionCacheProvider>
    );
    expect(container).toBeDefined();
  });
});
