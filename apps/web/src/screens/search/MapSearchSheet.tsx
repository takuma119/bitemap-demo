/** 搜尋 (WP2.5): live sections, recent searches and quick filters. */
import { useNavigate } from 'react-router';

export function MapSearchSheet() {
  const navigate = useNavigate();
  return (
    <div className="sheet">
      <button
        type="button"
        className="handle"
        aria-label="收合"
        onClick={() => {
          void navigate('/');
        }}
      />
      <p className="muted bm-placeholder">WP 待做</p>
    </div>
  );
}
