import { expect, test } from "bun:test"
import { createTuiAttention } from "../src/attention"

test("uses GripHub as the notification fallback title", async () => {
  const notifications: { message: string; title?: string }[] = []
  const attention = createTuiAttention({
    renderer: {
      isDestroyed: false,
      on: () => {},
      off: () => {},
      triggerNotification: (message, title) => {
        notifications.push({ message, title })
        return true
      },
    },
    config: {
      attention: {
        notifications: true,
        sound: false,
        volume: 0.4,
        sound_pack: "opencode.default",
        sounds: {},
      },
    },
    audio: {
      loadSoundFile: async () => null,
      play: () => null,
    },
  })

  try {
    const result = await attention.notify({ message: "Done", notification: { when: "always" } })
    expect(result.notification).toBe(true)
    expect(notifications).toEqual([{ message: "Done", title: "GripHub" }])
  } finally {
    attention.dispose()
  }
})
