import type { Plugin } from "@opencode/plugin/tui"
import { createSignal, For, Show } from "solid-js"
import { useTerminalDimensions } from "../../../util/terminal-dimensions"
import { border, breakpoint, color, density, measure, space, type Density } from "../../../design/tokens"
import { StoryFooter } from "./footer"
import type { Story } from "./index"

export type SpikeVariant = "a" | "b" | "c" | "session"

const variantTitle: Record<SpikeVariant, string> = {
  a: "A  mark + status ringkas",
  b: "B  wordmark + panel status",
  c: "C  minimal satu baris",
  session: "D  session",
}

// A 3-row block wordmark. The design spike only needs a readable stand-in;
// production should use the measured raster asset instead.
const glyphs = [
  ["▄▀▀▄", "█▀▀▄", " █  ", "█▀▀▄", "█  █", "█  █", "█▀▀▄"],
  ["█ ▄▄", "█▀▄ ", "    ", "█  █", "█▀▀█", "█  █", "█▀▀ "],
  [" ▀▀▀", "▀  ▀", " ▀  ", "▀▀▀ ", "▀  ▀", " ▀▀ ", "▀▀▀ "],
]
const wordmark = glyphs.map((row) => row.join(" "))

function Prompt(props: { density: Density }) {
  const gap = () => density[props.density].gap
  return (
    <box
      flexDirection="column"
      backgroundColor={color.surface}
      border
      borderStyle="rounded"
      borderColor={border.subtle}
      paddingLeft={space[2]}
      paddingRight={space[2]}
      gap={gap()}
    >
      <text wrapMode="none">
        <span style={{ fg: color.signal }}>›</span>
        <span style={{ fg: color.text }}> Tanya apa saja…</span>
      </text>
      <text wrapMode="none" fg={color.muted}>
        ⏎ kirim · ^K model · ^B saldo
      </text>
    </box>
  )
}

function Mark() {
  return (
    <box width={7} flexDirection="column" flexShrink={0}>
      <text wrapMode="none" fg={color.muted}>
        {"  ╲ │ ╱"}
      </text>
      <text wrapMode="none">
        <span style={{ fg: color.signal }}>{"  ──◉──"}</span>
      </text>
      <text wrapMode="none" fg={color.muted}>
        {"  ╱ │ ╲"}
      </text>
    </box>
  )
}

function Wordmark() {
  return (
    <box flexDirection="column" flexShrink={0}>
      <For each={wordmark}>{(row) => <text wrapMode="none" fg={color.text}>{row}</text>}</For>
      <text wrapMode="none" fg={color.muted}>
        code · satu hub, semua model
      </text>
    </box>
  )
}

function StatusPanel() {
  return (
    <box
      width={34}
      flexShrink={0}
      flexDirection="column"
      backgroundColor={color.raised}
      border
      borderStyle="single"
      borderColor={border.strong}
      paddingLeft={space[2]}
      paddingRight={space[2]}
    >
      <text wrapMode="none">
        <span style={{ fg: color.muted }}>status   </span>
        <span style={{ fg: color.up }}>● up</span>
      </text>
      <text wrapMode="none">
        <span style={{ fg: color.muted }}>health   </span>
        <span style={{ fg: color.text }}>100% · p50 4,6s</span>
      </text>
      <text wrapMode="none">
        <span style={{ fg: color.muted }}>saldo    </span>
        <span style={{ fg: color.money }}>Rp48.640</span>
      </text>
      <text wrapMode="none">
        <span style={{ fg: color.muted }}>model    </span>
        <span style={{ fg: color.model }}>glm-5.4</span>
        <span style={{ fg: color.muted }}> · high</span>
      </text>
    </box>
  )
}

function HomeA(props: { density: Density }) {
  return (
    <box flexDirection="column" gap={density[props.density].gap}>
      <box flexDirection="row" gap={space[3]}>
        <Mark />
        <box flexDirection="column" justifyContent="center">
          <text wrapMode="none" fg={color.text}>
            griphub code
          </text>
          <text wrapMode="none" fg={color.muted}>
            satu hub, semua model
          </text>
        </box>
      </box>
      <box height={1} />
      <text wrapMode="none">
        <span style={{ fg: color.up }}>● up</span>
        <span style={{ fg: color.muted }}> · saldo </span>
        <span style={{ fg: color.money }}>Rp48.640</span>
        <span style={{ fg: color.muted }}> · </span>
        <span style={{ fg: color.model }}>glm-5.4</span>
        <span style={{ fg: color.muted }}> · high</span>
      </text>
      <box height={1} backgroundColor={border.subtle} />
      <Prompt density={props.density} />
    </box>
  )
}

function HomeB(props: { density: Density; wide: boolean }) {
  return (
    <box flexDirection="column" gap={space[2]}>
      <box
        flexDirection={props.wide ? "row" : "column"}
        gap={space[4]}
        justifyContent="space-between"
        alignItems="flex-start"
      >
        <Wordmark />
        <StatusPanel />
      </box>
      <Prompt density={props.density} />
    </box>
  )
}

function HomeC(props: { density: Density }) {
  return (
    <box flexDirection="column" gap={space[2]}>
      <text wrapMode="none">
        <span style={{ fg: color.up }}>● up</span>
        <span style={{ fg: color.muted }}> · saldo </span>
        <span style={{ fg: color.money }}>Rp48.640</span>
        <span style={{ fg: color.muted }}> · </span>
        <span style={{ fg: color.model }}>glm-5.4</span>
        <span style={{ fg: color.muted }}> · high</span>
      </text>
      <Prompt density={props.density} />
    </box>
  )
}

function SessionView(props: { density: Density }) {
  return (
    <box width="100%" flexGrow={1} minHeight={0} flexDirection="column">
      <box flexShrink={0} height={1} paddingLeft={space[2]} paddingRight={space[2]}>
        <text wrapMode="none">
          <span style={{ fg: color.up }}>●</span>
          <span style={{ fg: color.text }}> glm-5.4</span>
          <span style={{ fg: color.muted }}> · high · 42k/200k · </span>
          <span style={{ fg: color.money }}>Rp182</span>
          <span style={{ fg: color.muted }}> · 2 hop</span>
        </text>
      </box>
      <box flexShrink={0} height={1} backgroundColor={border.subtle} />
      <box
        flexGrow={1}
        minHeight={0}
        flexDirection="column"
        paddingLeft={space[3]}
        paddingRight={space[3]}
        paddingTop={space[1]}
        gap={density[props.density].gap}
      >
        <text wrapMode="none">
          <span style={{ fg: color.model }}>kamu</span>
          <span style={{ fg: color.text }}>      refactor parser jadi async, jangan ubah perilaku</span>
        </text>
        <text wrapMode="none">
          <span style={{ fg: color.signal }}>griphub</span>
          <span style={{ fg: color.text }}>  sudah async; test lama tetap lulus.</span>
        </text>
      </box>
      <box
        flexShrink={0}
        flexDirection="column"
        marginLeft={space[2]}
        marginRight={space[2]}
        border
        borderStyle="rounded"
        borderColor={border.subtle}
        backgroundColor={color.surface}
        paddingLeft={space[2]}
        paddingRight={space[2]}
      >
        <text wrapMode="none">
          <span style={{ fg: color.signal }}>›</span>
          <span style={{ fg: color.text }}> Tanya apa saja…</span>
        </text>
        <text wrapMode="none" fg={color.muted}>
          {" "}
        </text>
        <text wrapMode="none" fg={color.muted}>
          build · ⏎ kirim · ^K model · ^B saldo · ^O opsi
        </text>
      </box>
    </box>
  )
}

export function DesignSpike(props: { variant: SpikeVariant; density?: Density; width: number; height: number }) {
  const densityName = () => props.density ?? "comfort"
  const homeWidth = () =>
    Math.min(
      Math.max(space[2], props.width - space[3] * 2),
      props.width < breakpoint.wordmark ? measure.narrow : measure.standard,
    )

  return (
    <box width={props.width} height="100%" flexDirection="column" backgroundColor={color.bg}>
      <Show
        when={props.variant === "session"}
        fallback={
          <box flexGrow={1} minHeight={0} flexDirection="column" alignItems="center" justifyContent="center">
            <box width={homeWidth()} flexDirection="column">
              <Show when={props.variant === "a"}>
                <HomeA density={densityName()} />
              </Show>
              <Show when={props.variant === "b"}>
                <HomeB density={densityName()} wide={props.width >= breakpoint.wordmark} />
              </Show>
              <Show when={props.variant === "c"}>
                <HomeC density={densityName()} />
              </Show>
            </box>
          </box>
        }
      >
        <box flexGrow={1} minHeight={0} paddingTop={space[1]}>
          <SessionView density={densityName()} />
        </box>
      </Show>
    </box>
  )
}

export function DesignSpikeStory(props: {
  context: Plugin.Context
  initialVariant?: SpikeVariant
  initialDensity?: Density
}) {
  const dimensions = useTerminalDimensions()
  const [variant, setVariant] = createSignal<SpikeVariant>(props.initialVariant ?? "a")
  const [densityName, setDensityName] = createSignal<Density>(props.initialDensity ?? "comfort")
  const densities = Object.keys(density) as Density[]
  const cycleDensity = () =>
    setDensityName((current) => densities[(densities.indexOf(current) + 1) % densities.length])

  props.context.keymap.layer(() => ({
    commands: [
      {
        bind: "escape",
        title: "Back to storybook",
        group: "Storybook",
        run: () => props.context.ui.router.navigate({ type: "plugin", name: "storybook" }),
      },
      ...(
        [
          { bind: "a", variant: "a" },
          { bind: "b", variant: "b" },
          { bind: "c", variant: "c" },
          { bind: "d", variant: "session" },
        ] as const
      ).map((item) => ({
        bind: item.bind,
        title: `Show ${variantTitle[item.variant]}`,
        group: "Storybook",
        run: () => setVariant(item.variant),
      })),
      { bind: "m", title: "Cycle density", group: "Storybook", run: cycleDensity },
    ],
  }))

  return (
    <box
      width={dimensions().width}
      height={dimensions().height}
      flexDirection="column"
      backgroundColor={color.bg}
    >
      <box flexGrow={1} minHeight={0}>
        <DesignSpike
          variant={variant()}
          density={densityName()}
          width={dimensions().width}
          height={dimensions().height}
        />
      </box>
      <StoryFooter
        context={props.context}
        title="storybook / design spike"
        details={[variantTitle[variant()], densityName()]}
        status={`${dimensions().width}×${dimensions().height}`}
        message="tokens: space · measure · breakpoint · density · border · motion"
        controls={[
          { shortcut: "a/b/c", label: "home variants" },
          { shortcut: "d", label: "session" },
          { shortcut: "m", label: "density" },
          { shortcut: "esc", label: "back" },
        ]}
      />
    </box>
  )
}

export const designSpikeStory: Story = {
  id: "design-spike",
  title: "Design spike: Home & Session",
  render: (context) => <DesignSpikeStory context={context} />,
}
