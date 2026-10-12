import { Box, Typography } from '@mui/material';
import type { ReactNode } from 'react';

interface FormFieldProps {
  label: string;
  required?: boolean;
  error?: string;
  helpText?: string;
  id?: string;
  children: ReactNode;
}

export function FormField({ label, required, error, helpText, id, children }: FormFieldProps) {
  return (
    <Box id={id} sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      <Typography component="label" variant="body2">
        {label}
        {required && <Box component="span" sx={{ color: 'error.main', ml: 0.5 }}>*</Box>}
      </Typography>
      {children}
      {error && <Typography color="error" variant="caption">{error}</Typography>}
      {helpText && !error && <Typography color="text.secondary" variant="caption">{helpText}</Typography>}
    </Box>
  );
}
