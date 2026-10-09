import { Divider } from '@mui/material';
import { useConfig } from '../context/ConfigContext';
import { PageHeader } from './shared/PageHeader';
import { PageContainer } from './shared/PageContainer';
import { NotificationList } from './NotificationList';

export function NotificationPage() {
  const { t } = useConfig();

  return (
    <PageContainer>
      <PageHeader title={t('notifications')} />
      <Divider sx={{ mb: 2 }} />
      <NotificationList showHeader />
    </PageContainer>
  );
}
