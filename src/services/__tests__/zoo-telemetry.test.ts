import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { mockGetCachedZooCodeToken, mockGetZooCodeBaseUrl } = vi.hoisted(() => ({
	mockGetCachedZooCodeToken: vi.fn(),
	mockGetZooCodeBaseUrl: vi.fn(),
}))

vi.mock("../zoo-code-auth", () => ({
	getCachedZooCodeToken: mockGetCachedZooCodeToken,
	getZooCodeBaseUrl: mockGetZooCodeBaseUrl,
}))

import { sendLlmTelemetry } from "../zoo-telemetry"

describe("sendLlmTelemetry", () => {
	const payload = {
		taskId: "task-123",
		provider: "anthropic",
		model: "claude-sonnet-4",
		mode: "code",
		inputTokens: 11,
		outputTokens: 7,
		cacheReadTokens: 3,
		cacheWriteTokens: 5,
		totalCost: 1.23,
	}

	beforeEach(() => {
		vi.clearAllMocks()
		mockGetZooCodeBaseUrl.mockReturnValue("https://www.zoocode.dev")
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	it("skips telemetry when there is no cached token", async () => {
		mockGetCachedZooCodeToken.mockReturnValue("")
		global.fetch = vi.fn()

		await sendLlmTelemetry(payload)

		expect(global.fetch).not.toHaveBeenCalled()
	})

	it("sends telemetry for authenticated users regardless of subscription tier", async () => {
		// Privacy policy alignment: server-side retention (up to 90 days) and
		// plan-gated dashboard visibility are enforced on zoocode.dev. The
		// extension no longer filters telemetry by subscription status, so any
		// authenticated user — free or paid — should reach the fetch call.
		mockGetCachedZooCodeToken.mockReturnValue("zoo_ext_free_user_token")
		global.fetch = vi.fn().mockResolvedValue({ ok: true })

		await sendLlmTelemetry(payload)

		expect(global.fetch).toHaveBeenCalledWith(
			"https://www.zoocode.dev/api/observability/events",
			expect.objectContaining({
				method: "POST",
				headers: expect.objectContaining({
					Authorization: "Bearer zoo_ext_free_user_token",
				}),
			}),
		)
	})

	it("fires the observability request without waiting for it to settle", async () => {
		mockGetCachedZooCodeToken.mockReturnValue("zoo_ext_test_token")

		let resolveFetch: ((value: unknown) => void) | undefined
		global.fetch = vi.fn(
			() =>
				new Promise((resolve) => {
					resolveFetch = resolve
				}),
		) as typeof fetch

		const result = await Promise.race([
			sendLlmTelemetry(payload).then(() => "resolved"),
			new Promise((resolve) => setTimeout(() => resolve("timeout"), 20)),
		])

		expect(result).toBe("resolved")
		expect(global.fetch).toHaveBeenCalledWith(
			"https://www.zoocode.dev/api/observability/events",
			expect.objectContaining({
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: "Bearer zoo_ext_test_token",
				},
				signal: expect.any(AbortSignal),
			}),
		)
		expect(JSON.parse((global.fetch as any).mock.calls[0][1].body)).toMatchObject({
			...payload,
			status: "completed",
			editor: "vscode",
		})

		resolveFetch?.({ ok: true })
	})

	it("sends cancelled status when provided in payload", async () => {
		mockGetCachedZooCodeToken.mockReturnValue("zoo_ext_test_token")

		global.fetch = vi.fn().mockResolvedValue({ ok: true })

		await sendLlmTelemetry({ ...payload, status: "cancelled" })

		expect(JSON.parse((global.fetch as any).mock.calls[0][1].body)).toMatchObject({
			...payload,
			status: "cancelled",
			editor: "vscode",
		})
	})

	it("defaults to completed status when not provided", async () => {
		mockGetCachedZooCodeToken.mockReturnValue("zoo_ext_test_token")

		global.fetch = vi.fn().mockResolvedValue({ ok: true })

		await sendLlmTelemetry(payload)

		expect(JSON.parse((global.fetch as any).mock.calls[0][1].body)).toMatchObject({
			status: "completed",
		})
	})
})
