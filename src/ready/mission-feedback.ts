import type { MissionRef } from '../domain/mission-graph'
import { t } from '../i18n'
import { showUndoToast } from '../ui/undo-toast'

export function showMissionUnlocks(newlyUnlocked: readonly MissionRef[], schedule?: (id: string) => void) {
  if (!newlyUnlocked.length) return
  const firstTask = newlyUnlocked.find(ref => ref.kind === 'tasks')
  showUndoToast({
    message: t('ready.newlyUnlocked', { items: newlyUnlocked.map(ref => ref.title).join(' · ') }),
    actionLabel: t('schedule.plan'),
    onUndo: firstTask && schedule ? () => schedule(firstTask.id) : undefined,
    durationMs: 8_000,
    multiline: true,
  })
}
