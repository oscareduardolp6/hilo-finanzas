/* Componente de LÓGICA de Ajustes.

   Es el container más pequeño del refactor, y el que cierra el paso 12: con él
   `DesktopShell` deja de recibir props por completo. Partido en dos como los
   demás, para que el "¿seguro?" de borrar movimientos no siga esperando al
   reabrir la hoja. */

import { useAuth } from '../../../../app/auth-context';
import { useHiloStore } from '../../../../app/store-context';
import { SettingsModal } from '../components/SettingsModal';

export type SettingsContainerProps = {
  desktop?: boolean;
};

export function SettingsContainer({ desktop }: SettingsContainerProps) {
  const open = useHiloStore((s) => s.settingsOpen);
  if (!open) return null;
  return <SettingsSheet desktop={desktop} />;
}

function SettingsSheet({ desktop }: SettingsContainerProps) {
  const setOpen = useHiloStore((s) => s.setSettingsOpen);
  const ocrSettings = useHiloStore((s) => s.ocrSettings);
  const saveOcrSettings = useHiloStore((s) => s.saveOcrSettings);
  const verifyOcrSettings = useHiloStore((s) => s.verifyOcrSettings);
  const openFromSettings = useHiloStore((s) => s.openFromSettings);
  const resetTransactions = useHiloStore((s) => s.resetTransactions);
  const { user, signIn, signOut, signInError } = useAuth();

  return (
    <SettingsModal
      ocrSettings={ocrSettings}
      onSaveOcrSettings={(settings) => void saveOcrSettings(settings)}
      onVerifyOcrSettings={verifyOcrSettings}
      onResetTransactions={resetTransactions}
      onOpenImport={() => openFromSettings('import')}
      onOpenBackup={() => openFromSettings('backup')}
      onOpenBenefits={() => openFromSettings('benefits')}
      onOpenDefaultAccounts={() => openFromSettings('defaultAccounts')}
      onOpenExclusions={() => openFromSettings('exclusions')}
      signedIn={user !== null}
      signInError={signInError}
      onSignIn={signIn}
      onSignOut={signOut}
      onClose={() => setOpen(false)}
      desktop={desktop}
    />
  );
}
