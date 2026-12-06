/** 隱私權政策 / 服務條款 (WP1.3): one policy page component. */
import { useNavigate } from 'react-router';

import { Icon, Page } from '../../ui';
import { PRIVACY_SECTIONS } from './legal/privacy';
import { TERMS_SECTIONS } from './legal/terms';
import type { LegalSection } from './legal/types';

export interface LegalPageProps {
  doc: 'privacy' | 'terms';
}

const TITLES: Record<LegalPageProps['doc'], string> = {
  privacy: '隱私權政策',
  terms: '服務條款',
};

const SECTIONS: Record<LegalPageProps['doc'], LegalSection[]> = {
  privacy: PRIVACY_SECTIONS,
  terms: TERMS_SECTIONS,
};

export function LegalPage({ doc }: LegalPageProps) {
  const navigate = useNavigate();

  return (
    <Page title={TITLES[doc]} hasTab onBack={() => void navigate(-1)}>
      <div className="tip top" role="note">
        <Icon name="shield" />
        <span>草稿 DRAFT · 尚未經法律審閱</span>
      </div>
      <h1 className="big-t" style={{ fontSize: 24, marginTop: 6 }}>
        {TITLES[doc]}
      </h1>
      <span className="muted" style={{ fontSize: 13 }}>
        最後更新：2026-12-06
      </span>
      {SECTIONS[doc].map((section) => (
        <div key={section.heading} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <b>{section.heading}</b>
          {section.paragraphs.map((paragraph) => (
            <span key={paragraph} style={{ fontSize: 14.5, lineHeight: 1.6 }}>
              {paragraph}
            </span>
          ))}
        </div>
      ))}
      <span className="muted" style={{ fontSize: 13 }}>
        這份文件是草稿，尚未經法律審閱，內容可能變更。
      </span>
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
