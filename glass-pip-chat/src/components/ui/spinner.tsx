import { cn } from "@/lib/utils"
import { LoaderCircle } from "lucide-react"

/**
 * The span turns, not the icon: a rotating svg makes the browser update the whole window on every
 * display frame, while a rotating element is left to the GPU.
 */
function SpinIcon({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span aria-hidden="true" className={cn("inline-block size-4 shrink-0 animate-spin", className)} {...props}>
      <LoaderCircle className="block size-full" />
    </span>
  )
}

function Spinner(props: React.ComponentProps<"span">) {
  return <SpinIcon data-slot="spinner" role="status" aria-label="Loading" aria-hidden={undefined} {...props} />
}

export { SpinIcon, Spinner }
