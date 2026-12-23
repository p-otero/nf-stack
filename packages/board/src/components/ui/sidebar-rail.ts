"use client"

import { createContext } from "react"

/** True inside a Sidebar collapsed to its icon rail, where parts show only their icon and name it in a tooltip. */
const SidebarRailContext = createContext(false)

export { SidebarRailContext }
