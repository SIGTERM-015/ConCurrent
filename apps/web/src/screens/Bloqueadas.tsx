import { inApp } from '../control/notice';
import { t } from '../ui/language';
import { Sheet } from '../ui/sheet';

/** The page cannot ask again after a no, so it says where to undo it. Chrome reads the permission of the app only when it starts. */
export function Bloqueadas({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title={t('Notificaciones bloqueadas', 'Notifications are blocked')} onClose={onClose}>
      {inApp() ? (
        <ol class="steps">
          <li>{t('En los ajustes de Android, permite las notificaciones de ConCurrent.', 'In Android settings, allow notifications for ConCurrent.')}</li>
          <li>{t('Reinicia el móvil, o fuerza la detención de Chrome en sus ajustes.', 'Restart the phone, or force stop Chrome in its settings.')}</li>
          <li>{t('Abre ConCurrent y actívalas otra vez.', 'Open ConCurrent and turn them on again.')}</li>
        </ol>
      ) : (
        <ol class="steps">
          <li>{t(`En los ajustes del navegador, permite las notificaciones de ${location.host}.`, `In the browser settings, allow notifications for ${location.host}.`)}</li>
          <li>{t('Vuelve aquí y actívalas otra vez.', 'Come back here and turn them on again.')}</li>
        </ol>
      )}
    </Sheet>
  );
}
