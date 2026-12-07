/** 我的檢舉 (WP3.8): the reports I filed and their status. */
import type { MyReport, ReportReason } from '@bitemap/shared';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { Icon, Page } from '../../ui';

const REASON_LABEL: Record<ReportReason, string> = {
  harass: '騷擾',
  scam: '詐騙',
  inappropriate: '不當內容',
  impersonation: '冒充他人',
  other: '其他',
};

const STATUS_LABEL: Record<MyReport['status'], string> = {
  open: '處理中',
  actioned: '已處理',
  dismissed: '未成立',
};

const STATUS_TAG: Record<MyReport['status'], string> = {
  open: 'tag sky',
  actioned: 'tag leaf',
  dismissed: 'tag line',
};

/** `createdAt` as the Taipei calendar day. */
function formatReportDay(createdAt: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(createdAt));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}/${get('month')}/${get('day')}`;
}

export function MyReportsScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const reports = useQuery({
    ...trpc.safety.reports.list.queryOptions(),
    retry: false,
    enabled: session.data != null,
  });

  const items = reports.data?.items ?? [];

  return (
    <Page title="我的檢舉" hasTab onBack={() => void navigate('/safety')}>
      {reports.isPending ? (
        <span className="muted">載入中…</span>
      ) : reports.isError ? (
        <span className="muted">載入失敗，請再試一次</span>
      ) : items.length === 0 ? (
        <span className="muted">沒有檢舉紀錄</span>
      ) : (
        <div className="rows">
          {items.map((item) => (
            <div className="row" key={item.id}>
              <span className="tx">
                <b>{REASON_LABEL[item.reason]}</b>
                <small>{formatReportDay(item.createdAt)}</small>
              </span>
              <span className={STATUS_TAG[item.status]}>{STATUS_LABEL[item.status]}</span>
            </div>
          ))}
        </div>
      )}

      <div className="tip">
        <Icon name="dots" className="ic-s" />
        從對話或個人頁的 ⋯ 檢舉
      </div>
    </Page>
  );
}
