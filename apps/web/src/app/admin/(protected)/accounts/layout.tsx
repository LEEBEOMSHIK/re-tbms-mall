import {AccountSaveProvider} from './account-manager';

export default function AccountsLayout({children}:{children:React.ReactNode}) {
  return <AccountSaveProvider>{children}</AccountSaveProvider>;
}
