import type { Href } from 'expo-router';
import type { Notification } from '@vehicle-os/contracts';

/**
 * Where a notice opens: the thing it is about, not just its vehicle (user, 2026-12-01). A paper
 * that is expiring opens that paper; a service due or late opens the vehicle on Due, a warranty on
 * Parts, an expiring registration or policy with no paper on Docs; a garage's notice opens the
 * garage. A recall has no screen of its own — the notifications list opens it in a sheet — so here
 * it is its vehicle. `null`: nothing to open.
 */
export function noticeHref(
  notice: Pick<Notification, 'notificationType' | 'vehicleId' | 'garageId' | 'payload'>,
): Href | null {
  const documentId = notice.payload.documentId;
  if (typeof documentId === 'string')
    return { pathname: '/document/[id]', params: { id: documentId } };
  const type = notice.notificationType;
  if (notice.vehicleId) {
    const tab =
      type.startsWith('MAINTENANCE') || type.startsWith('TASK')
        ? 'planned'
        : type === 'WARRANTY_EXPIRING'
          ? 'parts'
          : type.endsWith('_EXPIRING')
            ? 'documents'
            : null;
    return {
      pathname: '/vehicle/[id]',
      params: tab ? { id: notice.vehicleId, tab } : { id: notice.vehicleId },
    };
  }
  if (notice.garageId) return { pathname: '/garage/[id]', params: { id: notice.garageId } };
  return null;
}
