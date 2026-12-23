import type { ReactNode } from "react"

type PageHeaderProps = {
  eyebrow?: string
  title: string
  description?: string
  actions?: ReactNode
  wrapActions?: boolean
}

export function PageHeader({ eyebrow, title, description, actions, wrapActions }: PageHeaderProps) {
  return (
    <div className={`flex flex-col gap-4 border-b border-white/8 pb-5 sm:flex-row sm:items-end sm:justify-between ${wrapActions ? "sm:flex-wrap" : ""}`}>
      <div className={`min-w-0 space-y-1.5 ${wrapActions ? "sm:flex-[1_1_24rem]" : ""}`}>
        {eyebrow ? (
          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-primary/80">{eyebrow}</p>
        ) : null}
        <h1 className="text-2xl font-black tracking-tight text-white sm:text-3xl">{title}</h1>
        {description ? <p className="max-w-2xl text-sm leading-6 text-white/55">{description}</p> : null}
      </div>
      {actions ? <div className={`flex shrink-0 flex-wrap items-center gap-2 ${wrapActions ? "max-w-full" : ""}`}>{actions}</div> : null}
    </div>
  )
}
