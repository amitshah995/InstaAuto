"use client"

import { useState, useRef, useEffect, Suspense } from "react"
import { useSearchParams, useRouter } from "next/navigation"
import { useInstagramSession } from "@/hooks/use-instagram-session"
import {
  Play,
  MessageSquare,
  Clock,
  Zap,
  Plus,
  Trash2,
  Save,
  ChevronRight,
  Info,
  Sliders,
  Maximize2,
  Compass,
  ArrowRight,
  Loader2,
  ArrowLeft,
  GitBranch,
  Link2,
  X
} from "lucide-react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { toast } from "sonner"
import { FlowTester } from "@/components/flows/flow-tester"
import { VersionHistory } from "@/components/flows/version-history"
import { BRAND_NAME } from "@/lib/site"
import { ConditionRulesEditor } from "@/components/flows/condition-rules-editor"
import { DEFAULT_TIMEZONE, sanitizeRules, type CondRule } from "@/lib/flows/conditions"
import { QuickRepliesField, quickRepliesFromContent, quickRepliesToContent, type QuickReplyDraft } from "@/components/dashboard/QuickRepliesField"
import { isValidAdFilter, normalizeAdFilter } from "@/lib/ads/referral"

// Trigger types the canvas keeps as they are when saving (the trigger node's `extra`). Anything else saves as keyword, as before
// (postback / quick reply payloads are case-sensitive and the API lowercases values, so they are deliberately not kept).
const KEPT_TRIGGER_TYPES = new Set(["keyword", "reply_all", "wildcard", "ref", "ad", "mention", "reaction", "reply"])
import { BlockKeySelect } from "@/components/blocks/DmBlocksField"
import { BLOCK_NODE_META, isBlockNodeType } from "@/lib/flows/block-nodes"

interface Node {
  id: string
  type: "trigger" | "message" | "delay" | "action" | "condition"
  x: number
  y: number
  title: string
  content: string
  extra?: string
  delaySeconds?: number // message nodes only — seconds to wait before sending
  quickReplies?: QuickReplyDraft[] // message nodes only — tappable chips under the message (max 13, 20 chars each)
  /**
   * Which kind of action node this is. Needed because the label (title) is editable, so it cannot be used to tell nodes
   * apart. Older saved flows have none and fall back to the original titles.
   */
  actionKind?: "tag" | "remove_tag" | "set_variable" | "ai" | "payment_link" | "document"
  varValue?: string // set_variable nodes only — the value to save (may use {{last_reply}} or {{other_variable}})
  /** Condition nodes only. true (default, and for every flow saved before) = pause and wait for the person's next message. false = decide right away. */
  waitForReply?: boolean
}

interface Connection {
  id: string
  fromId: string
  toId: string
  // Only meaningful when fromId is a "condition" node: the keyword that
  // routes to this branch. Empty/undefined = the default/fallback branch.
  label?: string
  // Condition branches only: extra rules (max 5, joined by AND/OR) next to the keyword. See lib/flows/conditions.ts.
  rules?: CondRule[]
  match?: "all" | "any"
}

// Turns a saved graph (content.flow) into canvas nodes + connections with a
// simple left-to-right BFS layered layout, so reopening a branching flow
// shows the same shape it was saved in (not the single-message fallback).
// Graph node types that continue to a single `next` node.
function hasNext(type: string) {
  return type === "message" || type === "tag" || type === "ai" || type === "remove_tag" || type === "set_variable" || isBlockNodeType(type)
}

function deserializeFlow(flow: { startNodeId: string; nodes: Record<string, any> }, trigger: Node): { nodes: Node[]; connections: Connection[] } {
  const graphNodes = flow.nodes || {}
  const canvasNodes: Node[] = [trigger]
  const canvasConnections: Connection[] = []
  const visited = new Set<string>()
  const depthOf: Record<string, number> = {}
  const queue: { id: string; depth: number }[] = flow.startNodeId ? [{ id: flow.startNodeId, depth: 0 }] : []

  while (queue.length > 0) {
    const { id, depth } = queue.shift()!
    if (!id || visited.has(id)) continue
    visited.add(id)
    depthOf[id] = depth

    const gNode = graphNodes[id]
    if (!gNode) continue

    if (hasNext(gNode.type) && gNode.next) queue.push({ id: gNode.next, depth: depth + 1 })
    if (gNode.type === "condition") {
      for (const b of gNode.branches || []) if (b.next) queue.push({ id: b.next, depth: depth + 1 })
      if (gNode.default_next) queue.push({ id: gNode.default_next, depth: depth + 1 })
    }
  }

  const idsByDepth: Record<number, string[]> = {}
  for (const [id, depth] of Object.entries(depthOf)) {
    idsByDepth[depth] = idsByDepth[depth] || []
    idsByDepth[depth].push(id)
  }

  const COL_WIDTH = 280
  const ROW_HEIGHT = 170
  for (const [depthStr, ids] of Object.entries(idsByDepth)) {
    const depth = parseInt(depthStr)
    ids.forEach((id, i) => {
      const gNode = graphNodes[id]
      canvasNodes.push({
        id,
        type: gNode.type === "condition" ? "condition" : hasNext(gNode.type) && gNode.type !== "message" ? "action" : "message",
        x: 360 + depth * COL_WIDTH,
        y: 60 + i * ROW_HEIGHT,
        title: isBlockNodeType(gNode.type) ? BLOCK_NODE_META[gNode.type as "payment_link" | "document"].title : gNode.type === "condition" ? "Condition" : gNode.type === "tag" ? "Assign Tag" : gNode.type === "remove_tag" ? "Remove Tag" : gNode.type === "set_variable" ? "Set Variable" : gNode.type === "ai" ? "AI Reply" : "Message",
        extra: isBlockNodeType(gNode.type) ? BLOCK_NODE_META[gNode.type as "payment_link" | "document"].extra : gNode.type === "tag" ? "SaaS CRM Tag" : gNode.type === "remove_tag" ? "Removes a CRM tag" : gNode.type === "set_variable" ? "Saves a value on the contact" : gNode.type === "ai" ? "AI writes the reply" : undefined,
        actionKind: gNode.type === "tag" || gNode.type === "remove_tag" || gNode.type === "set_variable" || gNode.type === "ai" || isBlockNodeType(gNode.type) ? gNode.type : undefined,
        varValue: gNode.type === "set_variable" ? String(gNode.value ?? "") : undefined,
        waitForReply: gNode.type === "condition" ? gNode.wait_for_reply !== false : undefined,
        content: gNode.type === "payment_link" ? gNode.product_key || "" : gNode.type === "document" ? gNode.doc_key || "" : gNode.type === "message" ? gNode.text || "" : gNode.type === "tag" || gNode.type === "remove_tag" ? gNode.tag || "" : gNode.type === "set_variable" ? gNode.name || "" : gNode.type === "ai" ? gNode.instruction || "" : "",
        delaySeconds: gNode.type === "message" ? gNode.delay_seconds || 0 : undefined,
        quickReplies: gNode.type === "message" ? quickRepliesFromContent(gNode.quick_replies) : undefined,
      })
    })
  }

  if (flow.startNodeId) {
    canvasConnections.push({ id: `c-t-${flow.startNodeId}`, fromId: trigger.id, toId: flow.startNodeId })
  }
  for (const [id, gNode] of Object.entries(graphNodes)) {
    if (hasNext(gNode.type) && gNode.next) {
      canvasConnections.push({ id: `c-${id}-${gNode.next}`, fromId: id, toId: gNode.next })
    }
    if (gNode.type === "condition") {
      ;(gNode.branches || []).forEach((b: any, bi: number) => {
        if (b.next) {
          canvasConnections.push({
            id: `c-${id}-${b.next}-${bi}`,
            fromId: id,
            toId: b.next,
            label: b.keyword,
            rules: sanitizeRules(b.rules),
            match: b.match === "any" ? "any" : "all",
          })
        }
      })
      if (gNode.default_next) {
        canvasConnections.push({ id: `c-${id}-${gNode.default_next}-default`, fromId: id, toId: gNode.default_next })
      }
    }
  }

  return { nodes: canvasNodes, connections: canvasConnections }
}

// "Assign Tag" action nodes are real graph nodes (they tag the contact at runtime).
// Other action nodes (e.g. Follower Check) are still handled elsewhere / folded through.
function isAiNode(n: Node) {
  return n.type === "action" && (n.actionKind === "ai" || (!n.actionKind && n.title === "AI Reply"))
}
function isTagNode(n: Node) {
  return n.type === "action" && (n.actionKind === "tag" || (!n.actionKind && n.title === "Assign Tag"))
}
function isRemoveTagNode(n: Node) {
  return n.type === "action" && n.actionKind === "remove_tag"
}
function isSetVariableNode(n: Node) {
  return n.type === "action" && n.actionKind === "set_variable"
}
// Payment link / Document nodes: content holds the product key / document key (chosen from the owner's own list).
function isBlockNode(n: Node) {
  return n.type === "action" && (n.actionKind === "payment_link" || n.actionKind === "document")
}

// Turns canvas nodes + connections into the graph shape the webhook
// interpreter understands. Delay and Action nodes aren't stored as graph
// nodes themselves — a chain like message -> delay -> message folds the
// delay's seconds into the first message's delay_seconds, and Action nodes
// (tagging isn't wired up server-side yet) are skipped through silently.
function buildGraph(nodes: Node[], connections: Connection[], triggerId: string, timezone?: string): { startNodeId: string | null; nodes: Record<string, any>; timezone?: string } {
  const nodeById = new Map(nodes.map((n) => [n.id, n]))

  function resolveNext(fromId: string, visited: Set<string> = new Set()): { nextId: string | null; delay: number } {
    if (visited.has(fromId)) return { nextId: null, delay: 0 } // cycle guard
    visited.add(fromId)
    const outgoing = connections.filter((c) => c.fromId === fromId)
    if (outgoing.length === 0) return { nextId: null, delay: 0 }
    const target = nodeById.get(outgoing[0].toId)
    if (!target) return { nextId: null, delay: 0 }
    if (target.type === "delay") {
      const d = parseInt(target.content) || 0
      const deeper = resolveNext(target.id, visited)
      return { nextId: deeper.nextId, delay: d + deeper.delay }
    }
    if (target.type === "action" && !isTagNode(target) && !isAiNode(target) && !isRemoveTagNode(target) && !isSetVariableNode(target) && !isBlockNode(target)) {
      return resolveNext(target.id, visited)
    }
    return { nextId: target.id, delay: 0 }
  }

  const graphNodes: Record<string, any> = {}
  for (const node of nodes) {
    if (node.type === "message") {
      const { nextId, delay } = resolveNext(node.id)
      graphNodes[node.id] = {
        type: "message",
        text: node.content,
        delay_seconds: node.delaySeconds || delay || 0,
        ...(quickRepliesToContent(node.quickReplies ?? [], false).length > 0
          ? { quick_replies: quickRepliesToContent(node.quickReplies ?? [], false) }
          : {}),
        next: nextId,
      }
    } else if (node.type === "action" && isBlockNode(node)) {
      const { nextId } = resolveNext(node.id)
      graphNodes[node.id] = node.actionKind === "payment_link" ? { type: "payment_link", product_key: node.content, next: nextId } : { type: "document", doc_key: node.content, next: nextId }
    } else if (node.type === "action" && isAiNode(node)) {
      const { nextId } = resolveNext(node.id)
      graphNodes[node.id] = { type: "ai", instruction: node.content, next: nextId }
    } else if (node.type === "action" && isTagNode(node)) {
      const { nextId } = resolveNext(node.id)
      graphNodes[node.id] = { type: "tag", tag: node.content, next: nextId }
    } else if (node.type === "action" && isRemoveTagNode(node)) {
      const { nextId } = resolveNext(node.id)
      graphNodes[node.id] = { type: "remove_tag", tag: node.content, next: nextId }
    } else if (node.type === "action" && isSetVariableNode(node)) {
      const { nextId } = resolveNext(node.id)
      graphNodes[node.id] = { type: "set_variable", name: node.content, value: node.varValue ?? "", next: nextId }
    } else if (node.type === "condition") {
      const outgoing = connections.filter((c) => c.fromId === node.id)
      const branches: { keyword?: string; rules?: CondRule[]; match?: "all" | "any"; next: string }[] = []
      let default_next: string | null = null
      for (const c of outgoing) {
        const keyword = c.label && c.label.trim() ? c.label.trim() : ""
        const rules = sanitizeRules(c.rules)
        if (keyword || rules.length > 0) {
          // A keyword-only branch is saved exactly as before; rules are added only when there are some.
          branches.push({
            ...(keyword ? { keyword } : {}),
            ...(rules.length > 0 ? { rules, match: c.match === "any" ? "any" : "all" } : {}),
            next: c.toId,
          })
        } else {
          default_next = c.toId
        }
      }
      graphNodes[node.id] = {
        type: "condition",
        branches,
        default_next,
        // Only written when the node decides immediately; flows saved before this feature (and new waiting nodes) omit it.
        ...(node.waitForReply === false ? { wait_for_reply: false } : {}),
      }
    }
  }

  const { nextId: startNodeId } = resolveNext(triggerId)
  // The time zone is only written when it differs from the default, so existing flows save byte-for-byte as before.
  return { startNodeId, nodes: graphNodes, ...(timezone && timezone !== DEFAULT_TIMEZONE ? { timezone } : {}) }
}

export default function FlowBuilderPage() {
  return (
    <Suspense fallback={
      <div className="h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 text-primary animate-spin" />
      </div>
    }>
      <FlowBuilderContent />
    </Suspense>
  )
}

function FlowBuilderContent() {
  const { userId, username: sessionUsername, isLoading: isSessionLoading } = useInstagramSession()
  const searchParams = useSearchParams()
  const router = useRouter()
  const flowId = searchParams.get("id")

  // Demo fallback nodes
  const [nodes, setNodes] = useState<Node[]>([
    {
      id: "1",
      type: "trigger",
      x: 80,
      y: 180,
      title: "Keyword Trigger",
      content: "start",
      extra: "Trigger keyword"
    },
    {
      id: "2",
      type: "message",
      x: 420,
      y: 80,
      title: "Welcome DM",
      content: `Hey machan! Welcome to ${BRAND_NAME}! Smart automations are now active on your profile.`,
      extra: "Auto-reply text"
    },
    {
      id: "3",
      type: "delay",
      x: 420,
      y: 280,
      title: "Smart Delay",
      content: "5",
      extra: "seconds"
    },
    {
      id: "4",
      type: "action",
      x: 760,
      y: 280,
      title: "Add Lead Tag",
      content: "Potential Client",
      extra: "SaaS CRM Tag"
    }
  ])

  // Demo fallback connections
  const [connections, setConnections] = useState<Connection[]>([
    { id: "c1", fromId: "1", toId: "2" },
    { id: "c2", fromId: "1", toId: "3" },
    { id: "c3", fromId: "3", toId: "4" }
  ])

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>("1")
  const [draggedNodeId, setDraggedNodeId] = useState<string | null>(null)
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 })
  const [isSaved, setIsSaved] = useState(false)
  const [showTester, setShowTester] = useState(false)
  const [isLoadingFlow, setIsLoadingFlow] = useState(false)
  const [automationName, setAutomationName] = useState<string>("Demo Automation Flow")
  const [specificMediaId, setSpecificMediaId] = useState<string | null>(null)
  const [triggerSource, setTriggerSource] = useState<'comment' | 'dm' | 'story'>('dm')
  // Time zone used by "time of day" rules (saved on the flow; default Asia/Kolkata).
  const [flowTimezone, setFlowTimezone] = useState<string>(DEFAULT_TIMEZONE)
  // The rule's original response_content, kept so saving can preserve fields
  // this canvas doesn't understand (e.g. sequence "steps" or lead-qual
  // "questions") instead of silently discarding them.
  const [originalContent, setOriginalContent] = useState<any>(null)
  // Manual connect mode: click a source node, then a target node, to link them.
  const [linkMode, setLinkMode] = useState(false)
  const [linkFromId, setLinkFromId] = useState<string | null>(null)

  const canvasRef = useRef<HTMLDivElement>(null)
  const [isVisible, setIsVisible] = useState(false)

  useEffect(() => {
    if (!isSessionLoading && !isLoadingFlow) {
      const timer = setTimeout(() => setIsVisible(true), 100)
      return () => clearTimeout(timer)
    }
  }, [isSessionLoading, isLoadingFlow])

  // Find selected node
  const selectedNode = nodes.find(n => n.id === selectedNodeId)
  const outgoingFromSelected = selectedNodeId ? connections.filter(c => c.fromId === selectedNodeId) : []

  // Fetch automation if flowId is set in URL query parameters
  useEffect(() => {
    if (!userId || !flowId) return

    const loadAutomation = async () => {
      try {
        setIsLoadingFlow(true)
        const res = await fetch(`/api/automations?userId=${userId}`)
        const data = await res.json()
        if (res.ok && Array.isArray(data)) {
          const rule = data.find((r: any) => r.id === flowId)
          if (rule) {
            setAutomationName(rule.name)
            setSpecificMediaId(rule.specific_media_id)
            setTriggerSource(rule.trigger_source)
            setOriginalContent(rule.response_content || null)

            // Map database rule into nodes
            const triggerNode: Node = {
              id: "trigger-node",
              type: "trigger",
              x: 80,
              y: 180,
              title: rule.trigger_source === "comment" ? "Comment Trigger" : rule.trigger_source === "story" ? "Story Trigger" : "DM Keyword Trigger",
              content: rule.trigger_value || "start",
              extra: rule.trigger_type || "keyword"
            }

            const content = rule.response_content || {}

            if (content.flow?.nodes && content.flow?.startNodeId) {
              // Branching flow — reconstruct the full graph with auto-layout.
              setFlowTimezone(typeof content.flow.timezone === "string" && content.flow.timezone ? content.flow.timezone : DEFAULT_TIMEZONE)
              const { nodes: loadedNodes, connections: loadedConnections } = deserializeFlow(content.flow, triggerNode)
              setNodes(loadedNodes)
              setConnections(loadedConnections)
              setSelectedNodeId("trigger-node")
              toast.success("Flow loaded successfully!")
              return
            }

            const isFollowGate = content.check_follow
            const delaySec = content.delay_seconds
            const responseMsg = content.message || content.card?.title || `Welcome to ${BRAND_NAME}!`

            const messageNode: Node = {
              id: "message-node",
              type: "message",
              x: (isFollowGate || delaySec) ? 640 : 360,
              y: 180,
              title: rule.name || "Auto-Reply Message",
              content: responseMsg,
              extra: content.card ? "Rich Card Reply" : "Simple Text Reply"
            }

            const newNodesList = [triggerNode, messageNode]
            const newConnectionsList: Connection[] = []

            if (isFollowGate && delaySec) {
              const followNode: Node = {
                id: "follow-check-node",
                type: "action",
                x: 360,
                y: 280,
                title: "Follower Check",
                content: "Followers Only Gate",
                extra: "Gate check active"
              }
              const delayNode: Node = {
                id: "delay-node",
                type: "delay",
                x: 360,
                y: 80,
                title: "Wait Delay",
                content: String(delaySec),
                extra: "seconds"
              }
              newNodesList.push(followNode, delayNode)
              newConnectionsList.push(
                { id: "c-t-f", fromId: "trigger-node", toId: "follow-check-node" },
                { id: "c-f-d", fromId: "follow-check-node", toId: "delay-node" },
                { id: "c-d-m", fromId: "delay-node", toId: "message-node" }
              )
            } else if (isFollowGate) {
              const followNode: Node = {
                id: "follow-check-node",
                type: "action",
                x: 360,
                y: 200,
                title: "Follower Check",
                content: "Followers Only Gate",
                extra: "Gate check active"
              }
              newNodesList.push(followNode)
              newConnectionsList.push(
                { id: "c-t-f", fromId: "trigger-node", toId: "follow-check-node" },
                { id: "c-f-m", fromId: "follow-check-node", toId: "message-node" }
              )
            } else if (delaySec) {
              const delayNode: Node = {
                id: "delay-node",
                type: "delay",
                x: 360,
                y: 200,
                title: "Wait Delay",
                content: String(delaySec),
                extra: "seconds"
              }
              newNodesList.push(delayNode)
              newConnectionsList.push(
                { id: "c-t-d", fromId: "trigger-node", toId: "delay-node" },
                { id: "c-d-m", fromId: "delay-node", toId: "message-node" }
              )
            } else {
              newConnectionsList.push(
                { id: "c-t-m", fromId: "trigger-node", toId: "message-node" }
              )
            }

            setNodes(newNodesList)
            setConnections(newConnectionsList)
            setSelectedNodeId("trigger-node")
            toast.success("Automation loaded successfully!")
          }
        }
      } catch (err) {
        console.error("Failed to load flow:", err)
        toast.error("Failed to load automation flow.")
      } finally {
        setIsLoadingFlow(false)
      }
    }

    loadAutomation()
  }, [userId, flowId])

  // Handle Drag Start
  const handleDragStart = (e: React.MouseEvent, id: string) => {
    e.stopPropagation()
    if (linkMode) return // dragging is disabled while linking nodes
    const node = nodes.find(n => n.id === id)
    if (!node) return
    setDraggedNodeId(id)
    setSelectedNodeId(id)
    setDragOffset({
      x: e.clientX - node.x,
      y: e.clientY - node.y
    })
  }

  // Handle Drag Move
  const handleMouseMove = (e: React.MouseEvent) => {
    if (!draggedNodeId) return
    e.preventDefault()

    setNodes(prevNodes =>
      prevNodes.map(node => {
        if (node.id === draggedNodeId) {
          // Clamp coordinates to keep inside canvas boundaries
          const newX = Math.max(20, Math.min(e.clientX - dragOffset.x, 1200))
          const newY = Math.max(20, Math.min(e.clientY - dragOffset.y, 650))
          return { ...node, x: newX, y: newY }
        }
        return node
      })
    )
  }

  // Handle Drag End
  const handleMouseUp = () => {
    setDraggedNodeId(null)
  }

  // Click on a node: either select it, or (in link mode) use it as the
  // source/target of a new manual connection.
  const handleNodeClick = (id: string) => {
    if (!linkMode) {
      setSelectedNodeId(id)
      return
    }
    if (!linkFromId) {
      setLinkFromId(id)
      return
    }
    if (linkFromId === id) {
      setLinkFromId(null) // clicked the same node twice — cancel
      return
    }
    setConnections(prev => [...prev, { id: `c_${Date.now()}`, fromId: linkFromId, toId: id }])
    setLinkFromId(null)
    setLinkMode(false)
    toast.success("Connected!")
  }

  // Add new Node
  const addNewNode = (kind: "message" | "delay" | "action" | "condition" | "ai" | "remove_tag" | "set_variable" | "payment_link" | "document") => {
    const type = kind === "ai" || kind === "remove_tag" || kind === "set_variable" || kind === "payment_link" || kind === "document" ? "action" : kind
    const id = `n_${Date.now()}`
    let title = ""
    let content = ""
    let extra = ""

    if (type === "message") {
      title = "New Reply"
      content = "Type your Instagram response message here..."
      extra = "Auto-reply text"
    } else if (type === "delay") {
      title = "Wait Delay"
      content = "10"
      extra = "seconds"
    } else if (type === "condition") {
      title = "Condition"
      content = ""
      extra = "Branches on the reply"
    } else if (kind === "ai") {
      title = "AI Reply"
      content = "Answer the follower's question about our services in a friendly way."
      extra = "AI writes the reply"
    } else if (kind === "remove_tag") {
      title = "Remove Tag"
      content = "Warm Lead"
      extra = "Removes a CRM tag"
    } else if (kind === "set_variable") {
      title = "Set Variable"
      content = "plan"
      extra = "Saves a value on the contact"
    } else if (kind === "payment_link" || kind === "document") {
      title = BLOCK_NODE_META[kind].title
      content = ""
      extra = BLOCK_NODE_META[kind].extra
    } else {
      title = "Assign Tag"
      content = "Warm Lead"
      extra = "SaaS CRM Tag"
    }

    const newNode: Node = {
      id,
      type,
      x: 300 + Math.random() * 80,
      y: 200 + Math.random() * 80,
      title,
      content,
      extra,
      delaySeconds: type === "message" ? 0 : undefined,
      actionKind: kind === "ai" ? "ai" : kind === "remove_tag" ? "remove_tag" : kind === "set_variable" ? "set_variable" : kind === "payment_link" || kind === "document" ? kind : type === "action" ? "tag" : undefined,
      varValue: kind === "set_variable" ? "{{last_reply}}" : undefined,
      waitForReply: type === "condition" ? true : undefined,
    }

    setNodes([...nodes, newNode])
    setSelectedNodeId(id)

    // Try to auto-connect from selected node if exists
    if (selectedNodeId) {
      setConnections(prev => [...prev, {
        id: `c_${Date.now()}`,
        fromId: selectedNodeId,
        toId: id
      }])
    }
  }

  // Delete selected node
  const deleteSelectedNode = () => {
    if (!selectedNodeId) return
    setNodes(prev => prev.filter(n => n.id !== selectedNodeId))
    setConnections(prev => prev.filter(c => c.fromId !== selectedNodeId && c.toId !== selectedNodeId))
    setSelectedNodeId(null)
  }

  // Update selected node values from right sidebar
  const updateSelectedNode = (field: "title" | "content" | "extra" | "delaySeconds" | "varValue" | "waitForReply", value: string | number | boolean) => {
    if (!selectedNodeId) return
    setNodes(prev => prev.map(node => {
      if (node.id === selectedNodeId) {
        return { ...node, [field]: value }
      }
      return node
    }))
  }

  const setSelectedQuickReplies = (chips: QuickReplyDraft[]) => {
    if (!selectedNodeId) return
    setNodes(prev => prev.map(node => (node.id === selectedNodeId ? { ...node, quickReplies: chips } : node)))
  }

  const updateConnectionLabel = (connId: string, label: string) => {
    setConnections(prev => prev.map(c => c.id === connId ? { ...c, label } : c))
  }

  const updateConnectionRules = (connId: string, next: { rules: CondRule[]; match: "all" | "any" }) => {
    setConnections(prev => prev.map(c => c.id === connId ? { ...c, rules: next.rules, match: next.match } : c))
  }

  // Quick reply chips defined on any message node, offered to the "tapped quick reply" condition rule.
  const flowChips = nodes.flatMap(n => (n.type === "message" ? (n.quickReplies ?? []) : []))
    .filter(q => q.title.trim())
    .map(q => ({ title: q.title.trim(), payload: q.payload }))

  const deleteConnection = (connId: string) => {
    setConnections(prev => prev.filter(c => c.id !== connId))
  }

  // Save changes to database API or locally
  const handleSave = async () => {
    if (isLoadingFlow) return

    // If editing a real database automation
    if (flowId && userId) {
      // Sequence ("steps") and Lead Qualification ("questions") automations
      // store data this canvas can't show — block saving instead of
      // silently discarding it.
      if (Array.isArray(originalContent?.steps) && originalContent.steps.length > 0) {
        toast.error("Can't edit here", {
          description: "This is a Message Sequence automation — its messages aren't editable in the visual builder yet. Delete and recreate it to change them.",
        })
        return
      }
      if (Array.isArray(originalContent?.questions) && originalContent.questions.length > 0) {
        toast.error("Can't edit here", {
          description: "This is a Lead Qualification automation — its questions aren't editable in the visual builder yet. Delete and recreate it to change them.",
        })
        return
      }

      try {
        setIsSaved(true)
        const triggerNode = nodes.find(n => n.type === "trigger")
        if (!triggerNode) {
          toast.error("Flow invalid", { description: "Your flow must have a Trigger node." })
          setIsSaved(false)
          return
        }

        const graph = buildGraph(nodes, connections, triggerNode.id, flowTimezone)
        if (!graph.startNodeId) {
          toast.error("Flow invalid", { description: "Connect your trigger to at least one message." })
          setIsSaved(false)
          return
        }

        // "From an ad" trigger (lib/ads/referral.ts): DM only, ad ids or all ads.
        const triggerType = KEPT_TRIGGER_TYPES.has(String(triggerNode.extra)) ? String(triggerNode.extra) : "keyword"
        if (triggerType === "ad" && (triggerSource !== "dm" || !isValidAdFilter(triggerNode.content))) {
          toast.error("Check the ad trigger", { description: "Ad triggers work for DM flows. Use numeric ad IDs separated by commas, or leave it empty for all ads." })
          setIsSaved(false)
          return
        }

        const isFollowGateActive = nodes.some(n => n.type === "action" && n.title === "Follower Check" && connections.some(c => c.toId === n.id || c.fromId === n.id))

        const res = await fetch("/api/automations", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: flowId,
            name: automationName,
            trigger_source: triggerSource,
            // Sent explicitly so saving here no longer turns a link, ad or reply-all rule into a keyword rule.
            trigger_type: triggerType,
            trigger_value: triggerType === "ad" ? normalizeAdFilter(triggerNode.content) : triggerNode.content,
            content: {
              // Keep settings this canvas does not edit (public reply, once per person, comment scope...).
              ...(originalContent || {}),
              flow: { startNodeId: graph.startNodeId, nodes: graph.nodes, ...(graph.timezone ? { timezone: graph.timezone } : {}) },
              check_follow: isFollowGateActive,
            },
            specific_media_id: specificMediaId
          })
        })

        if (res.ok) {
          toast.success("Changes saved successfully!", { description: "Your live Instagram automation was updated." })
          setTimeout(() => router.push("/dashboard/automations"), 1200)
        } else {
          toast.error("Failed to save changes", { description: "Please check your database connectivity." })
        }
      } catch (err) {
        console.error("Save error:", err)
        toast.error("Network Error", { description: "Unable to reach server API." })
      } finally {
        setTimeout(() => setIsSaved(false), 2000)
      }
    } else {
      // Prototype visual local save feedback
      setIsSaved(true)
      toast.success("Prototype Flow saved locally!", { description: "Visual map changes stored in browser view state." })
      setTimeout(() => setIsSaved(false), 2000)
    }
  }

  if (isSessionLoading || isLoadingFlow) {
    return (
      <div className="h-screen flex flex-col items-center justify-center bg-background gap-3">
        <Loader2 className="w-8 h-8 text-primary animate-spin" />
        <span className="text-xs text-muted-foreground font-semibold uppercase tracking-widest">Loading Automation Canvas...</span>
      </div>
    )
  }

  return (
    <div className="p-4 md:p-8 space-y-6 text-foreground min-h-[90vh] flex flex-col justify-between font-sans relative z-10 animate-in fade-in duration-500">


      {/* Top Header Utilities */}
      <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 shrink-0 transition-all duration-700 ${isVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'}`}>
        <div>
          <div className="flex items-center gap-2">
            {flowId && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => router.push("/dashboard/automations")}
                className="h-8 w-8 hover:bg-secondary rounded-xl text-muted-foreground mr-1"
                title="Back to Automations"
              >
                <ArrowLeft className="w-4 h-4" />
              </Button>
            )}
            <h1 className="text-3xl font-bold tracking-tight">
              {flowId ? `Edit: ${automationName}` : "Visual Flow Builder"}
            </h1>
          </div>
          <p className="text-muted-foreground mt-1">
            {flowId ? `Updating live rule: ${automationName} (${triggerSource} channel)` : "Design and map your Instagram DM conversational flows visually."}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {flowId && <VersionHistory automationId={flowId} />}
          <Button variant="outline" onClick={() => setShowTester((v) => !v)} className="rounded-xl font-bold">
            {showTester ? "Hide test" : "Test flow"}
          </Button>
          <Button
            onClick={handleSave}
            disabled={isSaved}
            className="bg-primary hover:bg-primary/95 text-primary-foreground font-bold rounded-xl px-4 py-2 flex items-center gap-2 cursor-pointer shadow-md shadow-primary/10 transition-all"
          >
            <Save className="w-4 h-4" /> {isSaved ? "Flow Saved!" : "Save Changes"}
          </Button>
        </div>
      </div>

      {showTester && (
        <FlowTester
          account={sessionUsername || undefined}
          graph={(() => {
            const t = nodes.find((n) => n.type === "trigger")
            if (!t) return null
            const g = buildGraph(nodes, connections, t.id, flowTimezone)
            return g.startNodeId ? { startNodeId: g.startNodeId, nodes: g.nodes, ...(g.timezone ? { timezone: g.timezone } : {}) } : null
          })()}
        />
      )}

      {/* Builder Layout Workspace */}
      <div className={`flex-1 grid grid-cols-1 lg:grid-cols-4 gap-6 items-stretch relative min-h-[580px] transition-all duration-700 delay-150 ${isVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-6'}`}>

        {/* Left Side Visual Drag & Drop Canvas */}
        <div
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          className="lg:col-span-3 border border-border bg-card/40  rounded-3xl relative overflow-hidden select-none min-h-[500px] shadow-sm flex flex-col justify-between"
        >
          {/* Grid Background Overlay */}
          <div className="absolute inset-0 bg-[size:24px_24px] bg-[url('data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%27http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%27%20width%3D%2724%27%20height%3D%2724%27%3E%3Ccircle%20cx%3D%271.5%27%20cy%3D%271.5%27%20r%3D%271.2%27%20fill%3D%27%23809296%27%20fill-opacity%3D%27.35%27%2F%3E%3C%2Fsvg%3E')] pointer-events-none" />

          {/* Floating Canvas Dock / Toolbar */}
          <div className="absolute top-4 left-4 right-4 z-30 flex items-center justify-between bg-card/85  px-4 py-3 rounded-2xl border border-border/80 shadow-md shadow-black/5 flex-wrap gap-3">
            <span className="text-xs font-extrabold text-foreground flex items-center gap-2 bg-brand-soft border border-primary/20 px-3 py-1 rounded-full shadow-sm">
              <Compass className="w-4 h-4 text-brand" />
              <span className="text-brand">Flow Dock</span>
            </span>
            <div className="flex items-center gap-2.5 flex-wrap">
              <Button
                onClick={() => addNewNode("message")}
                size="sm"
                variant="outline"
                className="h-9 rounded-xl text-xs font-bold hover:bg-brand/90 hover:text-brand-foreground hover:border-brand border-brand/25 text-brand transition-all duration-300 cursor-pointer flex items-center gap-1.5 bg-brand/5 shadow-sm shadow-black/5 hover:shadow-black/5"
              >
                <Plus className="w-3.5 h-3.5" /> Message
              </Button>
              <Button
                onClick={() => addNewNode("condition")}
                size="sm"
                variant="outline"
                className="h-9 rounded-xl text-xs font-bold hover:bg-destructive hover:text-destructive-foreground hover:border-destructive border-destructive/25 text-destructive transition-all duration-300 cursor-pointer flex items-center gap-1.5 bg-destructive/5 shadow-sm shadow-black/5 hover:shadow-black/5"
              >
                <Plus className="w-3.5 h-3.5" /> Condition
              </Button>
              <Button
                onClick={() => addNewNode("delay")}
                size="sm"
                variant="outline"
                className="h-9 rounded-xl text-xs font-bold hover:bg-primary/90 hover:text-primary-foreground hover:border-primary/40 border-primary/25 text-warn transition-all duration-300 cursor-pointer flex items-center gap-1.5 bg-primary/5 shadow-sm shadow-black/5 hover:shadow-black/5"
              >
                <Plus className="w-3.5 h-3.5" /> Delay
              </Button>
              <Button
                onClick={() => addNewNode("action")}
                size="sm"
                variant="outline"
                className="h-9 rounded-xl text-xs font-bold hover:bg-primary/90 hover:text-primary-foreground hover:border-brand border-brand/25 text-brand transition-all duration-300 cursor-pointer flex items-center gap-1.5 bg-brand/5 shadow-sm shadow-black/5 hover:shadow-black/5"
              >
                <Plus className="w-3.5 h-3.5" /> Action
              </Button>
              <Button
                onClick={() => addNewNode("ai")}
                size="sm"
                variant="outline"
                className="h-9 rounded-xl text-xs font-bold hover:bg-primary/90 hover:text-primary-foreground hover:border-brand border-brand/25 text-brand transition-all duration-300 cursor-pointer flex items-center gap-1.5 bg-brand/5"
              >
                <Plus className="w-3.5 h-3.5" /> AI Reply
              </Button>
              <Button
                onClick={() => addNewNode("set_variable")}
                size="sm"
                variant="outline"
                className="h-9 rounded-xl text-xs font-bold hover:bg-primary/90 hover:text-primary-foreground hover:border-brand border-brand/25 text-brand transition-all duration-300 cursor-pointer flex items-center gap-1.5 bg-brand/5"
              >
                <Plus className="w-3.5 h-3.5" /> Set variable
              </Button>
              <Button
                onClick={() => addNewNode("remove_tag")}
                size="sm"
                variant="outline"
                className="h-9 rounded-xl text-xs font-bold hover:bg-primary/90 hover:text-primary-foreground hover:border-brand border-brand/25 text-brand transition-all duration-300 cursor-pointer flex items-center gap-1.5 bg-brand/5"
              >
                <Plus className="w-3.5 h-3.5" /> Remove tag
              </Button>
              {(["payment_link", "document"] as const).map((k) => (
                <Button
                  key={k}
                  onClick={() => addNewNode(k)}
                  size="sm"
                  variant="outline"
                  className="h-9 rounded-xl text-xs font-bold hover:bg-primary/90 hover:text-primary-foreground hover:border-brand border-brand/25 text-brand transition-all duration-300 cursor-pointer flex items-center gap-1.5 bg-brand/5"
                >
                  <Plus className="w-3.5 h-3.5" /> {BLOCK_NODE_META[k].button}
                </Button>
              ))}
              <Button
                onClick={() => { setLinkMode(!linkMode); setLinkFromId(null) }}
                size="sm"
                variant={linkMode ? "default" : "outline"}
                className={`h-9 rounded-xl text-xs font-bold transition-all duration-300 cursor-pointer flex items-center gap-1.5 ${
                  linkMode
                    ? "bg-brand hover:bg-brand/90 text-brand-foreground border-brand"
                    : "hover:bg-brand/90 hover:text-brand-foreground hover:border-brand border-brand/25 text-brand bg-brand/5"
                }`}
              >
                <Link2 className="w-3.5 h-3.5" /> {linkMode ? (linkFromId ? "Click target node..." : "Click source node...") : "Connect"}
              </Button>
            </div>
          </div>

          {/* SVG Connections Overlay */}
          <svg className="absolute inset-0 w-full h-full pointer-events-none z-10">
            {connections.map(c => {
              const fromNode = nodes.find(n => n.id === c.fromId)
              const toNode = nodes.find(n => n.id === c.toId)
              if (!fromNode || !toNode) return null

              // Calculate ports (fromNode right edge center, toNode left edge center)
              const startX = fromNode.x + 200 // node width is 200
              const startY = fromNode.y + 40  // node header height center
              const endX = toNode.x
              const endY = toNode.y + 40

              // Draw bezier curves
              const controlOffset = Math.abs(endX - startX) * 0.4
              const pathD = `M ${startX} ${startY} C ${startX + controlOffset} ${startY}, ${endX - controlOffset} ${endY}, ${endX} ${endY}`
              const midX = (startX + endX) / 2
              const midY = (startY + endY) / 2

              return (
                <g key={c.id}>
                  <path
                    d={pathD}
                    fill="none"
                    stroke="var(--border)"
                    strokeWidth={4}
                    opacity={0.3}
                  />
                  <path
                    d={pathD}
                    fill="none"
                    stroke={fromNode.type === "condition" ? "var(--primary)" : "var(--brand)"}
                    strokeWidth={2.5}
                    className="transition-all"
                  />
                  {fromNode.type === "condition" && (
                    <>
                      <rect x={midX - 26} y={midY - 10} width={52} height={20} rx={6} fill="var(--card)" stroke="var(--primary)" strokeWidth={1} />
                      <text x={midX} y={midY + 4} textAnchor="middle" fontSize="9" fontWeight={800} fill="var(--primary)">
                        {c.label?.trim() ? c.label.trim().slice(0, 8) : (c.rules?.length ?? 0) > 0 ? `${c.rules!.length} rule${c.rules!.length > 1 ? "s" : ""}` : "else"}
                      </text>
                    </>
                  )}
                  {/* Floating pulse circle along path */}
                  <circle r={3.5} fill="var(--brand)">
                    <animateMotion
                      dur="3.5s"
                      repeatCount="indefinite"
                      path={pathD}
                    />
                  </circle>
                </g>
              )
            })}
          </svg>

          {/* Render Draggable Nodes */}
          <div className="absolute inset-0 z-20 overflow-hidden">
            {nodes.map(node => {
              const isSelected = selectedNodeId === node.id
              const isLinkSource = linkMode && linkFromId === node.id
              let typeStyles = ""
              let iconElement = null

              if (node.type === "trigger") {
                typeStyles = "border-brand/30 shadow-black/5 bg-brand/5"
                iconElement = <Zap className="w-3.5 h-3.5 text-brand" />
              } else if (node.type === "message") {
                typeStyles = "border-brand/30 shadow-black/5 bg-brand/5"
                iconElement = <MessageSquare className="w-3.5 h-3.5 text-brand" />
              } else if (node.type === "delay") {
                typeStyles = "border-primary/30 shadow-black/5 bg-primary/5"
                iconElement = <Clock className="w-3.5 h-3.5 text-warn" />
              } else if (node.type === "condition") {
                typeStyles = "border-destructive/30 shadow-black/5 bg-destructive/5"
                iconElement = <GitBranch className="w-3.5 h-3.5 text-destructive" />
              } else if (node.type === "action") {
                typeStyles = "border-brand/30 shadow-black/5 bg-brand/5"
                iconElement = <Sliders className="w-3.5 h-3.5 text-brand" />
              }

              return (
                <div
                  key={node.id}
                  style={{ left: node.x, top: node.y }}
                  onClick={(e) => { e.stopPropagation(); handleNodeClick(node.id) }}
                  className={`absolute w-[200px] bg-card rounded-2xl border ${
                    isLinkSource ? 'border-brand ring-2 ring-brand/40' : isSelected ? 'border-primary shadow-lg ring-1 ring-primary/20' : 'border-border'
                  } shadow-sm transition-shadow duration-200 cursor-pointer overflow-hidden ${typeStyles}`}
                >
                  {/* Node Header (Drag Target) */}
                  <div
                    onMouseDown={(e) => handleDragStart(e, node.id)}
                    className={`px-3.5 py-2.5 border-b border-border/80 flex items-center justify-between select-none bg-secondary/30 ${linkMode ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'}`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      {iconElement}
                      <span className="text-[10px] font-black tracking-tight text-foreground truncate uppercase">{node.title}</span>
                    </div>
                  </div>

                  {/* Node Content */}
                  <div className="p-3">
                    {node.type === "condition" ? (
                      <p className="text-[11px] text-muted-foreground leading-normal italic">
                        {node.waitForReply === false
                          ? "Checks right away — connect it to each possible next step."
                          : "Branches on the reply — connect it to each possible message."}
                      </p>
                    ) : (
                      <p className="text-[11px] text-muted-foreground leading-normal line-clamp-3 font-medium italic">
                        "{node.content}"
                      </p>
                    )}
                    {node.type === "action" && isSetVariableNode(node) && (
                      <span className="text-[9px] text-muted-foreground font-bold block mt-1 truncate">= {node.varValue || "(empty)"}</span>
                    )}
                    {node.type === "message" && !!node.delaySeconds && (
                      <span className="text-[9px] text-warn font-bold uppercase tracking-wider block mt-2 text-right">
                        wait {node.delaySeconds}s first
                      </span>
                    )}
                    {node.extra && node.type !== "message" && (
                      <span className="text-[9px] text-muted-foreground/60 font-bold uppercase tracking-wider block mt-2 text-right">
                        {node.extra}
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          {/* Active Automation Detail Tag (Bottom-Left) */}
          <div className="absolute bottom-4 left-4 z-30 bg-card/85 backdrop-blur-md px-3.5 py-1.5 rounded-xl border border-border/80 text-[10px] font-black uppercase tracking-wider text-muted-foreground/80 shadow-sm flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />
            <span>Flow: {automationName} • {triggerSource.toUpperCase()} Channel</span>
          </div>
        </div>

        {/* Right Side Glassmorphic Configurer Panel */}
        <Card className="lg:col-span-1 p-5 bg-card/60 border-border shadow-sm flex flex-col justify-between overflow-y-auto">
          <div className="space-y-6">
            <h3 className="font-extrabold text-foreground text-sm tracking-tight border-b border-border/50 pb-2.5 flex items-center gap-2">
              <Sliders className="w-4 h-4 text-primary" /> Node Properties
            </h3>

            {selectedNode ? (
              <div className="space-y-4">
                {/* Node Title input */}
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-muted-foreground uppercase tracking-widest block">Node Label</label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-muted-foreground">
                      <Sliders className="w-3.5 h-3.5" />
                    </span>
                    <input
                      type="text"
                      value={selectedNode.title}
                      onChange={(e) => updateSelectedNode("title", e.target.value)}
                      className="w-full h-10 pl-9 pr-3 rounded-xl border border-border bg-background text-xs font-semibold outline-none focus:border-primary/60 transition-colors"
                    />
                  </div>
                </div>

                {/* Trigger list for DM flows: keyword or "From an ad" (Click-to-Instagram-Direct, lib/ads/referral.ts) */}
                {selectedNode.type === "trigger" && triggerSource === "dm" && (selectedNode.extra === "keyword" || selectedNode.extra === "ad" || !selectedNode.extra) && (
                  <div className="space-y-1.5">
                    <label htmlFor="flow-trigger-type" className="text-[10px] font-black text-muted-foreground uppercase tracking-widest block">Starts when</label>
                    <select
                      id="flow-trigger-type"
                      value={selectedNode.extra === "ad" ? "ad" : "keyword"}
                      onChange={(e) => {
                        const v = e.target.value
                        updateSelectedNode("extra", v)
                        updateSelectedNode("title", v === "ad" ? "DM From an Ad" : "DM Keyword Trigger")
                        if (v === "ad" && !isValidAdFilter(selectedNode.content)) updateSelectedNode("content", "")
                      }}
                      className="w-full h-10 px-3 rounded-xl border border-border bg-background text-xs font-semibold outline-none focus:border-primary/60"
                    >
                      <option value="keyword">Someone DMs a keyword</option>
                      <option value="ad">Someone messages from an ad</option>
                    </select>
                  </div>
                )}

                {/* Product / PDF picker — Payment link and Document nodes only */}
                {isBlockNode(selectedNode) && (
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-black text-muted-foreground uppercase tracking-widest block">{BLOCK_NODE_META[selectedNode.actionKind as "payment_link" | "document"].pickLabel}</label>
                    <BlockKeySelect kind={selectedNode.actionKind as "payment_link" | "document"} value={selectedNode.content} onChange={(k) => updateSelectedNode("content", k)} />
                  </div>
                )}

                {/* Node Content text area — not shown for condition nodes, which have no message of their own */}
                {selectedNode.type !== "condition" && !isBlockNode(selectedNode) && (
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-black text-muted-foreground uppercase tracking-widest block">
                      {selectedNode.type === "trigger" && selectedNode.extra === "ad" ? "Ad IDs (leave empty for all ads)" : selectedNode.type === "trigger" ? "Trigger Word / Keywords" : selectedNode.type === "delay" ? "Delay Time (seconds)" : isAiNode(selectedNode) ? "What should the AI do? (instruction)" : isSetVariableNode(selectedNode) ? "Variable name" : isRemoveTagNode(selectedNode) ? "Tag to remove" : isTagNode(selectedNode) ? "Tag to add" : "Message (use {{name}} to insert a saved value)"}
                    </label>
                    <textarea
                      rows={4}
                      value={selectedNode.content}
                      onChange={(e) => updateSelectedNode("content", e.target.value)}
                      className="w-full p-3 rounded-xl border border-border bg-background text-xs font-semibold outline-none focus:border-primary/60 transition-colors resize-none leading-relaxed"
                    />
                  </div>
                )}

                {/* Value to save — set variable nodes only */}
                {isSetVariableNode(selectedNode) && (
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-black text-muted-foreground uppercase tracking-widest block">Value to save</label>
                    <input
                      type="text"
                      value={selectedNode.varValue ?? ""}
                      onChange={(e) => updateSelectedNode("varValue", e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-border bg-background text-xs font-semibold outline-none focus:border-primary/60 transition-colors"
                      placeholder="{{last_reply}} or text"
                    />
                    <p className="text-[10px] text-muted-foreground leading-relaxed">
                      <code className="font-mono">{"{{last_reply}}"}</code> saves what the person just wrote. The value is stored on the contact (Contacts, custom fields) and can be used in conditions and as <code className="font-mono">{"{{name}}"}</code> in later messages.
                    </p>
                  </div>
                )}

                {/* Delay before sending — message nodes only */}
                {selectedNode.type === "message" && (
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-black text-muted-foreground uppercase tracking-widest block">Wait before sending (seconds)</label>
                    <input
                      type="number"
                      min={0}
                      value={selectedNode.delaySeconds ?? 0}
                      onChange={(e) => updateSelectedNode("delaySeconds", Math.max(0, parseInt(e.target.value) || 0))}
                      className="w-full h-10 px-3 rounded-xl border border-border bg-background text-xs font-semibold outline-none focus:border-primary/60 transition-colors"
                    />
                  </div>
                )}

                {/* Quick reply chips — message nodes only */}
                {selectedNode.type === "message" && (
                  <QuickRepliesField value={selectedNode.quickReplies ?? []} onChange={setSelectedQuickReplies} showReply={false} compact />
                )}

                {/* Branches list — condition nodes only */}
                {selectedNode.type === "condition" && (
                  <div className="space-y-3">
                    <label className="flex items-start gap-2 text-[11px] text-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedNode.waitForReply !== false}
                        onChange={(e) => updateSelectedNode("waitForReply", e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-primary"
                      />
                      <span>
                        <span className="font-bold">Wait for the person&apos;s reply first</span>
                        <span className="block text-[10px] text-muted-foreground leading-snug">
                          On: the flow pauses here and routes on the next message. Off: it decides right away from tags, saved values, follow status or the time of day.
                        </span>
                      </span>
                    </label>

                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black text-muted-foreground uppercase tracking-widest block">Time zone for time rules</label>
                      <select
                        value={flowTimezone}
                        onChange={(e) => setFlowTimezone(e.target.value)}
                        className="w-full h-9 px-2 rounded-xl border border-border bg-background text-xs font-semibold outline-none focus:border-primary/60"
                      >
                        {[DEFAULT_TIMEZONE, "Asia/Dubai", "Asia/Singapore", "Europe/London", "Europe/Berlin", "America/New_York", "America/Chicago", "America/Los_Angeles", "Australia/Sydney", "UTC"].map((tz) => (
                          <option key={tz} value={tz}>{tz}</option>
                        ))}
                        {![DEFAULT_TIMEZONE, "Asia/Dubai", "Asia/Singapore", "Europe/London", "Europe/Berlin", "America/New_York", "America/Chicago", "America/Los_Angeles", "Australia/Sydney", "UTC"].includes(flowTimezone) && (
                          <option value={flowTimezone}>{flowTimezone}</option>
                        )}
                      </select>
                    </div>

                    <label className="text-[10px] font-black text-muted-foreground uppercase tracking-widest block">
                      Branches ({outgoingFromSelected.length})
                    </label>
                    <p className="text-[10px] text-muted-foreground leading-relaxed">
                      Use &quot;Connect&quot; in the dock to link this to each next step. A branch fires when its keyword and/or its rules match (up to 5 rules, joined by AND or OR); the first branch that fires wins. A branch with no keyword and no rules is the fallback (&quot;else&quot;).
                    </p>
                    {outgoingFromSelected.length === 0 ? (
                      <p className="text-[11px] text-muted-foreground italic py-3 text-center border border-dashed border-border rounded-xl">
                        No branches yet — use Connect.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {outgoingFromSelected.map((c) => {
                          const target = nodes.find(n => n.id === c.toId)
                          const waiting = selectedNode.waitForReply !== false
                          return (
                            <div key={c.id} className="p-2.5 rounded-xl border border-border bg-secondary/30 space-y-2">
                              <div className="flex items-center justify-between">
                                <span className="text-[10px] font-bold text-foreground truncate">→ {target?.title || "?"}</span>
                                <button
                                  onClick={() => deleteConnection(c.id)}
                                  className="text-muted-foreground hover:text-destructive transition-colors"
                                  aria-label="Remove branch"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                              {waiting && (
                                <input
                                  type="text"
                                  value={c.label || ""}
                                  onChange={(e) => updateConnectionLabel(c.id, e.target.value)}
                                  placeholder="keyword in the reply (optional)"
                                  className="w-full h-8 px-2 rounded-lg border border-border bg-background text-[11px] font-mono outline-none focus:border-primary/60"
                                />
                              )}
                              <ConditionRulesEditor
                                rules={c.rules ?? []}
                                match={c.match ?? "all"}
                                onChange={(next) => updateConnectionRules(c.id, next)}
                                chips={flowChips}
                              />
                              {!(c.label && c.label.trim()) && (c.rules?.length ?? 0) === 0 && (
                                <p className="text-[10px] text-brand font-semibold">No keyword and no rules: this is the fallback (else) path.</p>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Optional description label */}
                {selectedNode.type !== "condition" && (
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-black text-muted-foreground uppercase tracking-widest block">Subtext Label</label>
                    <div className="relative">
                      <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-muted-foreground">
                        <Info className="w-3.5 h-3.5" />
                      </span>
                      <input
                        type="text"
                        value={selectedNode.extra || ""}
                        onChange={(e) => updateSelectedNode("extra", e.target.value)}
                        className="w-full h-10 pl-9 pr-3 rounded-xl border border-border bg-background text-xs font-semibold outline-none focus:border-primary/60 transition-colors"
                      />
                    </div>
                  </div>
                )}

                {/* Node details alert info */}
                <div className="bg-secondary/40 border border-border p-3 rounded-xl flex gap-2">
                  <Info className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold text-foreground uppercase tracking-wider">Node Guide</p>
                    <p className="text-[10px] text-muted-foreground leading-normal mt-0.5">
                      {selectedNode.type === 'trigger' && selectedNode.extra === 'ad'
                        ? (selectedNode.content.trim() ? `Fires when someone messages you from ad ${selectedNode.content}.` : 'Fires when someone messages you from any of your click-to-Instagram ads.')
                        : selectedNode.type === 'trigger'
                        ? `Fires when the keyword matches "${selectedNode.content}".`
                        : selectedNode.type === 'condition'
                          ? (selectedNode.waitForReply === false ? 'Checks its rules right away and routes to the first branch that matches.' : 'Pauses the flow and waits for the person\'s reply, then routes to the matching branch.')
                          : 'This node runs when the flow reaches this point.'}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-24 text-center text-muted-foreground text-xs border border-dashed border-border rounded-2xl flex flex-col items-center justify-center gap-2">
                <Maximize2 className="w-5 h-5 opacity-40 animate-pulse" />
                <span>Select a node inside the canvas to edit its properties.</span>
              </div>
            )}
          </div>

          {/* Delete Node Container */}
          {selectedNodeId && selectedNode?.type !== "trigger" && selectedNode?.id !== "message-node" && (
            <div className="pt-4 border-t border-border mt-6">
              <Button
                onClick={deleteSelectedNode}
                variant="ghost"
                className="w-full h-10 rounded-xl hover:bg-destructive/10 text-destructive hover:text-destructive font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer transition-all"
              >
                <Trash2 className="w-4 h-4" /> Delete Selected Node
              </Button>
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}
