import { Button, toast } from '@/components/ui'
import { progressText, RestoreFields, useRestore } from '@/features/sync/RestoreForm'
import { finishRestore } from './finishRestore'
import { StepBody, StepFooter, StepHeading } from './StepLayout'

export function RestoreStep({ onDone }: { onDone(): void }) {
  const restore = useRestore('remote', async (r) => {
    await finishRestore()
    if (r.failedAttachments) toast(`${r.failedAttachments} attachments will finish downloading in the background.`)
    onDone()
  })

  return (
    <>
      <StepBody>
        <StepHeading
          title="Restore from cloud backup"
          subtitle="Enter the recovery code you saved when you turned on cloud backup. On iPhone it’s offered above the keyboard if you saved it to Passwords."
        />
        <div className="pb-4">
          <RestoreFields restore={restore} formId="welcome-restore" />
        </div>
      </StepBody>
      <StepFooter>
        <Button block size="lg" type="submit" form="welcome-restore" loading={restore.busy} disabled={!restore.code.trim()}>
          {restore.busy ? progressText(restore.progress) : 'Restore'}
        </Button>
      </StepFooter>
    </>
  )
}
