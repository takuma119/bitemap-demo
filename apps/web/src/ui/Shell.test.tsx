import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Page, TabBar } from './Shell';

describe('shared shell safe-area surfaces', () => {
  it('keeps the header, sticky foot and tab bar on their shared shell hooks', () => {
    const { container } = render(
      <>
        <Page title="安全區域測試" foot={<button type="button">送出</button>}>
          <p>內容</p>
        </Page>
        <TabBar current="me" />
      </>,
    );

    expect(container.querySelector('.pg > .hd')).toBeInTheDocument();
    expect(container.querySelector('.pg > .pg-foot')).toContainElement(
      screen.getByRole('button', { name: '送出' }),
    );
    expect(container.querySelector('.ph-tabs')).toBeInTheDocument();
  });
});
