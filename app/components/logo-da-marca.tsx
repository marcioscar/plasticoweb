import { MARCA } from "~/lib/marca"
import { cn } from "~/lib/utils"

/** O logo, ou o nome escrito quando a empresa ainda não tem arquivo de logo. */
export function LogoDaMarca({ className }: { className?: string }) {
  if (!MARCA.logo) {
    return (
      <span className={cn("flex items-center text-sm font-bold whitespace-nowrap text-black", className)}>
        {MARCA.nome}
      </span>
    )
  }
  return (
    <img src={MARCA.logo} alt={MARCA.completo} className={className} width={349} height={86} />
  )
}
