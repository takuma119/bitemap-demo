/** 隱私權政策 / 服務條款 (WP1.3): one policy page component. */
import { Page } from '../../ui';

export interface LegalPageProps {
  doc: 'privacy' | 'terms';
}

const TITLES: Record<LegalPageProps['doc'], string> = {
  privacy: '隱私權政策',
  terms: '服務條款',
};

export function LegalPage({ doc }: LegalPageProps) {
  return (
    <Page title={TITLES[doc]} back={false} hasTab>
      <p className="muted bm-placeholder">WP 待做</p>
    </Page>
  );
}

/** Registry entries; the screen table takes components without props. */
export function PrivacyPolicyScreen() {
  return <LegalPage doc="privacy" />;
}

export function TermsOfServiceScreen() {
  return <LegalPage doc="terms" />;
}
