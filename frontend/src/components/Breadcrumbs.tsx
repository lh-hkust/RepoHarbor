import { NavLink } from 'react-router-dom';
import { Breadcrumbs as MuiBreadcrumbs, Typography, Link } from '@mui/material';

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

export function Breadcrumbs({ items }: { items: BreadcrumbItem[] }) {
  return (
    <MuiBreadcrumbs maxItems={8} itemsAfterCollapse={2} itemsBeforeCollapse={2}>
      {items.map((item, index) => {
        const isLast = index === items.length - 1;
        if (isLast || !item.href) {
          return <Typography key={index} color="text.primary">{item.label}</Typography>;
        }
        return (
          <Link key={index} component={NavLink} to={item.href} underline="hover" color="inherit">
            {item.label}
          </Link>
        );
      })}
    </MuiBreadcrumbs>
  );
}
