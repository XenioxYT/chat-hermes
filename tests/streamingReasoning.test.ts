import assert from "node:assert/strict"
import test from "node:test"

import {
  appendStreamingReasoning,
  createStreamingReasoningState,
} from "../src/lib/streamingReasoning.ts"

test("keeps the live markdown window bounded and reports when older reasoning rolls away", () => {
  let state = createStreamingReasoningState(80)
  state = appendStreamingReasoning(state, "first paragraph\n\n")
  state = appendStreamingReasoning(state, "x".repeat(120))

  assert.equal(state.truncated, true)
  assert.ok(state.source.length <= 80)
  assert.ok(state.markdown.length <= 100)
})

test("balances a code fence when the visible tail begins and ends inside it", () => {
  let state = createStreamingReasoningState(60)
  state = appendStreamingReasoning(state, "Before code\n```ts\n")
  state = appendStreamingReasoning(state, "const veryLongValue = ")
  state = appendStreamingReasoning(state, "x".repeat(120))

  assert.equal(state.truncated, true)
  assert.match(state.markdown, /^```ts\n/)
  assert.match(state.markdown, /\n```$/)
})

test("does not add synthetic fences after the real closing fence arrives", () => {
  let state = createStreamingReasoningState(120)
  state = appendStreamingReasoning(state, "```python\nprint('hello')\n```\nAfterward")

  assert.equal(state.markdown, "```python\nprint('hello')\n```\nAfterward")
})
