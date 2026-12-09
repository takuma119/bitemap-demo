/** 搜尋 (WP2.5): live sections, recent searches and quick filters. */
import { Sheet } from '../../ui';

import { SearchPanel } from './SearchPanel';

export function MapSearchSheet() {
  return (
    <Sheet srch>
      <SearchPanel placeholder="想吃什麼？" />
    </Sheet>
  );
}
