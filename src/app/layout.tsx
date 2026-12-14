import type { Metadata } from 'next';
import './styles.css';

export const metadata: Metadata = {
  title: { default: 'ITAMS', template: '%s | ITAMS' },
  description: 'Centralized IT Asset Management System',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
