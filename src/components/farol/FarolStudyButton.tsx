'use client'

export type FarolStudyButtonState = {
  label: string
  open: () => void
  disabled: boolean
}

export function FarolStudyButton({ label, open, disabled }: FarolStudyButtonState) {
  return <button type="button" className="ft-return-menu ft-hands" data-testid="live-game-study-hand-button"
    aria-haspopup="dialog" disabled={disabled} onClick={open}>{label}<span aria-hidden="true">⌄</span></button>
}
