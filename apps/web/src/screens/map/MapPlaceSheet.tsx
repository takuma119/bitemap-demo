/** 店家卡片 (WP2.4): a place's detail sheet. */
import { useNavigate } from 'react-router';

export function MapPlaceSheet() {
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
