import type { SessionMessageAssistant } from "@opencode/client"
import { createMemo, type Accessor } from "solid-js"
import {
  availableCredits,
  balanceLastAgeLabel,
  createGriphubUsage,
  findModel,
  formatCredits,
  isBalanceStale,
  type Snapshot,
} from "../../griphub-usage"
import { useTheme } from "../../context/theme"
import { SplitBorder } from "../../ui/border"
import { Link } from "../../ui/link"

export const GRIPHUB_TOP_UP_URL = "https://griphubrouter.web.id/portal"

/** A step that stopped because this GripHub key ran out of credits, not another provider's quota. */
export function isGriphubBalanceError(error: SessionMessageAssistant["error"], providerID: string) {
  // Both the message and the status branch belong to GripHub; another provider must never borrow this notice.
  if (providerID !== "griphub") return false
  if (!error) return false
  if (error.message.includes("Saldo kredit GripHub")) return true
  return error.status === 402
}

/**
 * The refusal can say what the account has left and what starting the selected model costs, but only when the shared
 * snapshot knows both. The notice never invents a number: without a snapshot it points at `/usage` instead.
 */
export function GriphubBalanceNotice(props: {
  message: Pick<SessionMessageAssistant, "model">
  usage?: Accessor<Snapshot | undefined>
}) {
  const theme = useTheme()
  const polled = createGriphubUsage()
  const snapshot = () => props.usage?.() ?? polled()
  const balance = createMemo(() => {
    const value = snapshot()
    if (!value) return "Buka /usage untuk saldo terkini."
    const model = findModel(value.models, props.message.model.id, props.message.model.providerID)
    const floor = model?.floorCredits
    const net = availableCredits(value)
    const stale = isBalanceStale(value, Date.now())
    const age = stale ? balanceLastAgeLabel(value, Date.now()) : undefined
    const parts = [
      net === null
        ? undefined
        : `${stale ? "saldo terakhir" : "sisa"} ${formatCredits(net)}${age ? ` (${age})` : ""}`,
      floor == null ? undefined : `floor ${formatCredits(floor)}`,
    ].filter((part): part is string => part !== undefined)
    if (parts.length > 0) return parts.join(" · ")
    return "Buka /usage untuk saldo terkini."
  })

  return (
    <box
      marginLeft={2}
      border={["left"]}
      customBorderChars={SplitBorder.customBorderChars}
      borderColor={theme.border.base}
      paddingLeft={1}
      paddingTop={1}
      paddingBottom={1}
    >
      <text fg={theme.text.base}>Saldo GripHub tidak mencukupi</text>
      <text fg={theme.text.muted} wrapMode="word">
        {balance()}
      </text>
      <text fg={theme.text.muted} wrapMode="word">
        Buka <span style={{ fg: theme.text.base }}>/usage</span> · Ganti model{" "}
        <span style={{ fg: theme.text.base }}>(/models)</span>
      </text>
      <box paddingTop={1}>
        <text fg={theme.text.muted} wrapMode="word">
          Isi saldo:
        </text>
        <Link href={GRIPHUB_TOP_UP_URL} fg={theme.text.base} wrapMode="word">
          griphubrouter.web.id/portal
        </Link>
      </box>
    </box>
  )
}
