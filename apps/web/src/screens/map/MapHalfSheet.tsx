/** 附近店家 (WP2.4): today's picks plus the nearby list. */
import { useNavigate } from 'react-router';

export function MapHalfSheet() {
  const navigate = useNavigate();
  return (
    <div className="sheet half">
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
