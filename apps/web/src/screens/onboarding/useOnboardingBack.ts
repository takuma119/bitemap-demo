import { useLocation, useNavigate } from 'react-router';

/** Real history back when the step was reached in-app, else the previous step's URL. */
export function useOnboardingBack(fallback: string): () => void {
  const navigate = useNavigate();
  const location = useLocation();
  return () => {
    if (location.key !== 'default') {
      void navigate(-1);
    } else {
      void navigate(fallback);
    }
  };
}
