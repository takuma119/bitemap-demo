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

  it('renders all five footer tabs with the unread badge on the chat tab', () => {
    render(<TabBar current="chat" badge={3} />);

    const tabs = screen.getAllByRole('button');
    expect(tabs).toHaveLength(5);
    for (const label of ['地圖', '約飯', '聊天', '排行榜', '個人']) {
      expect(tabs.some((tab) => tab.textContent?.includes(label))).toBe(true);
    }
    const chatTab = tabs.find((tab) => tab.textContent?.includes('聊天'));
    expect(chatTab?.querySelector('.bdg')).toHaveTextContent('3');
    const mealsTab = tabs.find((tab) => tab.textContent?.includes('約飯'));
    expect(mealsTab?.querySelector('.bdg')).not.toBeInTheDocument();
  });
});
