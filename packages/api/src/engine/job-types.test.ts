import { describe, expect, test } from "bun:test";
import { delayFlowContinuationJobIdempotencyKey } from "./job-types";

describe("delayFlowContinuationJobIdempotencyKey", () => {
	test("primeira vez mantém a chave legada", () => {
		expect(
			delayFlowContinuationJobIdempotencyKey({
				executionLogId: "log-1",
				nodeId: "aguardar",
			}),
		).toBe("flow:continue:log-1:aguardar");
		expect(
			delayFlowContinuationJobIdempotencyKey({
				executionLogId: "log-1",
				nodeId: "aguardar",
				occurrence: 1,
			}),
		).toBe("flow:continue:log-1:aguardar");
	});
	test("loop que volta ao mesmo Aguardar gera chave nova por volta", () => {
		const segunda = delayFlowContinuationJobIdempotencyKey({
			executionLogId: "log-1",
			nodeId: "aguardar",
			occurrence: 2,
		});
		const terceira = delayFlowContinuationJobIdempotencyKey({
			executionLogId: "log-1",
			nodeId: "aguardar",
			occurrence: 3,
		});
		expect(segunda).toBe("flow:continue:log-1:aguardar:2");
		expect(terceira).not.toBe(segunda);
	});
});
