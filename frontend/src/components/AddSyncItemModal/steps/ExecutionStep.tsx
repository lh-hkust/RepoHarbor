import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  FormControl,
  FormHelperText,
  MenuItem,
  Select,
  TextField,
  Typography,
} from '@mui/material';
import ExpandMoreOutlined from '@mui/icons-material/ExpandMoreOutlined';
import { FormField } from '../../shared/FormField';
import { useConfig } from '../../../context/ConfigContext';
import {
  FREQUENCY_PRESETS,
  PRIORITY_OPTIONS,
  CUSTOM_FREQUENCY_VALUE,
  MANUAL_FREQUENCY_VALUE,
} from '../constants';

export function ExecutionStep(props: {
  syncFrequencyMode: string;
  onFrequencyModeChange: (mode: string) => void;
  customCron: string;
  onCustomCronChange: (v: string) => void;
  customCronError: boolean;
  priority: number;
  onPriorityChange: (v: number) => void;
  proxy: string;
  onProxyChange: (v: string) => void;
  syncTimeoutMinutes: string;
  onSyncTimeoutChange: (v: string) => void;
  /** When true (e.g. editing an item with non-default advanced values) the
   *  advanced section starts expanded so the editor sees them right away. */
  advancedDefaultExpanded?: boolean;
}) {
  const { t } = useConfig();

  return (
    <>
      {/* sync_frequency is the most-used execution field — it sits on top. */}
      <Box sx={{ mb: 2 }}>
        <FormField label={t('syncFrequency')} helpText={t('syncFrequencyHint')}>
          <FormControl fullWidth>
            <Select
              value={props.syncFrequencyMode}
              onChange={(e) => props.onFrequencyModeChange(e.target.value)}
            >
              <MenuItem value={MANUAL_FREQUENCY_VALUE}>{t('frequencyManual')}</MenuItem>
              {FREQUENCY_PRESETS.map((p) => (
                <MenuItem key={p.value} value={p.value}>
                  {t(p.labelKey)}
                </MenuItem>
              ))}
              <MenuItem value={CUSTOM_FREQUENCY_VALUE}>{t('frequencyCustom')}</MenuItem>
            </Select>
            <FormHelperText>{t('frequencyManualHint')}</FormHelperText>
          </FormControl>
          {props.syncFrequencyMode === CUSTOM_FREQUENCY_VALUE && (
            <TextField
              fullWidth
              sx={{ mt: 1 }}
              placeholder="hourly, daily, weekly, 1d, 12h, 30m"
              value={props.customCron}
              error={props.customCronError}
              onChange={(e) => props.onCustomCronChange(e.target.value)}
              helperText={props.customCronError ? t('syncFrequencyError') : t('syncFrequencyHint')}
            />
          )}
        </FormField>
      </Box>

      {/* Low-frequency execution fields (priority / timeout / proxy) live in a
          collapsed "Advanced" accordion so the common path stays short. */}
      <Accordion
        defaultExpanded={props.advancedDefaultExpanded}
        slotProps={{ transition: { unmountOnExit: true } }}
      >
        <AccordionSummary expandIcon={<ExpandMoreOutlined />}>
          <Typography variant="subtitle2">{t('advancedSectionTitle')}</Typography>
        </AccordionSummary>
        <AccordionDetails>
          <Box sx={{ mb: 2 }}>
            <FormField label={t('priority')} helpText={t('priorityHint')}>
              <FormControl fullWidth>
                <Select
                  value={props.priority}
                  onChange={(e) => props.onPriorityChange(Number(e.target.value))}
                >
                  {PRIORITY_OPTIONS.map((opt) => (
                    <MenuItem key={opt.value} value={opt.value}>
                      {t(opt.labelKey)}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </FormField>
          </Box>

          <Box sx={{ mb: 2 }}>
            <FormField label={t('releaseSyncTimeout')} helpText={t('releaseSyncTimeoutHint')}>
              <TextField
                fullWidth
                type="number"
                slotProps={{ htmlInput: { min: 1 } }}
                placeholder="10"
                value={props.syncTimeoutMinutes}
                onChange={(e) => props.onSyncTimeoutChange(e.target.value)}
              />
            </FormField>
          </Box>

          <Typography variant="subtitle2" sx={{ mt: 2, mb: 1, color: 'text.secondary' }}>
            {t('networkAccessGroup')}
          </Typography>
          <Box sx={{ mb: 2 }}>
            <FormField label={t('proxyField')} helpText={t('proxyFieldHint')}>
              <TextField
                fullWidth
                placeholder="http://127.0.0.1:7890"
                value={props.proxy}
                onChange={(e) => props.onProxyChange(e.target.value)}
              />
            </FormField>
          </Box>
        </AccordionDetails>
      </Accordion>
    </>
  );
}
