"use client"

import { use, type ReactNode } from "react"
import { ChevronsUpDownIcon } from "lucide-react"

import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Link, type LinkProps } from "@/components/ui/link"
import { SidebarRailContext } from "@/components/ui/sidebar-rail"
import { ControlTooltip } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

type SidebarBrandProps = {
  /** A logo or a lucide icon, drawn on a primary tile; the rail shows only this. */
  icon: ReactNode
  /**
   * `false` draws the icon without the tile, larger and in the text colour, so a monochrome logo shows as itself: dark
   * on light, light on dark. Defaults to `true`.
   */
  tile?: boolean
  /** The product, team or workspace name. */
  title: ReactNode
  /** A line under the title, like a plan or an organisation. */
  subtitle?: ReactNode
  /** Makes the brand a link, usually home. Ignored with a `menu`. */
  href?: string
  /** Props for the link, like `onFollow` for a client router. */
  link?: Omit<LinkProps, "href" | "children" | "variant">
  /**
   * The items of a switcher, like a team or workspace picker (`DropdownMenuItem`s, groups, separators): the brand
   * becomes the menu's trigger.
   */
  menu?: ReactNode
  /** The link's or the menu trigger's name, and its tooltip in the rail. The title, when it's a string, by default. */
  label?: string
  className?: string
}

const rowClassName =
  "flex h-control w-full min-w-0 in-data-[slot=sidebar-header]:h-control-lg items-center justify-start gap-items rounded-control px-inline text-start group-data-collapsed/sidebar:justify-center group-data-collapsed/sidebar:px-0"

type BrandContentProps = Pick<SidebarBrandProps, "icon" | "tile" | "title" | "subtitle"> & { chevron?: boolean }

function BrandContent({ icon, tile = true, title, subtitle, chevron }: BrandContentProps) {
  return (
    <>
      <span
        data-slot="sidebar-brand-icon"
        className={cn(
          "flex size-control-sm shrink-0 items-center justify-center",
          tile
            ? "overflow-hidden rounded-control bg-primary text-primary-foreground [&_svg]:size-4"
            : "text-foreground [&_svg]:size-6",
        )}
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col group-data-collapsed/sidebar:hidden">
        <span data-slot="sidebar-brand-title" className="truncate text-body font-semibold text-foreground">
          {title}
        </span>
        {subtitle !== undefined && (
          <span data-slot="sidebar-brand-subtitle" className="truncate text-caption font-normal text-muted-foreground">
            {subtitle}
          </span>
        )}
      </span>
      {chevron && (
        <ChevronsUpDownIcon className="size-4 shrink-0 text-muted-foreground group-data-collapsed/sidebar:hidden" />
      )}
    </>
  )
}

/**
 * A sidebar's brand: an icon tile, a title and an optional line under it, as a link or the trigger of a switcher
 * menu. In the icon rail it shrinks to the tile, named by `label` in a tooltip.
 */
function SidebarBrand({ icon, tile, title, subtitle, href, link, menu, label, className }: SidebarBrandProps) {
  const rail = use(SidebarRailContext)
  const name = label ?? (typeof title === "string" ? title : undefined)
  const content = (
    <BrandContent icon={icon} tile={tile} title={title} subtitle={subtitle} chevron={menu !== undefined} />
  )

  if (menu !== undefined) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          variant="ghost"
          aria-label={name}
          tooltip={rail ? { content: name, side: "end" } : false}
          className={cn(rowClassName, "font-normal", className)}
          render={(part) => <button {...part} data-slot="sidebar-brand" />}
        >
          {content}
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side={rail ? "end" : "bottom"}
          align="start"
          className="min-w-(--anchor-width) narrow:min-w-56"
        >
          {menu}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  if (href !== undefined) {
    const anchor = (
      <Link
        {...link}
        href={href}
        variant="plain"
        aria-label={rail ? name : undefined}
        data-slot="sidebar-brand"
        className={cn(
          rowClassName,
          "outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
      >
        {content}
      </Link>
    )
    return rail && name !== undefined ? (
      <ControlTooltip label={name} tooltip={{ content: name, side: "end" }}>
        {anchor}
      </ControlTooltip>
    ) : (
      anchor
    )
  }

  return (
    <div data-slot="sidebar-brand" className={cn(rowClassName, className)}>
      {content}
    </div>
  )
}

export { SidebarBrand }
export type { SidebarBrandProps }
