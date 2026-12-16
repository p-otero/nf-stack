"use client"

import { createParts } from "@ui-sdk/react/primitive"
import type { ComponentProps } from "react"

import { agentTaskBoard, createAgentTaskBoardController } from "@/components/ui/agent-task-board-primitive"
import { agentTaskMoves } from "@/components/ui/agent-task-moves-primitive"
import { agentTaskProposals } from "@/components/ui/agent-task-proposals-primitive"

const { Root: AgentTaskBoardRoot } = createParts(agentTaskBoard, { root: "div" })
const { Root: AgentTaskProposalsRoot } = createParts(agentTaskProposals, { root: "div" })
const { Root: AgentTaskMovesRoot } = createParts(agentTaskMoves, { root: "div" })

type AgentTaskBoardRootProps = ComponentProps<typeof AgentTaskBoardRoot>

export { AgentTaskBoardRoot, AgentTaskMovesRoot, AgentTaskProposalsRoot, createAgentTaskBoardController }
export type { AgentTaskBoardRootProps }
