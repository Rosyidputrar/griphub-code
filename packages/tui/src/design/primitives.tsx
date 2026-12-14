/** @jsxImportSource @opentui/solid */
import type { ParentProps } from "solid-js"
import { useTheme } from "../context/theme"
import { space } from "./tokens"

export function Stack(props: ParentProps<{ direction?: "row" | "column"; gap?: number }>) {
  return (
    <box flexDirection={props.direction ?? "column"} gap={props.gap ?? space[1]}>
      {props.children}
    </box>
  )
}

export function Card(props: ParentProps<{ title?: string }>) {
  const theme = useTheme()
  return (
    <box
      flexDirection="column"
      gap={space[1]}
      padding={space[2]}
      border
      borderStyle="rounded"
      borderColor={theme.border.base}
      backgroundColor={theme.background.raised.base}
      title={props.title}
      titleColor={theme.text.muted}
    >
      {props.children}
    </box>
  )
}

export type FieldTone = "default" | "money" | "signal" | "model" | "up" | "down"

export function Field(props: { label: string; value: string; tone?: FieldTone }) {
  const theme = useTheme()
  // The theme has no money, model, or signal roles, so map them to the closest
  // semantic role: warning for money, info for signal, and the second
  // categorical hue for model.
  const color = () => {
    switch (props.tone) {
      case "money":
        return theme.text.feedback.warning.base
      case "signal":
        return theme.text.feedback.info.base
      case "model":
        return theme.categorical[1]?.[400] ?? theme.text.action.primary.selected
      case "up":
        return theme.text.feedback.success.base
      case "down":
        return theme.text.feedback.error.base
      default:
        return theme.text.base
    }
  }
  return (
    <box flexDirection="row" gap={space[1]}>
      <text fg={theme.text.muted}>{props.label}</text>
      <text fg={color()}>{props.value}</text>
    </box>
  )
}
