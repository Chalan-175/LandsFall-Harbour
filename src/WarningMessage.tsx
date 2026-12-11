import type { ReactNode } from 'react';
import MaterialIcon from './MaterialIcon';

/** Warning guidance with a consistent icon and readable text. */
export default function WarningMessage({ children }: { children: ReactNode }) {
  return <div className="warning-message">
    <MaterialIcon name="warning" />
    <div>{children}</div>
  </div>;
}
