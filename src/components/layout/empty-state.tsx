import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"

type EmptyStateProps = {
  icon: LucideIcon
  title: string
  description: string
  action?: ReactNode
}

export function EmptyState({ icon: Icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="flex min-h-56 flex-col items-center justify-center px-5 py-10 text-center">
      <div className="mb-4 rounded-xl border border-white/10 bg-white/[0.035] p-3">
        <Icon className="size-6 text-white/30" aria-hidden="true" />
      </div>
      <p className="text-sm font-bold text-white">{title}</p>
      <p className="mt-1 max-w-md text-xs leading-5 text-white/40">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  )
}

