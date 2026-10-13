import { NavLink } from 'react-router-dom';
import { Breadcrumbs as MuiBreadcrumbs, Typography, Link } from '@mui/material';

export interface BreadcrumbItem {
  label: string;
  href?: string;
  onClick?: () => void;
}

export function Breadcrumbs({ items, separator, maxItems, sx }: {
  items: BreadcrumbItem[];
  separator?: React.ReactNode;
  maxItems?: number;
  sx?: object;
}) {
  return (
    <MuiBreadcrumbs maxItems={maxItems ?? 8} itemsAfterCollapse={2} itemsBeforeCollapse={2} separator={separator} sx={sx}>
      {items.map((item, index) => {
        const isLast = index === items.length - 1;
        const key = item.href ?? item.label;
        if (isLast) {
          if (item.onClick) {
            return <Typography key={key} color="primary" sx={{ cursor: 'pointer' }} onClick={item.onClick}>{item.label}</Typography>;
          }
          return <Typography key={key} color="text.primary">{item.label}</Typography>;
        }
        if (item.href) {
          return (
            <Link key={key} component={NavLink} to={item.href} underline="hover" color="inherit">
              {item.label}
            </Link>
          );
        }
        if (item.onClick) {
          return <Typography key={key} color="inherit" sx={{ cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }} onClick={item.onClick}>{item.label}</Typography>;
        }
        return <Typography key={key} color="text.primary">{item.label}</Typography>;
      })}
    </MuiBreadcrumbs>
  );
}