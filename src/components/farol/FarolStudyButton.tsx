'use client'

function FarolStudyLensIcon() {
  return (
    <svg
      className="ft-settings-cog__icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="10.5" cy="10.5" r="5.8" />
      <path d="m14.8 14.8 5.2 5.2" />
      <path d="M8.2 10.5h4.6M10.5 8.2v4.6" />
    </svg>
  )
}

export type FarolStudyButtonState = {
  label: string
  href: string
}

export function FarolStudyButton({
  className = '',
  variant = 'brass',
  label,
  href,
}: FarolStudyButtonState & {
  className?: string
  variant?: 'brass' | 'outline'
}) {
  return (
    <a
      className={`ft-settings-cog ft-settings-cog--${variant} ft-study-lens ${className}`}
      data-testid="live-game-study-hand-button"
      data-label={label}
      aria-label={label}
      href={href}
      target="_blank"
      rel="noreferrer"
    >
      <FarolStudyLensIcon />
    </a>
  )
}
